const Trade = require("../models/Trade");

class StreamBroadcaster {
  constructor({ cycleSeconds = 25, heartbeatSeconds = 10 } = {}) {
    this.cycleSeconds = cycleSeconds;
    this.heartbeatSeconds = heartbeatSeconds;
    this.clients = new Set();
  }

  sendEvent(res, eventName, data, id = null) {
    if (res.writableEnded) return;
    if (id !== null && id !== undefined) {
      res.write(`id: ${id}\n`);
    }
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  }

  broadcast(eventName, data, id = null) {
    for (const client of this.clients) {
      this.sendEvent(client.res, eventName, data, id);
    }
  }

  async addClient(req, res, afterBatch = null) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }

    const clientEntry = { res };
    this.clients.add(clientEntry);

    // Replay any missed batches if the client reconnected with a last seen batchSeq
    if (afterBatch !== null && Number.isFinite(afterBatch) && afterBatch >= 0) {
      try {
        const missedTrades = await Trade.find({ batchSeq: { $gt: afterBatch } })
          .sort({ batchSeq: 1, tradeTimestamp: -1 })
          .lean();

        if (missedTrades.length > 0) {
          const maxBatch = missedTrades.reduce(
            (max, item) => Math.max(max, item.batchSeq || 0),
            afterBatch
          );
          this.sendEvent(
            res,
            "trades-added",
            {
              batchSeq: maxBatch,
              count: missedTrades.length,
              trades: missedTrades,
              replayed: true,
            },
            maxBatch
          );
        }
      } catch (err) {
        console.error(`[server] Replay failed for afterBatch=${afterBatch}:`, err.message);
      }
    }

    const heartbeatTimer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(`: heartbeat\n\n`);
      }
    }, this.heartbeatSeconds * 1000);

    // Close the stream voluntarily around 25s so the browser reconnects cleanly before the 30s limit
    const cycleTimer = setTimeout(() => {
      cleanup();
      if (!res.writableEnded) {
        res.end();
      }
    }, this.cycleSeconds * 1000);

    const cleanup = () => {
      clearInterval(heartbeatTimer);
      clearTimeout(cycleTimer);
      this.clients.delete(clientEntry);
    };

    req.on("close", cleanup);
  }
}

module.exports = { StreamBroadcaster };