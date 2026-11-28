import { Router } from "express";
import {
  CertificateStatus,
  OutboxStatus,
  Role,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import {
  authenticate,
  authorize,
  AuthRequest,
} from "../middleware/auth";

const router = Router();

// State admin can cancel a currently valid certificate.
router.post(
  "/:certificateNumber/cancel",
  authenticate,
  authorize(Role.STATE_ADMIN),
  async (req, res) => {
    const authReq = req as AuthRequest;
    const certificateNumber = String(req.params.certificateNumber || "")
      .trim()
      .toUpperCase();

    const reason =
      typeof req.body?.reason === "string"
        ? req.body.reason.trim()
        : "";

    if (!reason || reason.length < 5 || reason.length > 1000) {
      return res.status(400).json({
        message: "A cancellation reason between 5 and 1000 characters is required.",
      });
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        const certificate = await tx.certificate.findUnique({
          where: { certificateNumber },
        });

        if (!certificate) {
          throw new Error("CERTIFICATE_NOT_FOUND");
        }

        if (certificate.status !== CertificateStatus.VALID) {
          throw new Error("CERTIFICATE_NOT_VALID");
        }

        const updated = await tx.certificate.updateMany({
          where: {
            id: certificate.id,
            status: CertificateStatus.VALID,
          },
          data: {
            status: CertificateStatus.CANCELLED,
            cancelledAt: new Date(),
            cancellationReason: reason,
          },
        });

        if (updated.count !== 1) {
          throw new Error("CERTIFICATE_STATE_CHANGED");
        }

        await tx.auditLog.create({
          data: {
            actorId: authReq.user!.id,
            action: "CERTIFICATE_CANCELLED",
            entityType: "Certificate",
            entityId: certificate.id,
            details: {
              certificateNumber,
              reason,
            },
          },
        });

        await tx.outboxEvent.create({
          data: {
            eventType: "CertificateCancelled",
            aggregateId: certificate.id,
            payload: {
              certificateId: certificate.id,
              certificateNumber,
              reason,
              cancelledBy: authReq.user!.id,
            },
            status: OutboxStatus.PENDING,
          },
        });

        return {
          certificateNumber,
          status: CertificateStatus.CANCELLED,
        };
      });

      return res.status(200).json({
        message: "Certificate cancelled successfully.",
        ...result,
      });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "CERTIFICATE_NOT_FOUND") {
          return res.status(404).json({ message: "Certificate not found." });
        }

        if (error.message === "CERTIFICATE_NOT_VALID") {
          return res.status(409).json({
            message: "Only a currently valid certificate can be cancelled.",
          });
        }

        if (error.message === "CERTIFICATE_STATE_CHANGED") {
          return res.status(409).json({
            message: "Certificate status changed. Please refresh and retry.",
          });
        }
      }

      console.error("Certificate cancellation failed:", error);
      return res.status(500).json({
        message: "Unable to cancel certificate.",
      });
    }
  },
);

export default router;
