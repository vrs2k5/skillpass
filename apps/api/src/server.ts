import "dotenv/config";
import express from "express";
import cors from "cors";

import { prisma } from "./lib/prisma";
import authRoutes from "./routes/auth";
import batchRoutes from "./routes/batches";
import approvalRoutes from "./routes/approval";
import qualityRoutes from "./routes/quality";
import stateRoutes from "./routes/state";
import courseRuleRoutes from "./routes/course-rules";
import eligibilityRoutes from "./routes/eligibility";
import verificationRoutes from "./routes/verification";
import certificateRoutes from "./routes/certificates";
import correctionRoutes from "./routes/corrections";
import partnerRoutes from "./routes/partner";

const app = express();

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.use("/api/auth", authRoutes);
app.use("/api/batches", batchRoutes);
app.use("/api/approvals", approvalRoutes);
app.use("/api/quality", qualityRoutes);
app.use("/api/state", stateRoutes);
app.use("/api/state/courses", courseRuleRoutes);
app.use("/api/state", eligibilityRoutes);
app.use("/api/verify", verificationRoutes);
app.use("/api/certificates", certificateRoutes);
app.use("/api", correctionRoutes);
app.use("/api/partner", partnerRoutes);

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "skillpass-api",
    timestamp: new Date().toISOString(),
  });
});

app.get("/health/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.status(200).json({
      status: "ready",
      service: "skillpass-api",
      database: "connected",
    });
  } catch (error) {
    console.error("Database health check failed:", error);

    res.status(503).json({
      status: "not_ready",
      service: "skillpass-api",
      database: "disconnected",
    });
  }
});

const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
  console.log(`SkillPass API running at http://localhost:${port}`);
});




