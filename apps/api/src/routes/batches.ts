
import { Router } from "express";
import multer from "multer";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import { Prisma, Role } from "@prisma/client";

import { prisma } from "../lib/prisma";
import {
  authenticate,
  authorize,
  AuthRequest,
} from "../middleware/auth";

const router = Router();

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_CANDIDATES = 5000;

const requiredHeaders = [
  "candidateCode",
  "fullName",
  "email",
  "phone",
  "marks",
  "attendancePercent",
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
    fields: 2,
    parts: 3,
  },
});

const candidateSchema = z.object({
  candidateCode: z.string().trim().min(1).max(50),
  fullName: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(10).max(20),
  marks: z.coerce.number().finite().min(0).max(100),
  attendancePercent: z.coerce.number().finite().min(0).max(100),
});

type CandidateInput = z.infer<typeof candidateSchema>;

router.post(
  "/upload",
  authenticate,
  authorize(Role.CENTRE_ADMIN),
  upload.single("file"),
  async (req, res) => {
    const authReq = req as AuthRequest;

    try {
      // 1. Require a CSV file before accessing multipart form fields.
      if (!req.file) {
        return res.status(400).json({
          message: "Please upload a CSV file using the file field.",
        });
      }

      // 2. Derive identity and centre from the authenticated user.
      const centreId = authReq.user?.centreId;
      const submittedById = authReq.user?.id;
      const courseId = req.body?.courseId;

      if (!centreId || !submittedById || !courseId) {
        return res.status(400).json({
          message:
            "Your account must be assigned to a centre and a courseId must be provided.",
        });
      }

      // 3. Verify the assigned centre and requested course.
      const [centre, course] = await Promise.all([
        prisma.trainingCentre.findUnique({
          where: { id: centreId },
        }),
        prisma.course.findUnique({
          where: { id: courseId },
        }),
      ]);

      if (!centre || !centre.isActive) {
        return res.status(403).json({
          message: "Your assigned training centre is inactive or unavailable.",
        });
      }

      if (!course || !course.isActive) {
        return res.status(400).json({
          message: "Invalid or inactive course.",
        });
      }

      // 4. Parse and strictly validate CSV headers and structure.
      let records: Record<string, string>[];

      try {
        records = parse(req.file.buffer, {
          bom: true,
          columns: (headers: string[]) => {
            const normalized = headers.map((header) => header.trim());

            const duplicates = normalized.filter(
              (header, index) => normalized.indexOf(header) !== index
            );

            const missing = requiredHeaders.filter(
              (header) => !normalized.includes(header)
            );

            const unexpected = normalized.filter(
              (header) => !requiredHeaders.includes(header)
            );

            if (
              duplicates.length > 0 ||
              missing.length > 0 ||
              unexpected.length > 0
            ) {
              throw new Error(
                `Invalid CSV headers. Missing: ${missing.join(", ") || "none"}. ` +
                  `Unexpected: ${unexpected.join(", ") || "none"}. ` +
                  `Duplicates: ${duplicates.join(", ") || "none"}.`
              );
            }

            return normalized;
          },
          skip_empty_lines: true,
          trim: true,
          skip_records_with_error: false,
          relax_column_count: false,
        }) as Record<string, string>[];
      } catch (error) {
        return res.status(400).json({
          message:
            error instanceof Error
              ? error.message
              : "Unable to parse CSV file.",
        });
      }

      if (records.length === 0) {
        return res.status(400).json({
          message: "CSV contains no candidate records.",
        });
      }

      if (records.length > MAX_CANDIDATES) {
        return res.status(400).json({
          message: `A batch cannot contain more than ${MAX_CANDIDATES} candidates.`,
        });
      }

      // 5. Validate every candidate before writing anything.
      const errors: { row: number; errors: string[] }[] = [];
      const candidates: CandidateInput[] = [];
      const seenCodes = new Set<string>();

      for (let index = 0; index < records.length; index++) {
        const row = records[index];

        const result = candidateSchema.safeParse({
          candidateCode: row.candidateCode,
          fullName: row.fullName,
          email: row.email,
          phone: row.phone,
          marks: row.marks,
          attendancePercent: row.attendancePercent,
        });

        if (!result.success) {
          errors.push({
            row: index + 2,
            errors: result.error.issues.map(
              (issue) => `${issue.path.join(".")}: ${issue.message}`
            ),
          });
          continue;
        }

        if (seenCodes.has(result.data.candidateCode)) {
          errors.push({
            row: index + 2,
            errors: ["Duplicate candidateCode in this CSV."],
          });
          continue;
        }

        seenCodes.add(result.data.candidateCode);
        candidates.push(result.data);
      }

      if (errors.length > 0) {
        return res.status(422).json({
          message: "CSV validation failed. No records were saved.",
          errors,
        });
      }

      // 6. Select the latest effective rule version.
      const rule = await prisma.courseRuleVersion.findFirst({
        where: {
          courseId,
          effectiveFrom: { lte: new Date() },
        },
        orderBy: [
          { effectiveFrom: "desc" },
          { version: "desc" },
        ],
      });

      if (!rule) {
        return res.status(400).json({
          message: "No active rule version exists for this course.",
        });
      }

      // 7. Atomically create the batch, candidates and outbox event.
      const batch = await prisma.$transaction(
        async (tx) => {
          const createdBatch = await tx.batch.create({
            data: {
              centreId,
              courseId,
              ruleVersionId: rule.id,
              submittedById,
              status: "SUBMITTED",
            },
          });

          await tx.candidate.createMany({
            data: candidates.map((candidate, index) => ({
              ...candidate,
              rowNumber: index + 2,
              batchId: createdBatch.id,
              isEligible:
                candidate.marks >= rule.passMark &&
                candidate.attendancePercent >= rule.minAttendance,
            })),
          });

          await tx.outboxEvent.create({
            data: {
              eventType: "BatchSubmitted",
              aggregateId: createdBatch.id,
              payload: {
                batchId: createdBatch.id,
                candidateCount: candidates.length,
                ruleVersionId: rule.id,
              },
            },
          });

          return createdBatch;
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        }
      );

      return res.status(201).json({
        message: "Batch uploaded successfully.",
        batchId: batch.id,
        candidateCount: candidates.length,
        ruleVersion: rule.version,
      });
    } catch (error) {
      console.error("Batch upload failed:", error);

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
      ) {
        return res.status(409).json({
          message: "A concurrent database operation conflicted. Please retry.",
        });
      }

      return res.status(500).json({
        message: "Batch upload failed. No partial batch was committed.",
      });
    }
  }
);

export default router;
