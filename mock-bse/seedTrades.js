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

function generateTrades(count, startIndex = 1, seed = 20261201) {
  const rand = createSeededRandom(seed + startIndex);
  const trades = [];
  const baseTime = Date.UTC(2026, 11, 1, 9, 15, 0);

  for (let i = 0; i < count; i++) {
    const seq = startIndex + i;
    const symbol = SYMBOLS[Math.floor(rand() * SYMBOLS.length)];
    const client = CLIENTS[Math.floor(rand() * CLIENTS.length)];
    const quantity = Math.floor(rand() * 500) + 1;
    const price = Number((Math.floor(rand() * 350000 + 10000) / 100).toFixed(2));
    const tradeTimestamp = new Date(baseTime + seq * 1000).toISOString();

    trades.push({
      tradeId: `TRD-${String(seq).padStart(7, "0")}`,
      client,
      symbol,
      quantity,
      price,
      tradeTimestamp,
    });
  }

  return trades;
}

module.exports = { generateTrades };