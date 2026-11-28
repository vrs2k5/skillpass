import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const candidates = await prisma.candidate.findMany({
    where: { isEligible: false },
    select: {
      id: true,
      fullName: true,
      marks: true,
      attendancePercent: true,
      batch: {
        select: {
          id: true,
          status: true,
        },
      },
    },
    take: 10,
  });

  console.log(JSON.stringify(candidates, null, 2));
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
