import express from "express";
import { createHmac, timingSafeEqual } from "crypto";

const app = express();
const secret = "skillpass-local-partner-secret-change-me";

app.post(
  "/webhook",
  express.raw({ type: "application/json" }),
  (req, res) => {
    const eventId = req.header("X-SkillPass-Event-Id") || "";
    const eventType = req.header("X-SkillPass-Event-Type") || "";
    const timestamp = req.header("X-SkillPass-Timestamp") || "";
    const supplied = req.header("X-SkillPass-Signature") || "";

    const body = Buffer.isBuffer(req.body)
      ? req.body.toString("utf8")
      : "";

    const expected =
      "sha256=" +
      createHmac("sha256", secret)
        .update(`${timestamp}.${body}`)
        .digest("hex");

    const a = Buffer.from(supplied);
    const b = Buffer.from(expected);

    const valid =
      a.length === b.length && timingSafeEqual(a, b);

    console.log("----------------------------------------");
    console.log("Partner webhook received");
    console.log("Event ID:", eventId);
    console.log("Event type:", eventType);
    console.log("Signature valid:", valid);
    console.log("Payload:", body);

    if (!valid) {
      return res.status(401).json({ message: "Invalid signature" });
    }

    return res.status(200).json({ received: true });
  },
);

app.listen(4000, () => {
  console.log("Simulated partner listening at http://localhost:4000");
});
