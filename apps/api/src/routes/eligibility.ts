import { Router } from "express";
import { BatchStatus, Role } from "@prisma/client";
import { z } from "zod";

import { prisma } from "../lib/prisma";
import {
  authenticate,
  authorize,
  AuthRequest,
} from "../middleware/auth";

const router = Router();

const overrideSchema = z.object({
  reason: z.string().trim().min(10).max(1000),
});

router.post(
  "/candidates/:candidateId/eligibility-override",
  authenticate,
  authorize(Role.STATE_ADMIN),
  async (req, res) => {
    const authReq = req as AuthRequest;
    const candidateId = req.params.candidateId;

    if (typeof candidateId !== "string" || !candidateId.trim()) {
      return res.status(400).json({
        message: "A valid candidate ID is required.",
      });
    }

    const parsed = overrideSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        message: "A reason of 10 to 1000 characters is required.",
        errors: parsed.error.issues,
      });
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        const candidate = await tx.candidate.findUnique({
          where: { id: candidateId },
          include: {
            batch: {
              select: {
                id: true,
                status: true,
                ruleVersionId: true,
              },
            },
          },
        });

        if (!candidate) {
          throw new Error("CANDIDATE_NOT_FOUND");
        }

        if (candidate.isEligible) {
          throw new Error("CANDIDATE_ALREADY_ELIGIBLE");
        }

        if (
          candidate.batch.status === BatchStatus.APPROVED ||
          candidate.batch.status === BatchStatus.REJECTED
        ) {
          throw new Error("BATCH_ALREADY_FINALIZED");
        }

        const updated = await tx.candidate.updateMany({
          where: {
            id: candidateId,
            isEligible: false,
          },
          data: {
            isEligible: true,
            overrideReason: parsed.data.reason,
            overrideById: authReq.user!.id,
          },
        });

        if (updated.count !== 1) {
          throw new Error("OVERRIDE_CONFLICT");
        }

        await tx.auditLog.create({
          data: {
            actorId: authReq.user!.id,
            action: "CANDIDATE_ELIGIBILITY_OVERRIDDEN",
            entityType: "Candidate",
            entityId: candidateId,
            details: {
              batchId: candidate.batch.id,
              ruleVersionId: candidate.batch.ruleVersionId,
              originalMarks: candidate.marks,
              originalAttendance: candidate.attendancePercent,
              reason: parsed.data.reason,
            },
          },
        });

        return {
          candidateId,
          batchId: candidate.batch.id,
          isEligible: true,
          overrideReason: parsed.data.reason,
        };
      });

      return res.status(200).json({
        message: "Candidate eligibility override recorded.",
        candidate: result,
      });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "CANDIDATE_NOT_FOUND") {
          return res.status(404).json({ message: "Candidate not found." });
        }

        if (error.message === "CANDIDATE_ALREADY_ELIGIBLE") {
          return res.status(409).json({
            message: "Candidate is already eligible under the course rules.",
          });
        }

        if (error.message === "BATCH_ALREADY_FINALIZED") {
          return res.status(409).json({
            message: "Eligibility cannot be changed after batch finalization.",
          });
        }

        if (error.message === "OVERRIDE_CONFLICT") {
          return res.status(409).json({
            message: "Candidate eligibility changed concurrently. Please retry.",
          });
        }
      }

      console.error("Eligibility override failed:", error);
      return res.status(500).json({
        message: "Unable to override candidate eligibility.",
      });
    }
  }
);

export default router;
