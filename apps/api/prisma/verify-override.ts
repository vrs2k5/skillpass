import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const candidate = await prisma.candidate.findUnique({
    where: {
      id: "6efd70f0-f981-4164-ba55-f5033b6c92b5",
    },
    select: {
      isEligible: true,
      overrideReason: true,
      overrideById: true,
    },
  });

  const audit = await prisma.auditLog.findMany({
    where: {
      entityId: "6efd70f0-f981-4164-ba55-f5033b6c92b5",
      action: "CANDIDATE_ELIGIBILITY_OVERRIDDEN",
    },
  });

  console.log(JSON.stringify({ candidate, audit }, null, 2));
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
