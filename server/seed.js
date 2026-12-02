require("dotenv").config();
const { connectDB } = require("./config/db");
const Trade = require("./models/Trade");

const SYMBOLS = ["RELIANCE", "TCS", "INFY", "HDFCBANK", "ICICIBANK", "SBIN", "WIPRO", "LT"];
const CLIENTS = ["CL001", "CL002", "CL003", "CL004", "CL005", "CL006", "CL007", "CL008"];

function createSeededRandom(seed) {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return function next() {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

function buildSeedTrades(count = 2000, seed = 20261201) {
  const rand = createSeededRandom(seed + 1);
  const baseTime = Date.UTC(2026, 11, 1, 9, 15, 0);
  const docs = [];

  for (let i = 0; i < count; i++) {
    const seq = i + 1;
    const symbol = SYMBOLS[Math.floor(rand() * SYMBOLS.length)];
    const client = CLIENTS[Math.floor(rand() * CLIENTS.length)];
    const quantity = Math.floor(rand() * 500) + 1;
    const price = Number((Math.floor(rand() * 350000 + 10000) / 100).toFixed(2));
    const tradeTimestamp = new Date(baseTime + seq * 1000);

    docs.push({
      tradeId: `TRD-${String(seq).padStart(7, "0")}`,
      client,
      symbol,
      quantity,
      price,
      tradeTimestamp,
      pullId: "SEED-INITIAL",
      batchSeq: 0,
      receivedAt: new Date(),
    });
  }

  return docs;
}

async function runSeed() {
  try {
    await connectDB(process.env.MONGODB_URI);
    const docs = buildSeedTrades(2000);

    await Trade.bulkWrite(
      docs.map((doc) => ({
        updateOne: {
          filter: { tradeId: doc.tradeId },
          update: { $setOnInsert: doc },
          upsert: true,
        },
      })),
      { ordered: false }
    );

    const total = await Trade.countDocuments();
    console.log(`[server] Seed complete. Total trades in DB: ${total}`);
    process.exit(0);
  } catch (err) {
    console.error("[server] Seed failed:", err.message);
    process.exit(1);
  }
}

runSeed();