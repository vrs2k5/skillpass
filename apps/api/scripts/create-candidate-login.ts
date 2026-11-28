import { PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash("Candidate@123", 12);

  await prisma.user.upsert({
    where: { email: "rahul@example.com" },
    update: {
      passwordHash,
      role: Role.CANDIDATE,
      isActive: true,
    },
    create: {
      name: "Rahul Kumar",
      email: "rahul@example.com",
      passwordHash,
      role: Role.CANDIDATE,
      isActive: true,
    },
  });

  console.log("Development candidate account created.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
