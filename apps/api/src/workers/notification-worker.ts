import {
  CertificateStatus,
  DeliveryStatus,
  NotificationChannel,
  OutboxStatus,
} from "@prisma/client";
import { Job, Queue, Worker } from "bullmq";
import { createHmac } from "crypto";
import { prisma } from "../lib/prisma";

const queueName = "skillpass-notifications";

const connection = {
  host: process.env.REDIS_HOST || "localhost",
  port: Number(process.env.REDIS_PORT) || 6379,
  maxRetriesPerRequest: null,
};

const notificationQueue = new Queue(queueName, { connection });

const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

let publisherStopping = false;
let publisherStarted = false;

async function sendWhatsApp(destination: string, message: string) {
  if (process.env.SIMULATE_WHATSAPP_FAILURE === "true") {
    throw new Error("Simulated WhatsApp provider failure");
  }

  console.log(`[WhatsApp SIMULATED] To: ${destination} | ${message}`);
}

async function sendSms(destination: string, message: string) {
  if (process.env.SIMULATE_SMS_FAILURE === "true") {
    throw new Error("Simulated SMS provider failure");
  }

  console.log(`[SMS SIMULATED] To: ${destination} | ${message}`);
}

async function processBatchApproved(batchId: string) {
  const batch = await prisma.batch.findUnique({
    where: { id: batchId },
    include: { course: true },
  });

  if (!batch) {
    throw new Error(`Batch ${batchId} was not found`);
  }

  const candidates = await prisma.candidate.findMany({
    where: {
      batchId,
      isEligible: true,
    },
  });

  for (const candidate of candidates) {
    if (!candidate.phone) {
      console.warn(
        `Candidate ${candidate.id} has no phone number; notification skipped.`,
      );
      continue;
    }

    const certificate = await prisma.certificate.findFirst({
      where: {
        candidateId: candidate.id,
        courseId: batch.courseId,
        status: CertificateStatus.VALID,
      },
    });

    if (!certificate) {
      console.warn(
        `No valid certificate found for candidate ${candidate.id}.`,
      );
      continue;
    }

    const whatsappKey = `${certificate.id}:WHATSAPP`;
    const smsKey = `${certificate.id}:SMS`;

    const existingSms = await prisma.notification.findUnique({
      where: { dedupeKey: smsKey },
    });

    if (existingSms?.status === DeliveryStatus.SENT) {
      continue;
    }

    const message =
      `Congratulations ${candidate.fullName}! Your ${batch.course.name} ` +
      `certificate ${certificate.certificateNumber} has been issued.`;

    const whatsapp = await prisma.notification.upsert({
      where: { dedupeKey: whatsappKey },
      create: {
        candidateId: candidate.id,
        channel: NotificationChannel.WHATSAPP,
        destination: candidate.phone,
        messageType: "CERTIFICATE_ISSUED",
        dedupeKey: whatsappKey,
        status: DeliveryStatus.PENDING,
      },
      update: {},
    });

    if (whatsapp.status !== DeliveryStatus.SENT) {
      try {
        await sendWhatsApp(candidate.phone, message);

        await prisma.notification.update({
          where: { id: whatsapp.id },
          data: {
            status: DeliveryStatus.SENT,
            attempts: { increment: 1 },
            sentAt: new Date(),
            lastError: null,
          },
        });

        continue;
      } catch (error) {
        const reason =
          error instanceof Error ? error.message : "Unknown WhatsApp error";

        console.error(
          `WhatsApp failed for ${candidate.id}; trying SMS: ${reason}`,
        );

        await prisma.notification.update({
          where: { id: whatsapp.id },
          data: {
            status: DeliveryStatus.FAILED,
            attempts: { increment: 1 },
            lastError: reason,
          },
        });
      }
    }

    const sms = await prisma.notification.upsert({
      where: { dedupeKey: smsKey },
      create: {
        candidateId: candidate.id,
        channel: NotificationChannel.SMS,
        destination: candidate.phone,
        messageType: "CERTIFICATE_ISSUED",
        dedupeKey: smsKey,
        status: DeliveryStatus.PENDING,
      },
      update: {},
    });

    if (sms.status !== DeliveryStatus.SENT) {
      try {
        await sendSms(candidate.phone, message);

        await prisma.notification.update({
          where: { id: sms.id },
          data: {
            status: DeliveryStatus.SENT,
            attempts: { increment: 1 },
            sentAt: new Date(),
            lastError: null,
          },
        });
      } catch (error) {
        const reason =
          error instanceof Error ? error.message : "Unknown SMS error";

        await prisma.notification.update({
          where: { id: sms.id },
          data: {
            status: DeliveryStatus.FAILED,
            attempts: { increment: 1 },
            lastError: reason,
          },
        });

        throw new Error(`SMS delivery failed for ${candidate.id}: ${reason}`);
      }
    }
  }

  console.log(`Notification processing completed for batch ${batchId}`);
}

