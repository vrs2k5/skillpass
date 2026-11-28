import { PrismaClient } from "@prisma/client";
import { createHash, randomBytes } from "crypto";

const prisma = new PrismaClient();

async function main() {
  const rawKey = randomBytes(32).toString("hex");
  const keyHash = createHash("sha256").update(rawKey).digest("hex");

  const partner = await prisma.partnerApiKey.create({
    data: {
      partnerName: "SkillPass Demo Partner",
      keyHash,
      isActive: true,
    },
  });

  console.log("Partner:", partner.partnerName);
  console.log("Partner ID:", partner.id);
  console.log("API KEY (copy it now; it cannot be retrieved later):");
  console.log(rawKey);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
