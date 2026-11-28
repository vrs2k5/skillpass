import { Router, Request, Response } from "express";
import { createHash } from "crypto";
import { z } from "zod";
import Redis from "ioredis";
import { prisma } from "../lib/prisma";

const router = Router();

const redis = new Redis({
  host: process.env.REDIS_HOST || "localhost",
  port: Number(process.env.REDIS_PORT || 6379),
  maxRetriesPerRequest: 1,
});

const certificateNumberPattern = /^SP-[0-9]{4}-[A-F0-9]{16}$/;

const requestSchema = z.object({
  certificateNumbers: z.array(z.string().trim().min(1).max(100))
    .min(1)
    .max(1000),
});

router.post("/verify", async (req: Request, res: Response) => {
  try {
    const apiKey = req.header("x-api-key");

    if (!apiKey || apiKey.length > 256) {
      return res.status(401).json({ message: "Valid API key required." });
    }

    const keyHash = createHash("sha256").update(apiKey).digest("hex");

    const partner = await prisma.partnerApiKey.findUnique({
      where: { keyHash },
      select: { id: true, isActive: true },
    });

    if (!partner || !partner.isActive) {
      return res.status(401).json({ message: "Invalid or inactive API key." });
    }

    // Fixed-window limit: 60 requests per partner per minute.
    const minute = Math.floor(Date.now() / 60000);
    const rateKey = `partner-verify:${partner.id}:${minute}`;
    const requestCount = await redis.incr(rateKey);

    if (requestCount === 1) {
      await redis.expire(rateKey, 120);
    }

    if (requestCount > 60) {
      return res.status(429).json({
        message: "Partner rate limit exceeded.",
        limit: 60,
        window: "1 minute",
      });
    }

    const parsed = requestSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        message: "Provide between 1 and 1000 certificate numbers.",
        errors: parsed.error.flatten(),
      });
    }

    await prisma.partnerApiKey.update({
      where: { id: partner.id },
      data: { lastUsedAt: new Date() },
    });

    const requested = parsed.data.certificateNumbers;
    const validFormat = [...new Set(
      requested.filter((number) => certificateNumberPattern.test(number)),
    )];

    const certificates = validFormat.length
      ? await prisma.certificate.findMany({
          where: { certificateNumber: { in: validFormat } },
          select: {
            certificateNumber: true,
            status: true,
            issuedAt: true,
            replacement: {
              select: { certificateNumber: true },
            },
          },
        })
      : [];

    const byNumber = new Map(
      certificates.map((certificate) => [
        certificate.certificateNumber,
        certificate,
      ]),
    );

    const results = requested.map((certificateNumber) => {
      if (!certificateNumberPattern.test(certificateNumber)) {
        return {
          certificateNumber,
          status: "INVALID_FORMAT",
          genuine: false,
        };
      }

      const certificate = byNumber.get(certificateNumber);

      if (!certificate) {
        return {
          certificateNumber,
          status: "NOT_FOUND",
          genuine: false,
        };
      }

      return {
        certificateNumber,
        status: certificate.status,
        genuine: certificate.status === "VALID",
        issuedAt: certificate.issuedAt,
        replacementCertificateNumber:
          certificate.replacement?.certificateNumber ?? null,
      };
    });

    return res.json({
      partnerId: partner.id,
      requestedCount: requested.length,
      results,
    });
  } catch (error) {
    console.error("Partner bulk verification failed:", error);
    return res.status(503).json({
      message: "Partner verification is temporarily unavailable.",
    });
  }
});

export default router;
