const mongoose = require("mongoose");

const tradeSchema = new mongoose.Schema(
  {
    tradeId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    client: {
      type: String,
      required: true,
      index: true,
    },
    symbol: {
      type: String,
      required: true,
      index: true,
    },
    quantity: {
      type: Number,
      required: true,
    },
    price: {
      type: Number,
      required: true,
    },
    tradeTimestamp: {
      type: Date,
      required: true,
    },
    pullId: {
      type: String,
      default: null,
    },
    batchSeq: {
      type: Number,
      default: 0,
      index: true,
    },
    receivedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { versionKey: false }
);

tradeSchema.index({ tradeTimestamp: -1 });
tradeSchema.index({ batchSeq: 1, tradeTimestamp: -1 });

module.exports = mongoose.model("Trade", tradeSchema);