async function processPartnerWebhooks(
  event: {
    id: string;
    eventType: string;
    aggregateId: string;
    payload: unknown;
    createdAt: Date;
  },
) {
  const subscriptions = await prisma.webhookSubscription.findMany({
    where: { isActive: true },
  });

  if (subscriptions.length === 0) {
    console.log(`No active partner webhook subscriptions for ${event.eventType}.`);
    return;
  }

  const body = JSON.stringify({
    id: event.id,
    type: event.eventType,
    occurredAt: event.createdAt.toISOString(),
    data: event.payload,
  });

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const failures: string[] = [];

  for (const subscription of subscriptions) {
    try {
      const endpoint = new URL(subscription.endpointUrl);

      if (!["http:", "https:"].includes(endpoint.protocol)) {
        throw new Error("Webhook URL must use HTTP or HTTPS");
      }

      const signature = createHmac("sha256", subscription.secret)
        .update(`${timestamp}.${body}`)
        .digest("hex");

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-SkillPass-Event-Id": event.id,
          "X-SkillPass-Event-Type": event.eventType,
          "X-SkillPass-Timestamp": timestamp,
          "X-SkillPass-Signature": `sha256=${signature}`,
        },
        body,
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });

      if (!response.ok) {
        throw new Error(`Partner returned HTTP ${response.status}`);
      }

      console.log(
        `Webhook delivered: event=${event.id}, partner=${subscription.partnerName}`,
      );
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Unknown webhook error";

      console.error(
        `Webhook delivery failed: event=${event.id}, partner=${subscription.partnerName}: ${reason}`,
      );

      failures.push(subscription.partnerName);
    }
  }

  if (failures.length > 0) {
    throw new Error(
      `Webhook delivery failed for ${failures.length} partner(s): ${failures.join(", ")}`,
    );
  }
}

async function processOutboxJob(job: Job<{ outboxEventId: string }>) {
  const event = await prisma.outboxEvent.findUnique({
    where: { id: job.data.outboxEventId },
  });

  if (!event) {
    throw new Error(`Outbox event ${job.data.outboxEventId} not found`);
  }

  if (event.eventType === "BatchApproved") {
    await processBatchApproved(event.aggregateId);
    return;
  }

  if (
    event.eventType === "CertificateCancelled" ||
    event.eventType === "CertificateReplaced"
  ) {
    await processPartnerWebhooks(event);
    return;
  }

  console.log(`No notification handler for event: ${event.eventType}`);
}

export const notificationWorker = new Worker(
  queueName,
  processOutboxJob,
  {
    connection,
    concurrency: 5,
  },
);

notificationWorker.on("completed", (job) => {
  console.log(`Notification job completed: ${job.id}`);
});

notificationWorker.on("failed", async (job, error) => {
  console.error(`Notification job failed: ${job?.id}`, error.message);

  if (!job) return;

  const maxAttempts = Number(job.opts.attempts) || 1;

  if (job.attemptsMade >= maxAttempts) {
    await prisma.outboxEvent.updateMany({
      where: {
        id: job.data.outboxEventId,
        status: OutboxStatus.PUBLISHED,
      },
      data: {
        status: OutboxStatus.FAILED,
      },
    });
  }
});

export async function startOutboxPublisher() {
  if (publisherStarted) return;

  publisherStarted = true;
  publisherStopping = false;

  console.log("Outbox publisher started.");

  while (!publisherStopping) {
    try {
      const now = new Date();
      const staleBefore = new Date(now.getTime() - 120_000);

      const events = await prisma.outboxEvent.findMany({
        where: {
          OR: [
            {
              status: OutboxStatus.PENDING,
              availableAt: { lte: now },
            },
            {
              status: OutboxStatus.PROCESSING,
              lockedAt: { lt: staleBefore },
            },
          ],
        },
        orderBy: { createdAt: "asc" },
        take: 20,
      });

      for (const event of events) {
        const claimed = await prisma.outboxEvent.updateMany({
          where: {
            id: event.id,
            OR: [
              {
                status: OutboxStatus.PENDING,
                availableAt: { lte: now },
              },
              {
                status: OutboxStatus.PROCESSING,
                lockedAt: { lt: staleBefore },
              },
            ],
          },
          data: {
            status: OutboxStatus.PROCESSING,
            lockedAt: new Date(),
            attempts: { increment: 1 },
          },
        });

        if (claimed.count !== 1) continue;

        try {
          await notificationQueue.add(
            "process-outbox-event",
            { outboxEventId: event.id },
            {
              jobId: `outbox-${event.id}`,
              attempts: 5,
              backoff: {
                type: "exponential",
                delay: 2000,
              },
              removeOnComplete: false,
              removeOnFail: false,
            },
          );

          await prisma.outboxEvent.updateMany({
            where: {
              id: event.id,
              status: OutboxStatus.PROCESSING,
            },
            data: {
              status: OutboxStatus.PUBLISHED,
              lockedAt: null,
              publishedAt: new Date(),
            },
          });

          console.log(`Published outbox event ${event.id}`);
        } catch (error) {
          const reason =
            error instanceof Error ? error.message : "Unknown queue error";

          console.error(`Could not publish event ${event.id}: ${reason}`);

          await prisma.outboxEvent.updateMany({
            where: {
              id: event.id,
              status: OutboxStatus.PROCESSING,
            },
            data: {
              status: OutboxStatus.PENDING,
              lockedAt: null,
              availableAt: new Date(Date.now() + 10_000),
            },
          });
        }
      }
    } catch (error) {
      console.error("Outbox polling error:", error);
    }

    await sleep(2000);
  }

  publisherStarted = false;
  console.log("Outbox publisher stopped.");
}

export async function closeNotificationWorker() {
  publisherStopping = true;
  await notificationWorker.close();
  await notificationQueue.close();
}
