import "dotenv/config";
import { prisma } from "./lib/prisma";
import {
  closeNotificationWorker,
  notificationWorker,
  startOutboxPublisher,
} from "./workers/notification-worker";

console.log("SkillPass notification worker starting...");

notificationWorker.waitUntilReady()
  .then(() => {
    console.log("BullMQ notification worker connected to Redis.");
    void startOutboxPublisher();
  })
  .catch((error) => {
    console.error("Worker startup failed:", error);
    process.exitCode = 1;
  });

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`${signal} received. Shutting down worker...`);

  try {
    await closeNotificationWorker();
    await prisma.$disconnect();
    console.log("Worker shut down successfully.");
  } catch (error) {
    console.error("Worker shutdown failed:", error);
    process.exitCode = 1;
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
