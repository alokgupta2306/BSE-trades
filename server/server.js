require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { connectDB } = require("./config/db");
const Trade = require("./models/Trade");
const Pull = require("./models/Pull");
const { StreamBroadcaster } = require("./services/broadcaster");
const { startPull, processWebhookDelivery } = require("./services/ingestService");

const app = express();

const PORT = Number(process.env.PORT) || 5000;
const MONGODB_URI = process.env.MONGODB_URI;
const BSE_BASE_URL = process.env.BSE_BASE_URL || "http://localhost:4000";
const PUBLIC_WEBHOOK_URL =
  process.env.PUBLIC_WEBHOOK_URL || `http://localhost:${PORT}/webhooks/bse/trades`;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "";
const SSE_CYCLE_SECONDS = Number(process.env.SSE_CYCLE_SECONDS) || 25;
const HEARTBEAT_SECONDS = Number(process.env.HEARTBEAT_SECONDS) || 10;
const AUTO_PULL_ON_START = String(process.env.AUTO_PULL_ON_START).toLowerCase() === "true";
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:5173";

app.use(
  cors({
    origin: CLIENT_URL,
    credentials: true,
  })
);
app.use(express.json({ limit: "25mb" }));

const broadcaster = new StreamBroadcaster({
  cycleSeconds: SSE_CYCLE_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
});

app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok", service: "backend" });
});

app.post("/api/pulls", async (req, res) => {
  try {
    const delaySeconds =
      req.body && req.body.delaySeconds !== undefined ? req.body.delaySeconds : null;

    const result = await startPull({
      bseBaseUrl: BSE_BASE_URL,
      publicWebhookUrl: PUBLIC_WEBHOOK_URL,
      broadcaster,
      delaySeconds,
    });

    return res.status(202).json(result);
  } catch (err) {
    console.error("[server] Error starting pull:", err.message);
    return res.status(502).json({ error: err.message });
  }
});

app.get("/api/pulls/current", async (req, res) => {
  try {
    const currentPull = await Pull.findOne().sort({ requestedAt: -1 }).lean();
    const totalTrades = await Trade.countDocuments();
    return res.status(200).json({
      pull: currentPull || null,
      totalTrades,
    });
  } catch (err) {
    console.error("[server] Error fetching current pull:", err.message);
    return res.status(500).json({ error: "Failed to fetch pull status" });
  }
});

app.get("/api/trades", async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 25));
    const search = String(req.query.search || "").trim();
    const afterBatch =
      req.query.afterBatch !== undefined ? Number(req.query.afterBatch) : null;

    const filter = {};
    if (afterBatch !== null && Number.isFinite(afterBatch)) {
      filter.batchSeq = { $gt: afterBatch };
    }
    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ symbol: regex }, { client: regex }, { tradeId: regex }];
    }

    const [trades, total, latestTrade] = await Promise.all([
      Trade.find(filter)
        .sort({ tradeTimestamp: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Trade.countDocuments(filter),
      Trade.findOne().sort({ batchSeq: -1 }).select("batchSeq").lean(),
    ]);

    return res.status(200).json({
      trades,
      total,
      page,
      limit,
      latestBatchSeq: latestTrade?.batchSeq || 0,
    });
  } catch (err) {
    console.error("[server] Error fetching trades:", err.message);
    return res.status(500).json({ error: "Failed to fetch trades" });
  }
});

app.get("/api/stream", async (req, res) => {
  const rawAfterBatch = req.query.afterBatch;
  const parsedAfterBatch =
    rawAfterBatch !== undefined && rawAfterBatch !== "" ? Number(rawAfterBatch) : null;

  await broadcaster.addClient(req, res, parsedAfterBatch);
});

app.post("/webhooks/bse/trades", async (req, res) => {
  const providedSecret = req.header("x-webhook-secret") || "";
  if (!WEBHOOK_SECRET || providedSecret !== WEBHOOK_SECRET) {
    console.warn("[server] Rejected webhook request due to invalid or missing secret");
    return res.status(401).json({ error: "Unauthorized webhook request" });
  }

  try {
    const summary = await processWebhookDelivery({
      payload: req.body,
      broadcaster,
    });

    return res.status(200).json({
      status: "ok",
      ...summary,
    });
  } catch (err) {
    const failedJobId = req.body?.jobId;
    if (failedJobId) {
      await Pull.findOneAndUpdate(
        { jobId: failedJobId },
        { status: "failed", error: err.message, completedAt: new Date() }
      );
      broadcaster.broadcast("pull-failed", { jobId: failedJobId, error: err.message }, failedJobId);
    }

    console.error("[server] Webhook processing error:", err.message);
    return res.status(400).json({ error: err.message });
  }
});

async function bootstrap() {
  try {
    await connectDB(MONGODB_URI);

    app.listen(PORT, () => {
      console.log(`[server] Listening on port ${PORT}`);
    });

    if (AUTO_PULL_ON_START) {
      setTimeout(async () => {
        try {
          await startPull({
            bseBaseUrl: BSE_BASE_URL,
            publicWebhookUrl: PUBLIC_WEBHOOK_URL,
            broadcaster,
          });
        } catch (err) {
          console.error("[server] Auto-pull on start failed:", err.message);
        }
      }, 1500);
    }
  } catch (err) {
    console.error("[server] Startup failed:", err.message);
    process.exit(1);
  }
}

bootstrap();