import { Router } from "express";
import { prisma } from "../lib/prisma";

const router = Router();

// Public endpoint: no login required.
router.get("/:certificateNumber", async (req, res) => {
  const certificateNumber = String(req.params.certificateNumber || "")
    .trim()
    .toUpperCase();

  if (!/^SP-[0-9]{4}-[A-F0-9]{16}$/.test(certificateNumber)) {
    return res.status(400).json({
      status: "INVALID_FORMAT",
      message: "Certificate number format is invalid.",
    });
  }

  try {
    const certificate = await prisma.certificate.findUnique({
      where: { certificateNumber },
      select: {
        certificateNumber: true,
        status: true,
        issuedAt: true,
        replacement: {
          select: {
            certificateNumber: true,
          },
        },
        candidate: {
          select: {
            fullName: true,
            batch: {
              select: {
                course: {
                  select: {
                    name: true,
                    code: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!certificate) {
      return res.status(404).json({
        status: "NOT_FOUND",
        genuine: false,
        message: "No certificate was found with this number.",
      });
    }

    const genuine = certificate.status === "VALID";

    return res.status(200).json({
      status: certificate.status,
      genuine,
      certificateNumber: certificate.certificateNumber,
      candidateName: certificate.candidate.fullName,
      course: certificate.candidate.batch.course.name,
      courseCode: certificate.candidate.batch.course.code,
      issuedAt: certificate.issuedAt,
      replacementCertificateNumber:
        certificate.replacement?.certificateNumber ?? null,
      message:
        certificate.status === "VALID"
          ? "This is a genuine and currently valid SkillPass certificate."
          : certificate.status === "REPLACED"
            ? "This certificate has been replaced. Check the replacement certificate number."
            : "This certificate is cancelled and is no longer valid.",
    });
  } catch (error) {
    console.error("Certificate verification failed:", error);

    return res.status(503).json({
      status: "SERVICE_UNAVAILABLE",
      genuine: false,
      message: "Verification is temporarily unavailable. Please try again.",
    });
  }
});

export default router;
