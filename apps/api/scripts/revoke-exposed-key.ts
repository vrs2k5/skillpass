import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const result = await prisma.partnerApiKey.updateMany({
    where: {
      id: "02f0269b-87ff-4f34-8155-21a1a8b8df7a",
    },
    data: { isActive: false },
  });

  console.log("Deactivated exposed partner keys:", result.count);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
