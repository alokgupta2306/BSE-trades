const mongoose = require("mongoose");

const pullSchema = new mongoose.Schema(
  {
    jobId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["requested", "running", "completed", "failed"],
      default: "requested",
    },
    requestedAt: {
      type: Date,
      default: Date.now,
    },
    expectedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    tradesReceived: {
      type: Number,
      default: 0,
    },
    newTradesInserted: {
      type: Number,
      default: 0,
    },
    batchSeq: {
      type: Number,
      default: null,
    },
    error: {
      type: String,
      default: null,
    },
  },
  { versionKey: false }
);

pullSchema.index({ requestedAt: -1 });

module.exports = mongoose.model("Pull", pullSchema);
