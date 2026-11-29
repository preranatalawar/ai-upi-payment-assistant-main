const mongoose = require('mongoose');

const ModelEvaluationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    dataset: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    models: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    note: {
      type: String,
      required: true,
    },
    evaluatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

ModelEvaluationSchema.index({ userId: 1, evaluatedAt: -1 });

module.exports = mongoose.model('ModelEvaluation', ModelEvaluationSchema);
