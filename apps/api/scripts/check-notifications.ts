import { prisma } from "../src/lib/prisma";

async function main() {
  const rows = await prisma.notification.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      channel: true,
      status: true,
      destination: true,
      messageType: true,
    },
  });

  console.table(rows);
  console.log("Total notification records:", rows.length);
}

main()
  .catch(console.error)
  .finally(async () => {
    await prisma.$disconnect();
  });
