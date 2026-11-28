import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const duplicates = await prisma.certificate.groupBy({
    by: ["candidateId", "courseId"],
    where: { status: "VALID" },
    _count: { id: true },
    having: {
      id: { _count: { gt: 1 } },
    },
  });

  console.log("Duplicate valid candidate/course pairs:", duplicates.length);
  console.log(duplicates);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
