const mongoose = require('mongoose');

const FraudPredictionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    transactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Transaction',
      required: true,
    },
    transactionDate: {
      type: Date,
      required: true,
    },
    receiverHash: {
      type: String,
      required: true,
      select: false,
    },
    riskScore: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    riskCategory: {
      type: String,
      enum: ['Low Risk', 'Medium Risk', 'High Risk'],
      required: true,
    },
    modelScores: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    features: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    reasons: {
      type: [String],
      default: [],
    },
    sequenceDetected: {
      type: Boolean,
      default: false,
    },
    explanationMethod: {
      type: String,
      default: 'behavioral feature rules',
    },
    modelVersion: {
      type: String,
      required: true,
    },
    trainingData: {
      type: String,
      default: 'synthetic UPI-style examples',
    },
    analyzedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

FraudPredictionSchema.index({ userId: 1, analyzedAt: -1 });
FraudPredictionSchema.index({ userId: 1, transactionId: 1 }, { unique: true });

module.exports = mongoose.model('FraudPrediction', FraudPredictionSchema);
