import { Router } from "express";
import {
  ApprovalStage,
  BatchStatus,
  Decision,
  OutboxStatus,
  Prisma,
  Role,
} from "@prisma/client";
import { z } from "zod";

import { prisma } from "../lib/prisma";
import {
  authenticate,
  authorize,
  AuthRequest,
} from "../middleware/auth";

const router = Router();

const decisionSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  remarks: z.string().trim().max(1000).optional(),
}).superRefine((data, ctx) => {
  if (data.decision === "REJECTED" && !data.remarks) {
    ctx.addIssue({
      code: "custom",
      path: ["remarks"],
      message: "Remarks are required when rejecting a batch.",
    });
  }
});

router.post(
  "/:batchId/decision",
  authenticate,
  authorize(Role.QUALITY_OFFICER),
  async (req, res) => {
    const authReq = req as AuthRequest;
    const batchId = req.params.batchId;

    if (typeof batchId !== "string" || !batchId.trim()) {
      return res.status(400).json({
        message: "A valid batch ID is required.",
      });
    }

    const parsed = decisionSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        message: "Invalid quality-review decision.",
        errors: parsed.error.issues,
      });
    }

    const { decision, remarks } = parsed.data;

    try {
      let result: BatchStatus | null = null;

      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          result = await prisma.$transaction(
            async (tx) => {
              const batch = await tx.batch.findUnique({
                where: { id: batchId },
              });

              if (!batch) {
                throw new Error("BATCH_NOT_FOUND");
              }

              if (batch.status !== BatchStatus.QUALITY_REVIEW) {
                throw new Error("BATCH_NOT_IN_QUALITY_REVIEW");
              }

              await tx.approval.create({
                data: {
                  batchId,
                  officerId: authReq.user!.id,
                  ruleVersionId: batch.ruleVersionId,
                  stage: ApprovalStage.QUALITY,
                  decision: decision as Decision,
                  remarks,
                },
              });

              const nextStatus =
                decision === "APPROVED"
                  ? BatchStatus.STATE_REVIEW
                  : BatchStatus.REJECTED;

              const updated = await tx.batch.updateMany({
                where: {
                  id: batchId,
                  status: BatchStatus.QUALITY_REVIEW,
                },
                data: {
                  status: nextStatus,
                },
              });

              if (updated.count !== 1) {
                throw new Error("BATCH_ALREADY_ADVANCED");
              }

              await tx.auditLog.create({
                data: {
                  actorId: authReq.user!.id,
                  action: `QUALITY_BATCH_${decision}`,
                  entityType: "Batch",
                  entityId: batchId,
                  details: {
                    decision,
                    remarks: remarks ?? null,
                    ruleVersionId: batch.ruleVersionId,
                  },
                },
              });

              if (decision === "REJECTED") {
                await tx.outboxEvent.create({
                  data: {
                    eventType: "BatchRejected",
                    aggregateId: batchId,
                    payload: {
                      batchId,
                      stage: "QUALITY",
                      actorId: authReq.user!.id,
                      remarks,
                    },
                    status: OutboxStatus.PENDING,
                  },
                });
              }

              return nextStatus;
            },
            {
              isolationLevel:
                Prisma.TransactionIsolationLevel.Serializable,
            }
          );

          break;
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2034" &&
            attempt < 3
          ) {
            continue;
          }

          throw error;
        }
      }

      if (!result) {
        return res.status(409).json({
          message: "Could not complete quality review. Please retry.",
        });
      }

      return res.status(200).json({
        message:
          decision === "APPROVED"
            ? "Quality review approved. Batch forwarded to state administration."
            : "Batch rejected during quality review.",
        batchId,
        decision,
        batchStatus: result,
      });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "BATCH_NOT_FOUND") {
          return res.status(404).json({
            message: "Batch not found.",
          });
        }

        if (error.message === "BATCH_NOT_IN_QUALITY_REVIEW") {
          return res.status(409).json({
            message: "Batch is not awaiting quality review.",
          });
        }

        if (error.message === "BATCH_ALREADY_ADVANCED") {
          return res.status(409).json({
            message: "The batch has already advanced.",
          });
        }
      }

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return res.status(409).json({
          message: "You have already submitted a quality decision for this batch.",
        });
      }

      console.error("Quality review failed:", error);

      return res.status(500).json({
        message: "Unable to process quality review.",
      });
    }
  }
);

export default router;
