
import { PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const district = await prisma.district.upsert({
    where: { name: "Hyderabad" },
    update: {},
    create: { name: "Hyderabad" },
  });

  const centre = await prisma.trainingCentre.upsert({
    where: { code: "NSM-HYD-001" },
    update: {},
    create: {
      name: "Navodaya Training Centre Hyderabad",
      code: "NSM-HYD-001",
    },
  });

  const course = await prisma.course.upsert({
    where: { code: "NSM-FSD-001" },
    update: {},
    create: {
      code: "NSM-FSD-001",
      name: "Full Stack Development",
      description: "Full Stack Development Certification",
    },
  });

  const rule = await prisma.courseRuleVersion.upsert({
    where: {
      courseId_version: {
        courseId: course.id,
        version: 1,
      },
    },
    update: {},
    create: {
      courseId: course.id,
      version: 1,
      passMark: 40,
      minAttendance: 75,
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      rules: {
        passMark: 40,
        minAttendance: 75,
      },
    },
  });

  const centrePassword = await bcrypt.hash(
    "SkillPass@123",
    12
  );

  const officerPassword = await bcrypt.hash(
    "DistrictOfficer@123",
    12
  );

  const statePassword = await bcrypt.hash(
    "StateAdmin@123",
    12
  );

  const centreAdmin = await prisma.user.upsert({
    where: { email: "centre.admin@skillpass.local" },
    update: {
      passwordHash: centrePassword,
      role: Role.CENTRE_ADMIN,
      districtId: district.id,
      centreId: centre.id,
      isActive: true,
    },
    create: {
      name: "SkillPass Centre Admin",
      email: "centre.admin@skillpass.local",
      passwordHash: centrePassword,
      role: Role.CENTRE_ADMIN,
      districtId: district.id,
      centreId: centre.id,
    },
  });

  const officer1 = await prisma.user.upsert({
    where: { email: "district.officer1@skillpass.local" },
    update: {
      passwordHash: officerPassword,
      role: Role.DISTRICT_OFFICER,
      districtId: district.id,
      isActive: true,
    },
    create: {
      name: "District Officer One",
      email: "district.officer1@skillpass.local",
      passwordHash: officerPassword,
      role: Role.DISTRICT_OFFICER,
      districtId: district.id,
    },
  });

  const officer2 = await prisma.user.upsert({
    where: { email: "district.officer2@skillpass.local" },
    update: {
      passwordHash: officerPassword,
      role: Role.DISTRICT_OFFICER,
      districtId: district.id,
      isActive: true,
    },
    create: {
      name: "District Officer Two",
      email: "district.officer2@skillpass.local",
      passwordHash: officerPassword,
      role: Role.DISTRICT_OFFICER,
      districtId: district.id,
    },
  });

  const stateAdmin = await prisma.user.upsert({
    where: { email: "state.admin@skillpass.local" },
    update: {
      passwordHash: statePassword,
      role: Role.STATE_ADMIN,
      isActive: true,
    },
    create: {
      name: "SkillPass State Administrator",
      email: "state.admin@skillpass.local",
      passwordHash: statePassword,
      role: Role.STATE_ADMIN,
    },
  });

  console.log("SkillPass development data created successfully!");
  console.log("-----------------------------------------------");
  console.log("District ID:", district.id);
  console.log("Centre ID:", centre.id);
  console.log("Course ID:", course.id);
  console.log("Rule Version ID:", rule.id);
  console.log("Centre Admin ID:", centreAdmin.id);
  console.log("District Officer 1 ID:", officer1.id);
  console.log("District Officer 2 ID:", officer2.id);
  console.log("State Admin ID:", stateAdmin.id);
  console.log("-----------------------------------------------");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
