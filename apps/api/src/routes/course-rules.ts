import { Router } from "express";
import { Prisma, Role } from "@prisma/client";
import { z } from "zod";

import { prisma } from "../lib/prisma";
import {
  authenticate,
  authorize,
  AuthRequest,
} from "../middleware/auth";

const router = Router();

const createRuleSchema = z.object({
  passMark: z.number().min(0).max(100),
  minAttendance: z.number().min(0).max(100),
  effectiveFrom: z.string().datetime().optional(),
  rules: z.unknown().optional(),
});

router.get(
  "/:courseId/rules",
  authenticate,
  authorize(Role.STATE_ADMIN),
  async (req, res) => {
    const courseId = req.params.courseId;

    if (typeof courseId !== "string" || !courseId.trim()) {
      return res.status(400).json({ message: "A valid course ID is required." });
    }

    try {
      const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { id: true, code: true, name: true },
      });

      if (!course) {
        return res.status(404).json({ message: "Course not found." });
      }

      const versions = await prisma.courseRuleVersion.findMany({
        where: { courseId },
        orderBy: { version: "desc" },
      });

      return res.status(200).json({ course, ruleVersions: versions });
    } catch (error) {
      console.error("Could not retrieve course rules:", error);
      return res.status(500).json({ message: "Unable to retrieve course rules." });
    }
  }
);

router.post(
  "/:courseId/rules",
  authenticate,
  authorize(Role.STATE_ADMIN),
  async (req, res) => {
    const authReq = req as AuthRequest;
    const courseId = req.params.courseId;

    if (typeof courseId !== "string" || !courseId.trim()) {
      return res.status(400).json({ message: "A valid course ID is required." });
    }

    const parsed = createRuleSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        message: "Invalid course rule.",
        errors: parsed.error.issues,
      });
    }

    const { passMark, minAttendance, effectiveFrom, rules } = parsed.data;

    if (
      rules !== undefined &&
      (rules === null ||
        typeof rules !== "object" ||
        Array.isArray(rules))
    ) {
      return res.status(400).json({
        message: "Rules must be a JSON object.",
      });
    }

    const effectiveDate = effectiveFrom
      ? new Date(effectiveFrom)
      : new Date();

    if (Number.isNaN(effectiveDate.getTime())) {
      return res.status(400).json({
        message: "effectiveFrom must be a valid ISO date.",
      });
    }

    if (effectiveFrom && effectiveDate.getTime() < Date.now()) {
      return res.status(400).json({
        message: "A new rule version cannot have a past effective date.",
      });
    }

    try {
      const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { id: true, code: true, name: true, isActive: true },
      });

      if (!course) {
        return res.status(404).json({ message: "Course not found." });
      }

      if (!course.isActive) {
        return res.status(409).json({
          message: "Cannot publish rules for an inactive course.",
        });
      }

      const created = await prisma.$transaction(
        async (tx) => {
          const latest = await tx.courseRuleVersion.findFirst({
            where: { courseId },
            orderBy: { version: "desc" },
            select: { version: true },
          });

          const nextVersion = (latest?.version ?? 0) + 1;

          const ruleVersion = await tx.courseRuleVersion.create({
            data: {
              courseId,
              version: nextVersion,
              passMark,
              minAttendance,
              effectiveFrom: effectiveDate,
              rules: (rules ?? {}) as Prisma.InputJsonValue,
            },
          });

          await tx.auditLog.create({
            data: {
              actorId: authReq.user!.id,
              action: "COURSE_RULE_VERSION_CREATED",
              entityType: "Course",
              entityId: courseId,
              details: {
                ruleVersionId: ruleVersion.id,
                version: ruleVersion.version,
                passMark,
                minAttendance,
                effectiveFrom: effectiveDate.toISOString(),
              },
            },
          });

          return ruleVersion;
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        }
      );

      return res.status(201).json({
        message: "New course rule version published successfully.",
        course,
        ruleVersion: created,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2002" || error.code === "P2034")
      ) {
        return res.status(409).json({
          message: "A concurrent rule update occurred. Please retry.",
        });
      }

      console.error("Course rule publication failed:", error);
      return res.status(500).json({
        message: "Unable to publish course rules.",
      });
    }
  }
);

export default router;

