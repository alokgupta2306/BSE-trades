require("dotenv").config();
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const { generateTrades } = require("./seedTrades");

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT) || 4000;
const DEFAULT_DELAY_SECONDS = Number(process.env.PULL_DELAY_SECONDS) || 900;
const BASE_TRADE_COUNT = Number(process.env.BASE_TRADE_COUNT) || 3000;
const NEW_TRADES_PER_PULL = Number(process.env.NEW_TRADES_PER_PULL) || 200;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "";

let totalGeneratedCount = BASE_TRADE_COUNT;
let currentTrades = generateTrades(BASE_TRADE_COUNT, 1, 20261201);
const jobs = new Map();

function logWithJob(jobId, message) {
  console.log(`[mock-bse] [jobId=${jobId}] ${message}`);
}

async function deliverWebhookWithRetry(job, payload) {
  const maxRetries = 3;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(job.callbackUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-secret": WEBHOOK_SECRET,
        },
        body: JSON.stringify(payload),
      });

      if (response.ok) {
        job.status = "delivered";
        job.deliveredAt = new Date().toISOString();
        logWithJob(job.jobId, `Webhook delivered on attempt ${attempt} (count=${payload.count})`);
        return;
      }

      logWithJob(job.jobId, `Webhook attempt ${attempt} got status ${response.status}`);
    } catch (err) {
      logWithJob(job.jobId, `Webhook attempt ${attempt} failed: ${err.message}`);
    }

    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }

  job.status = "delivery_failed";
  logWithJob(job.jobId, "Webhook failed after all retries");
}

app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok", service: "mock-bse" });
});

app.get("/getTrades", (req, res) => {
  const jobId = `JOB-${crypto.randomUUID().slice(0, 8)}`;
  const callbackUrl =
    req.query.callbackUrl || "http://localhost:5000/webhooks/bse/trades";
  const rawDelay = req.query.delaySeconds ? Number(req.query.delaySeconds) : DEFAULT_DELAY_SECONDS;
  const delaySeconds = Number.isFinite(rawDelay) && rawDelay >= 0 ? rawDelay : DEFAULT_DELAY_SECONDS;

  const startedAtMs = Date.now();
  const finishAtMs = startedAtMs + delaySeconds * 1000;

  const job = {
    jobId,
    callbackUrl,
    delaySeconds,
    status: "running",
    startedAtMs,
    finishAtMs,
    deliveredAt: null,
  };

  jobs.set(jobId, job);
  logWithJob(jobId, `Accepted pull request; delay=${delaySeconds}s; callbackUrl=${callbackUrl}`);

  setTimeout(() => {
    const newBatch = generateTrades(NEW_TRADES_PER_PULL, totalGeneratedCount + 1, 20261201);
    totalGeneratedCount += NEW_TRADES_PER_PULL;
    currentTrades = currentTrades.concat(newBatch);

    const payload = {
      jobId,
      completedAt: new Date().toISOString(),
      count: currentTrades.length,
      trades: currentTrades,
    };

    logWithJob(jobId, `Delay finished; sending ${payload.count} trades to webhook`);
    deliverWebhookWithRetry(job, payload);
  }, delaySeconds * 1000);

  return res.status(202).json({
    jobId,
    status: "accepted",
    estimatedSeconds: delaySeconds,
    statusUrl: `http://localhost:${PORT}/getTrades/jobs/${jobId}`,
  });
});

app.get("/getTrades/jobs/:jobId", (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Job not found" });
  }

  const remainingMs = Math.max(0, job.finishAtMs - Date.now());
  return res.status(200).json({
    jobId: job.jobId,
    status: job.status,
    secondsRemaining: Math.ceil(remainingMs / 1000),
    deliveredAt: job.deliveredAt,
  });
});

app.listen(PORT, () => {
  console.log(`[mock-bse] Listening on port ${PORT} (defaultDelay=${DEFAULT_DELAY_SECONDS}s)`);
});