
import { Router } from "express";
import {
  ApprovalStage,
  BatchStatus,
  CertificateStatus,
  Decision,
  OutboxStatus,
  Prisma,
  Role,
} from "@prisma/client";
import { randomUUID } from "crypto";

import { prisma } from "../lib/prisma";
import {
  authenticate,
  authorize,
  AuthRequest,
} from "../middleware/auth";

const router = Router();

router.post(
  "/:batchId/decision",
  authenticate,
  authorize(Role.STATE_ADMIN),
  async (req, res) => {
    const authReq = req as AuthRequest;
    const batchId = req.params.batchId;

    if (typeof batchId !== "string" || !batchId.trim()) {
      return res.status(400).json({
        message: "A valid batch ID is required.",
      });
    }

    const decision = req.body?.decision;
    const remarks =
      typeof req.body?.remarks === "string"
        ? req.body.remarks.trim()
        : undefined;

    if (decision !== "APPROVED" && decision !== "REJECTED") {
      return res.status(400).json({
        message: "Decision must be APPROVED or REJECTED.",
      });
    }

    if (decision === "REJECTED" && !remarks) {
      return res.status(400).json({
        message: "Remarks are required when rejecting a batch.",
      });
    }

    if (remarks && remarks.length > 1000) {
      return res.status(400).json({
        message: "Remarks cannot exceed 1000 characters.",
      });
    }

    try {
      let result:
        | {
            status: BatchStatus;
            issuedCount: number;
          }
        | null = null;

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

              if (batch.status !== BatchStatus.STATE_REVIEW) {
                throw new Error("BATCH_NOT_IN_STATE_REVIEW");
              }

              const candidates = await tx.candidate.findMany({
                where: {
                  batchId,
                  isEligible: true,
                },
                select: {
                  id: true,
                },
              });

              if (
                decision === "APPROVED" &&
                candidates.length === 0
              ) {
                throw new Error("NO_ELIGIBLE_CANDIDATES");
              }

              await tx.approval.create({
                data: {
                  batchId,
                  officerId: authReq.user!.id,
                  ruleVersionId: batch.ruleVersionId,
                  stage: ApprovalStage.STATE,
                  decision: decision as Decision,
                  remarks,
                },
              });

              await tx.auditLog.create({
                data: {
                  actorId: authReq.user!.id,
                  action: `STATE_BATCH_${decision}`,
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
                  data: {
                    status: BatchStatus.REJECTED,
                  },
                });

                await tx.outboxEvent.create({
                  data: {
                    eventType: "BatchRejected",
                    aggregateId: batchId,
                    payload: {
                      batchId,
                      stage: "STATE",
                      actorId: authReq.user!.id,
                    },
                    status: OutboxStatus.PENDING,
                  },
                });

                return {
                  status: BatchStatus.REJECTED,
                  issuedCount: 0,
                };
              }

              const candidateIds = candidates.map(
                (candidate) => candidate.id
              );

              // Do not issue a second valid certificate for a candidate
              // who already has one for this course.
              const existingValidCertificates =
                await tx.certificate.findMany({
                  where: {
                    candidateId: { in: candidateIds },
                    courseId: batch.courseId,
                    status: CertificateStatus.VALID,
                  },
                  select: {
                    candidateId: true,
                  },
                });

              if (existingValidCertificates.length > 0) {
                throw new Error("VALID_CERTIFICATE_ALREADY_EXISTS");
              }

              const certificates = candidates.map((candidate) => {
                const certificateNumber =
                  `SP-${new Date().getFullYear()}-${randomUUID()
                    .replace(/-/g, "")
                    .slice(0, 16)
                    .toUpperCase()}`;

                return {
                  certificateNumber,
                  candidateId: candidate.id,
                  courseId: batch.courseId,
                  status: CertificateStatus.VALID,
                  idempotencyKey:
                    `${candidate.id}:${batch.courseId}:${batch.id}`,
                };
              });

              const created = await tx.certificate.createMany({
                data: certificates,
                skipDuplicates: true,
              });

              if (created.count !== candidates.length) {
                throw new Error("CERTIFICATE_COUNT_MISMATCH");
              }

              await tx.batch.update({
                where: { id: batchId },
                data: {
                  status: BatchStatus.APPROVED,
                },
              });

              await tx.outboxEvent.create({
                data: {
                  eventType: "BatchApproved",
                  aggregateId: batchId,
                  payload: {
                    batchId,
                    courseId: batch.courseId,
                    ruleVersionId: batch.ruleVersionId,
                    candidateIds,
                    certificateNumbers: certificates.map(
                      (certificate) => certificate.certificateNumber
                    ),
                    issuedCount: created.count,
                  },
                  status: OutboxStatus.PENDING,
                },
              });

              return {
                status: BatchStatus.APPROVED,
                issuedCount: created.count,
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
          message: "Could not complete state approval. Please retry.",
        });
      }

      return res.status(200).json({
        message:
          decision === "APPROVED"
            ? "Batch approved and certificates issued successfully."
            : "Batch rejected by state administration.",
        batchId,
        batchStatus: result.status,
        certificatesIssued: result.issuedCount,
      });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "BATCH_NOT_FOUND") {
          return res.status(404).json({
            message: "Batch not found.",
          });
        }

        if (error.message === "BATCH_NOT_IN_STATE_REVIEW") {
          return res.status(409).json({
            message: "Batch is not awaiting state approval.",
          });
        }

        if (error.message === "NO_ELIGIBLE_CANDIDATES") {
          return res.status(409).json({
            message: "There are no eligible candidates in this batch.",
          });
        }

        if (
          error.message === "VALID_CERTIFICATE_ALREADY_EXISTS"
        ) {
          return res.status(409).json({
            message:
              "At least one candidate already has a valid certificate for this course.",
          });
        }

        if (error.message === "CERTIFICATE_COUNT_MISMATCH") {
          return res.status(409).json({
            message:
              "Certificate issuance was incomplete. The transaction was rolled back.",
          });
        }
      }

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return res.status(409).json({
          message:
            "This state decision or certificate issuance has already been recorded.",
        });
      }

      console.error("State approval failed:", error);

      return res.status(500).json({
        message: "Unable to process state approval.",
      });
    }
  }
);

export default router;
