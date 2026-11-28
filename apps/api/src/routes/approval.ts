
import { Router } from "express";
import {
  ApprovalStage,
  BatchStatus,
  Decision,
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

const QUALITY_REVIEW_THRESHOLD = Math.max(
  1,
  Number(process.env.QUALITY_REVIEW_THRESHOLD) || 500
);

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
  "/:batchId/district-decision",
  authenticate,
  authorize(Role.DISTRICT_OFFICER),
  async (req, res) => {
    const authReq = req as AuthRequest;

    try {
      const officer = authReq.user;
      const batchId = req.params.batchId;

      if (typeof batchId !== "string" || !batchId.trim()) {
        return res.status(400).json({
          message: "A valid batch ID is required.",
        });
      }

      if (!officer?.districtId) {
        return res.status(403).json({
          message: "Your account is not assigned to a district.",
        });
      }

      const parsed = decisionSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          message: "Invalid decision.",
          errors: parsed.error.issues,
        });
      }

      const { decision, remarks } = parsed.data;

      let result: {
        status: BatchStatus;
        approvalCount: number;
        requiredApprovals: number;
      } | null = null;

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

              const submitter = await tx.user.findUnique({
                where: { id: batch.submittedById },
                select: { districtId: true },
              });

              if (
                !submitter ||
                submitter.districtId !== officer.districtId
              ) {
                throw new Error("DISTRICT_MISMATCH");
              }

              if (
                batch.status !== BatchStatus.SUBMITTED &&
                batch.status !== BatchStatus.DISTRICT_REVIEW
              ) {
                throw new Error("BATCH_NOT_IN_DISTRICT_REVIEW");
              }

              await tx.approval.create({
                data: {
                  batchId,
                  officerId: officer.id,
                  ruleVersionId: batch.ruleVersionId,
                  stage: ApprovalStage.DISTRICT,
                  decision: decision as Decision,
                  remarks,
                },
              });

              await tx.auditLog.create({
                data: {
                  actorId: officer.id,
                  action: `DISTRICT_BATCH_${decision}`,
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
                await tx.batch.update({
                  where: { id: batchId },
                  data: { status: BatchStatus.REJECTED },
                });

                return {
                  status: BatchStatus.REJECTED,
                  approvalCount: 0,
                  requiredApprovals: batch.districtRequiredApprovals,
                };
              }

              const approvalCount = await tx.approval.count({
                where: {
                  batchId,
                  stage: ApprovalStage.DISTRICT,
                  decision: Decision.APPROVED,
                },
              });

              let nextStatus: BatchStatus =
                BatchStatus.DISTRICT_REVIEW;

              if (approvalCount >= batch.districtRequiredApprovals) {
                const candidateCount = await tx.candidate.count({
                  where: { batchId },
                });

                nextStatus =
                  candidateCount >= QUALITY_REVIEW_THRESHOLD
                    ? BatchStatus.QUALITY_REVIEW
                    : BatchStatus.STATE_REVIEW;
              }

              const update = await tx.batch.updateMany({
                where: {
                  id: batchId,
                  status: {
                    in: [
                      BatchStatus.SUBMITTED,
                      BatchStatus.DISTRICT_REVIEW,
                    ],
                  },
                },
                data: {
                  status: nextStatus,
                },
              });

              if (update.count !== 1) {
                throw new Error("BATCH_ALREADY_ADVANCED");
              }

              return {
                status: nextStatus,
                approvalCount,
                requiredApprovals: batch.districtRequiredApprovals,
              };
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
          message: "Could not complete the decision. Please retry.",
        });
      }

      return res.status(200).json({
        message:
          decision === "REJECTED"
            ? "Batch rejected."
            : "District decision recorded successfully.",
        batchId,
        decision,
        approvalCount: result.approvalCount,
        requiredApprovals: result.requiredApprovals,
        batchStatus: result.status,
      });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "BATCH_NOT_FOUND") {
          return res.status(404).json({
            message: "Batch not found.",
          });
        }

        if (error.message === "DISTRICT_MISMATCH") {
          return res.status(403).json({
            message: "You cannot review a batch outside your district.",
          });
        }

        if (error.message === "BATCH_NOT_IN_DISTRICT_REVIEW") {
          return res.status(409).json({
            message: "This batch is not awaiting district approval.",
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
          message: "You have already submitted a district decision for this batch.",
        });
      }

      console.error("District approval failed:", error);

      return res.status(500).json({
        message: "Unable to process district approval.",
      });
    }
  }
);

export default router;
