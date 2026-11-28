import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const candidates = await prisma.candidate.findMany({
    where: {
      batchId: "0b0b7b17-f8ec-403c-8157-32d770fbdb8d",
    },
    select: {
      id: true,
      candidateCode: true,
      fullName: true,
      marks: true,
      attendancePercent: true,
      isEligible: true,
      batch: {
        select: {
          status: true,
          ruleVersionId: true,
        },
      },
    },
  });

  console.log(JSON.stringify(candidates, null, 2));
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
