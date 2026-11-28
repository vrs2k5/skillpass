import { PrismaClient, OutboxStatus } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const secret = "skillpass-local-partner-secret-change-me";

  const oldCertificate = await prisma.certificate.findUnique({
    where: {
      certificateNumber: "SP-2026-6DAC364E8272460A",
    },
  });

  if (!oldCertificate) {
    throw new Error("Original test certificate not found.");
  }

  await prisma.webhookSubscription.create({
    data: {
      partnerName: "SkillPass Demo Partner",
      endpointUrl: "http://localhost:4000/webhook",
      secret,
      isActive: true,
    },
  });

  const event = await prisma.outboxEvent.create({
    data: {
      eventType: "CertificateReplaced",
      aggregateId: oldCertificate.id,
      payload: {
        oldCertificateNumber: "SP-2026-6DAC364E8272460A",
        newCertificateNumber: "SP-2026-9E612B32207342E9",
        testReplay: true,
      },
      status: OutboxStatus.PENDING,
    },
  });

  console.log("Partner subscription created.");
  console.log("Test webhook event:", event.id);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
