const mongoose = require('mongoose');

const ReceiverRiskSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    receiverHash: {
      type: String,
      required: true,
      select: false,
    },
    receiverAlias: {
      type: String,
      required: true,
    },
    transactionCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    suspiciousTransactionCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    averageRiskScore: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    peakRiskScore: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    lastTransactionAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

ReceiverRiskSchema.index({ userId: 1, receiverHash: 1 }, { unique: true });

module.exports = mongoose.model('ReceiverRisk', ReceiverRiskSchema);
