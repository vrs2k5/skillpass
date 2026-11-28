import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { createHash, randomBytes } from "crypto";

const prisma = new PrismaClient();
const baseUrl = process.env.TEST_API_URL || "http://localhost:3000";
const rawKey = randomBytes(32).toString("hex");
const keyHash = createHash("sha256").update(rawKey).digest("hex");

let partnerId = "";

before(async () => {
  await prisma.$connect();

  const health = await fetch(`${baseUrl}/health/ready`);
  assert.equal(health.status, 200, "API and database must be ready");

  const partner = await prisma.partnerApiKey.create({
    data: {
      partnerName: "Automated Test Partner",
      keyHash,
      isActive: true,
    },
  });

  partnerId = partner.id;
});

after(async () => {
  if (partnerId) {
    await prisma.partnerApiKey.deleteMany({
      where: { id: partnerId },
    });
  }

  await prisma.$disconnect();
});

test("PostgreSQL has the valid-certificate unique index", async () => {
  const indexes = await prisma.$queryRaw<
    Array<{ indexname: string; indexdef: string }>
  >`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE indexname = 'Certificate_one_valid_per_candidate_course'
  `;

  assert.equal(indexes.length, 1);
  assert.match(indexes[0].indexdef, /UNIQUE/i);
  assert.match(indexes[0].indexdef, /VALID/);
});

test("database rejects a second valid certificate for the same candidate and course", async (t) => {
  const existing = await prisma.certificate.findFirst({
    where: { status: "VALID" },
    select: { candidateId: true, courseId: true },
  });

  if (!existing) {
    t.skip("No existing valid certificate available for this integration test.");
    return;
  }

  await assert.rejects(
    prisma.certificate.create({
      data: {
        candidateId: existing.candidateId,
        courseId: existing.courseId,
        certificateNumber: `SP-2099-${randomBytes(8).toString("hex").toUpperCase()}`,
        idempotencyKey: `automated-test:${randomBytes(16).toString("hex")}`,
        status: "VALID",
      },
    }),
    (error: any) => error.code === "P2002",
  );
});

test("partner API rejects an invalid API key", async () => {
  const response = await fetch(`${baseUrl}/api/partner/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": "invalid-test-key",
    },
    body: JSON.stringify({
      certificateNumbers: ["SP-2026-0000000000000000"],
    }),
  });

  assert.equal(response.status, 401);
});

test("partner bulk verification accepts 1,000 certificate numbers", async () => {
  const certificateNumbers = Array.from(
    { length: 1000 },
    (_, index) => `SP-2098-${index.toString(16).toUpperCase().padStart(16, "0")}`,
  );

  const response = await fetch(`${baseUrl}/api/partner/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": rawKey,
    },
    body: JSON.stringify({ certificateNumbers }),
  });

  assert.equal(response.status, 200);

  const result = await response.json() as {
    requestedCount: number;
    results: unknown[];
  };

  assert.equal(result.requestedCount, 1000);
  assert.equal(result.results.length, 1000);
});

test("partner bulk verification rejects 1,001 certificate numbers", async () => {
  const certificateNumbers = Array.from(
    { length: 1001 },
    (_, index) => `SP-2097-${index.toString(16).toUpperCase().padStart(16, "0")}`,
  );

  const response = await fetch(`${baseUrl}/api/partner/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": rawKey,
    },
    body: JSON.stringify({ certificateNumbers }),
  });

  assert.equal(response.status, 400);
});

test("partner rate limit blocks requests above 60 per minute", async () => {
  let lastStatus = 0;

  for (let index = 0; index < 61; index++) {
    const response = await fetch(`${baseUrl}/api/partner/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": rawKey,
      },
      body: JSON.stringify({
        certificateNumbers: ["SP-2026-0000000000000000"],
      }),
    });

    lastStatus = response.status;
  }

  assert.equal(lastStatus, 429);
});
