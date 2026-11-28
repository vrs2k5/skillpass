import { PrismaClient, CertificateStatus } from "@prisma/client";
import { randomUUID } from "crypto";

const prisma = new PrismaClient();

async function main() {
  const existing = await prisma.certificate.findFirst({
    where: { status: CertificateStatus.VALID },
    select: { candidateId: true, courseId: true },
  });

  if (!existing) {
    throw new Error("No valid certificate available for this test.");
  }

  try {
    const accidental = await prisma.certificate.create({
      data: {
        candidateId: existing.candidateId,
        courseId: existing.courseId,
        certificateNumber: `SP-2099-${randomUUID().replace(/-/g, "").slice(0, 16).toUpperCase()}`,
        idempotencyKey: `uniqueness-test:${randomUUID()}`,
        status: CertificateStatus.VALID,
      },
    });

    await prisma.certificate.delete({
      where: { id: accidental.id },
    });

    throw new Error("FAIL: PostgreSQL accepted a duplicate valid certificate.");
  } catch (error: any) {
    if (error.code === "P2002") {
      console.log("PASS: PostgreSQL rejected the duplicate valid certificate.");
      return;
    }

    throw error;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
