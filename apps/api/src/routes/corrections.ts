import { Router } from "express";
import {
  CertificateStatus,
  CorrectionStatus,
  OutboxStatus,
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

// Candidate submits a correction request for their own certificate.
router.post(
  "/candidates/corrections",
  authenticate,
  authorize(Role.CANDIDATE),
  async (req, res) => {
    const authReq = req as AuthRequest;
    const certificateNumber = String(req.body?.certificateNumber || "")
      .trim()
      .toUpperCase();
    const proposedName = String(req.body?.proposedName || "").trim();
    const reason = String(req.body?.reason || "").trim();

    if (
      !/^SP-[0-9]{4}-[A-F0-9]{16}$/.test(certificateNumber) ||
      proposedName.length < 2 ||
      proposedName.length > 150 ||
      reason.length < 5 ||
      reason.length > 1000
    ) {
      return res.status(400).json({
        message: "Provide a valid certificate number, proposed name, and reason.",
      });
    }

    try {
      const certificate = await prisma.certificate.findUnique({
        where: { certificateNumber },
        select: {
          id: true,
          status: true,
          candidate: {
            select: {
              id: true,
              email: true,
            },
          },
        },
      });

      if (!certificate) {
        return res.status(404).json({ message: "Certificate not found." });
      }

      if (
        !certificate.candidate.email ||
        certificate.candidate.email.toLowerCase() !== authReq.user!.email.toLowerCase()
      ) {
        return res.status(403).json({
          message: "This certificate is not associated with your account.",
        });
      }

      if (certificate.status !== CertificateStatus.VALID) {
        return res.status(409).json({
          message: "Only a currently valid certificate can be corrected.",
        });
      }

      const pending = await prisma.correctionRequest.findFirst({
        where: {
          certificateId: certificate.id,
          status: CorrectionStatus.PENDING,
        },
      });

      if (pending) {
        return res.status(409).json({
          message: "A correction request is already pending for this certificate.",
        });
      }

      const request = await prisma.correctionRequest.create({
        data: {
          candidateId: certificate.candidate.id,
          certificateId: certificate.id,
          proposedDetails: { fullName: proposedName },
          reason,
        },
      });

      await prisma.auditLog.create({
        data: {
          actorId: authReq.user!.id,
          action: "CERTIFICATE_CORRECTION_REQUESTED",
          entityType: "CorrectionRequest",
          entityId: request.id,
          details: { certificateNumber },
        },
      });

      return res.status(201).json({
        message: "Correction request submitted for State Admin review.",
        correctionRequestId: request.id,
        status: request.status,
      });
    } catch (error) {
      console.error("Correction request failed:", error);
      return res.status(500).json({
        message: "Unable to submit correction request.",
      });
    }
  },
);

// State Admin approves or rejects a correction request.
router.post(
  "/state/corrections/:correctionId/decision",
  authenticate,
  authorize(Role.STATE_ADMIN),
  async (req, res) => {
    const authReq = req as AuthRequest;
    const correctionId = String(req.params.correctionId || "");
    const decision = req.body?.decision;
    const remarks = String(req.body?.remarks || "").trim();

    if (
      !["APPROVED", "REJECTED"].includes(decision) ||
      (decision === "REJECTED" && remarks.length < 5) ||
      remarks.length > 1000
    ) {
      return res.status(400).json({
        message: "Provide APPROVED or REJECTED and valid review remarks.",
      });
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        const request = await tx.correctionRequest.findUnique({
          where: { id: correctionId },
          include: {
            candidate: true,
            certificate: true,
          },
        });

        if (!request) throw new Error("REQUEST_NOT_FOUND");
        if (request.status !== CorrectionStatus.PENDING) {
          throw new Error("REQUEST_ALREADY_REVIEWED");
        }

        if (decision === "REJECTED") {
          const updated = await tx.correctionRequest.updateMany({
            where: {
              id: correctionId,
              status: CorrectionStatus.PENDING,
            },
            data: {
              status: CorrectionStatus.REJECTED,
              reviewedById: authReq.user!.id,
              reviewerRemarks: remarks,
              reviewedAt: new Date(),
            },
          });

          if (updated.count !== 1) throw new Error("REQUEST_ALREADY_REVIEWED");

          await tx.auditLog.create({
            data: {
              actorId: authReq.user!.id,
              action: "CERTIFICATE_CORRECTION_REJECTED",
              entityType: "CorrectionRequest",
              entityId: correctionId,
              details: { remarks },
            },
          });

          return { status: CorrectionStatus.REJECTED };
        }

        if (request.certificate.status !== CertificateStatus.VALID) {
          throw new Error("CERTIFICATE_NOT_VALID");
        }

        const details = request.proposedDetails as { fullName?: unknown };
        const newName =
          typeof details.fullName === "string" ? details.fullName.trim() : "";

        if (newName.length < 2 || newName.length > 150) {
          throw new Error("INVALID_PROPOSED_NAME");
        }

        const updatedRequest = await tx.correctionRequest.updateMany({
          where: {
            id: correctionId,
            status: CorrectionStatus.PENDING,
          },
          data: {
            status: CorrectionStatus.APPROVED,
            reviewedById: authReq.user!.id,
            reviewerRemarks: remarks,
            reviewedAt: new Date(),
          },
        });

        if (updatedRequest.count !== 1) {
          throw new Error("REQUEST_ALREADY_REVIEWED");
        }

        const newCertificateNumber =
          `SP-${new Date().getFullYear()}-${randomUUID()
            .replace(/-/g, "")
            .slice(0, 16)
            .toUpperCase()}`;

        const newCertificate = await tx.certificate.create({
          data: {
            certificateNumber: newCertificateNumber,
            candidateId: request.candidateId,
            courseId: request.certificate.courseId,
            status: CertificateStatus.VALID,
            idempotencyKey: `correction:${correctionId}`,
          },
        });

        const oldCertificate = await tx.certificate.updateMany({
          where: {
            id: request.certificateId,
            status: CertificateStatus.VALID,
          },
          data: {
            status: CertificateStatus.REPLACED,
            replacedById: newCertificate.id,
          },
        });

        if (oldCertificate.count !== 1) {
          throw new Error("CERTIFICATE_STATE_CHANGED");
        }

        await tx.candidate.update({
          where: { id: request.candidateId },
          data: { fullName: newName },
        });

        await tx.auditLog.create({
          data: {
            actorId: authReq.user!.id,
            action: "CERTIFICATE_REPLACED",
            entityType: "Certificate",
            entityId: request.certificateId,
            details: {
              oldCertificateNumber: request.certificate.certificateNumber,
              newCertificateNumber,
              correctionRequestId: correctionId,
              remarks,
            },
          },
        });

        await tx.outboxEvent.create({
          data: {
            eventType: "CertificateReplaced",
            aggregateId: request.certificateId,
            payload: {
              oldCertificateNumber: request.certificate.certificateNumber,
              newCertificateNumber,
              correctionRequestId: correctionId,
            },
            status: OutboxStatus.PENDING,
          },
        });

        return {
          status: CorrectionStatus.APPROVED,
          oldCertificateNumber: request.certificate.certificateNumber,
          newCertificateNumber,
        };
      }, {
        isolationLevel: "Serializable",
      });

      return res.status(200).json({
        message: "Correction decision recorded successfully.",
        ...result,
      });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "REQUEST_NOT_FOUND") {
          return res.status(404).json({ message: "Correction request not found." });
        }
        if (error.message === "REQUEST_ALREADY_REVIEWED") {
          return res.status(409).json({ message: "This request has already been reviewed." });
        }
        if (error.message === "CERTIFICATE_NOT_VALID") {
          return res.status(409).json({ message: "The original certificate is no longer valid." });
        }
        if (error.message === "CERTIFICATE_STATE_CHANGED") {
          return res.status(409).json({ message: "Certificate status changed. Retry after refreshing." });
        }
        if (error.message === "INVALID_PROPOSED_NAME") {
          return res.status(400).json({ message: "The proposed name is invalid." });
        }
      }

      console.error("Correction decision failed:", error);
      return res.status(500).json({
        message: "Unable to process correction decision.",
      });
    }
  },
);

export default router;
