const Pull = require("../models/Pull");
const Trade = require("../models/Trade");

function logJob(jobId, message) {
  console.log(`[server] [jobId=${jobId}] ${message}`);
}

async function getNextBatchSeq() {
  const latestTrade = await Trade.findOne().sort({ batchSeq: -1 }).select("batchSeq").lean();
  const latestPull = await Pull.findOne({ batchSeq: { $ne: null } })
    .sort({ batchSeq: -1 })
    .select("batchSeq")
    .lean();

  const maxTradeBatch = latestTrade?.batchSeq || 0;
  const maxPullBatch = latestPull?.batchSeq || 0;
  return Math.max(maxTradeBatch, maxPullBatch) + 1;
}

async function startPull({ bseBaseUrl, publicWebhookUrl, broadcaster, delaySeconds = null }) {
  // Only one pull runs at a time; return the active pull if already running
  const activePull = await Pull.findOne({ status: { $in: ["requested", "running"] } })
    .sort({ requestedAt: -1 })
    .lean();

  if (activePull) {
    logJob(activePull.jobId, "Active pull already in progress; returning existing pull record");
    return { pull: activePull, alreadyRunning: true };
  }

  const query = new URLSearchParams();
  if (publicWebhookUrl) {
    query.set("callbackUrl", publicWebhookUrl);
  }
  if (delaySeconds !== null && delaySeconds !== undefined) {
    query.set("delaySeconds", String(delaySeconds));
  }

  const url = `${bseBaseUrl}/getTrades${query.toString() ? `?${query.toString()}` : ""}`;
  const response = await fetch(url, { method: "GET" });

  if (!response.ok) {
    throw new Error(`Mock BSE /getTrades returned status ${response.status}`);
  }

  const receipt = await response.json();
  const requestedAt = new Date();
  const estimatedSeconds = Number(receipt.estimatedSeconds) || 0;
  const expectedAt = new Date(requestedAt.getTime() + estimatedSeconds * 1000);

  const pullDoc = await Pull.create({
    jobId: receipt.jobId,
    status: "running",
    requestedAt,
    expectedAt,
    tradesReceived: 0,
    newTradesInserted: 0,
    batchSeq: null,
    error: null,
  });

  logJob(
    receipt.jobId,
    `Pull accepted (status=running, estimatedSeconds=${estimatedSeconds})`
  );

  if (broadcaster) {
    broadcaster.broadcast("pull-started", { pull: pullDoc.toObject() }, receipt.jobId);
  }

  return { pull: pullDoc.toObject(), alreadyRunning: false };
}

async function processWebhookDelivery({ payload, broadcaster }) {
  const { jobId, completedAt, trades = [] } = payload || {};

  if (!jobId || !Array.isArray(trades)) {
    throw new Error("Invalid webhook payload: missing jobId or trades array");
  }

  logJob(jobId, `Webhook received with ${trades.length} trade rows`);

  let pullDoc = await Pull.findOne({ jobId });
  if (!pullDoc) {
    pullDoc = await Pull.create({
      jobId,
      status: "running",
      requestedAt: new Date(),
    });
  }

  const batchSeq = pullDoc.batchSeq || (await getNextBatchSeq());
  const receivedAt = new Date();
  let newTradesInserted = 0;
  const insertedTrades = [];

  for (const raw of trades) {
    if (!raw || !raw.tradeId) continue;

    const docToInsert = {
      tradeId: String(raw.tradeId),
      client: String(raw.client || "UNKNOWN"),
      symbol: String(raw.symbol || "UNKNOWN"),
      quantity: Number(raw.quantity) || 0,
      price: Number(raw.price) || 0,
      tradeTimestamp: raw.tradeTimestamp ? new Date(raw.tradeTimestamp) : receivedAt,
      pullId: jobId,
      batchSeq,
      receivedAt,
    };

    try {
      const created = await Trade.findOneAndUpdate(
        { tradeId: docToInsert.tradeId },
        { $setOnInsert: docToInsert },
        { upsert: true, new: true, rawResult: true }
      );

      // lastErrorObject.updatedExisting === false means a brand-new document was inserted
      if (created?.lastErrorObject && created.lastErrorObject.updatedExisting === false) {
        newTradesInserted += 1;
        insertedTrades.push(created.value);
      }
    } catch (err) {
      // Duplicate key (E11000) under concurrency is safe to skip
      if (err.code !== 11000) {
        throw err;
      }
    }
  }

  pullDoc.status = "completed";
  pullDoc.completedAt = completedAt ? new Date(completedAt) : new Date();
  pullDoc.tradesReceived = trades.length;
  pullDoc.newTradesInserted = newTradesInserted;
  pullDoc.batchSeq = batchSeq;
  pullDoc.error = null;
  await pullDoc.save();

  logJob(
    jobId,
    `Completed pull: received=${trades.length}, newInserted=${newTradesInserted}, batchSeq=${batchSeq}`
  );

  if (broadcaster) {
    broadcaster.broadcast(
      "trades-added",
      {
        jobId,
        batchSeq,
        count: newTradesInserted,
        tradesReceived: trades.length,
        trades: insertedTrades,
        pull: pullDoc.toObject(),
      },
      batchSeq
    );
  }

  return {
    jobId,
    batchSeq,
    tradesReceived: trades.length,
    newTradesInserted,
    pull: pullDoc.toObject(),
  };
}

module.exports = { startPull, processWebhookDelivery };