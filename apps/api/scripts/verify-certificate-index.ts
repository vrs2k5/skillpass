import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const indexes = await prisma.$queryRaw<
    Array<{ indexname: string; indexdef: string }>
  >`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE indexname = 'Certificate_one_valid_per_candidate_course'
  `;

  console.log("Unique index found:", indexes.length === 1);
  console.log(indexes);

  const duplicates = await prisma.certificate.groupBy({
    by: ["candidateId", "courseId"],
    where: { status: "VALID" },
    _count: { id: true },
    having: { id: { _count: { gt: 1 } } },
  });

  console.log("Duplicate valid candidate/course pairs:", duplicates.length);

  if (indexes.length !== 1 || duplicates.length !== 0) {
    throw new Error("Certificate uniqueness check failed.");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
