const axios = require('axios');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Transaction = require('../Models/Transaction');
const FraudPrediction = require('../Models/FraudPrediction');
const FraudAlert = require('../Models/FraudAlert');
const ReceiverRisk = require('../Models/ReceiverRisk');

const AI_MODEL_URL = process.env.AI_SERVICE_URL || 'http://localhost:5000';
const RISK_THRESHOLD = 35;
const MAX_ANALYSIS_TRANSACTIONS = 5000;

class FraudAnalysisError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FraudAnalysisError';
  }
}

const createReceiverHash = (userId, receiver) =>
  crypto
    .createHash('sha256')
    .update(`${userId}:${String(receiver).trim().toLowerCase()}`)
    .digest('hex');

const receiverAlias = (receiverHash) => `Receiver •••${receiverHash.slice(-4).toUpperCase()}`;

const postToAI = async (path, body) => {
  try {
    const response = await axios.post(`${AI_MODEL_URL}${path}`, body, {
      timeout: 30000,
    });
    return response.data;
  } catch (error) {
    const detail = error.response?.data?.error || error.message;
    throw new FraudAnalysisError(
      `Fraud analysis service unavailable: ${detail}`
    );
  }
};

const getFromAI = async (path) => {
  try {
    const response = await axios.get(`${AI_MODEL_URL}${path}`, { timeout: 10000 });
    return response.data;
  } catch (error) {
    const detail = error.response?.data?.error || error.message;
    throw new FraudAnalysisError(`Fraud research service unavailable: ${detail}`);
  }
};

const persistPrediction = async (userId, transaction, prediction) => {
  const riskScore = Math.max(0, Math.min(100, Number(prediction.riskScore) || 0));
  const riskCategory = prediction.riskCategory;
  const reasons = Array.isArray(prediction.reasons) ? prediction.reasons : [];
  const transactionDate = transaction.date || new Date();
  const receiverHash = transaction.receiverHash;

  const storedPrediction = await FraudPrediction.findOneAndUpdate(
    { userId, transactionId: transaction._id },
    {
      $set: {
        userId,
        transactionId: transaction._id,
        receiverHash,
        riskScore,
        riskCategory,
        modelScores: prediction.modelScores,
        features: prediction.features,
        reasons,
        sequenceDetected: Boolean(prediction.sequenceDetected),
        explanationMethod: prediction.explanationMethod,
        modelVersion: prediction.modelVersion,
        trainingData: prediction.trainingData,
        transactionDate,
        analyzedAt: new Date(),
      },
    },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  );

  await Transaction.updateOne(
    { _id: transaction._id, userId },
    { $set: { riskScore, riskCategory, receiverHash } }
  );

  let alert = await FraudAlert.findOne({ userId, transactionId: transaction._id });
  if (riskScore >= RISK_THRESHOLD) {
    const alertFields = {
      amount: transaction.amount,
      riskScore,
      riskCategory,
      alertMessage: `${riskCategory} behavior indicator for ${receiverAlias(receiverHash)}`,
      reason: reasons.join(' '),
      reasons,
      severity: riskCategory === 'High Risk' ? 'High' : 'Medium',
      detectedAt: new Date(),
    };
    if (alert) {
      Object.assign(alert, alertFields);
      await alert.save();
    } else {
      alert = await FraudAlert.create({
        userId,
        transactionId: transaction._id,
        ...alertFields,
        status: 'Active',
      });
    }
  }

  const [receiverStats] = await FraudPrediction.aggregate([
    { $match: { userId: new mongoose.Types.ObjectId(userId), receiverHash } },
    {
      $group: {
        _id: '$receiverHash',
        transactionCount: { $sum: 1 },
        suspiciousTransactionCount: {
          $sum: { $cond: [{ $gte: ['$riskScore', RISK_THRESHOLD] }, 1, 0] },
        },
        averageRiskScore: { $avg: '$riskScore' },
        peakRiskScore: { $max: '$riskScore' },
        lastTransactionAt: { $max: '$transactionDate' },
      },
    },
  ]);
  if (receiverStats) {
    await ReceiverRisk.findOneAndUpdate(
      { userId, receiverHash },
      {
        $set: {
          receiverAlias: receiverAlias(receiverHash),
          transactionCount: receiverStats.transactionCount,
          suspiciousTransactionCount: receiverStats.suspiciousTransactionCount,
          averageRiskScore: Math.round(receiverStats.averageRiskScore * 100) / 100,
          peakRiskScore: receiverStats.peakRiskScore,
          lastTransactionAt: receiverStats.lastTransactionAt,
        },
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
  }

  return { prediction: storedPrediction, alert };
};

const analyzeCandidate = async (userId, candidate) => {
  const history = await Transaction.find({
    userId,
    status: 'Success',
    date: { $lte: candidate.date },
  })
    .select('+receiverHash')
    .sort({ date: -1 })
    .limit(MAX_ANALYSIS_TRANSACTIONS - 1)
    .lean();
  history.reverse();
  const candidateInput = {
    id: 'candidate',
    amount: candidate.amount,
    receiverHash: candidate.receiverHash,
    date: candidate.date,
  };
  const response = await postToAI('/fraud/analyze', {
    transactions: [
      ...history.map((item) => ({
        id: String(item._id),
        amount: item.amount,
        receiverHash: item.receiverHash || createReceiverHash(userId, item.merchant),
        date: item.date,
      })),
      candidateInput,
    ],
  });
  const prediction = response.predictions?.find(
    (item) => item.transactionId === 'candidate'
  );
  if (!prediction) {
    throw new FraudAnalysisError('Fraud analysis did not return a transaction score.');
  }
  return prediction;
};

const analyzeHistory = async (userId, transactions) => {
  if (transactions.length > MAX_ANALYSIS_TRANSACTIONS) {
    transactions = transactions.slice(-MAX_ANALYSIS_TRANSACTIONS);
  }
  transactions.forEach((transaction) => {
    if (!transaction.receiverHash) {
      transaction.receiverHash = createReceiverHash(userId, transaction.merchant);
    }
  });
  const response = await postToAI('/fraud/analyze', {
    transactions: transactions.map((item) => ({
      id: String(item._id),
      amount: item.amount,
      receiverHash: item.receiverHash,
      date: item.date,
    })),
  });
  const byId = new Map(
    transactions.map((transaction) => [String(transaction._id), transaction])
  );
  const predictions = (response.predictions || []).filter((prediction) =>
    byId.has(prediction.transactionId)
  );
  const now = new Date();
  const predictionOps = predictions.map((prediction) => {
    const transaction = byId.get(prediction.transactionId);
    const riskScore = Math.max(0, Math.min(100, Number(prediction.riskScore) || 0));
    const fields = {
      userId,
      transactionId: transaction._id,
      receiverHash: transaction.receiverHash,
      transactionDate: transaction.date,
      riskScore,
      riskCategory: prediction.riskCategory,
      modelScores: prediction.modelScores,
      features: prediction.features,
      reasons: prediction.reasons || [],
      sequenceDetected: Boolean(prediction.sequenceDetected),
      explanationMethod: prediction.explanationMethod,
      modelVersion: prediction.modelVersion,
      trainingData: prediction.trainingData,
      analyzedAt: now,
    };
    return {
      updateOne: {
        filter: { userId, transactionId: transaction._id },
        update: { $set: fields },
        upsert: true,
      },
    };
  });
  if (predictionOps.length) {
    await FraudPrediction.bulkWrite(predictionOps, { ordered: false });
    await Transaction.bulkWrite(
      predictions.map((prediction) => {
        const transaction = byId.get(prediction.transactionId);
        const riskScore = Math.max(0, Math.min(100, Number(prediction.riskScore) || 0));
        return {
          updateOne: {
            filter: { _id: transaction._id, userId },
            update: {
              $set: {
                riskScore,
                riskCategory: prediction.riskCategory,
                receiverHash: transaction.receiverHash,
              },
            },
          },
        };
      }),
      { ordered: false }
    );

    const receiverStats = new Map();
    predictions.forEach((prediction) => {
      const transaction = byId.get(prediction.transactionId);
      const receiverHash = transaction.receiverHash;
      const stats = receiverStats.get(receiverHash) || {
        receiverHash,
        transactionCount: 0,
        suspiciousTransactionCount: 0,
        totalRiskScore: 0,
        peakRiskScore: 0,
        lastTransactionAt: transaction.date,
      };
      const riskScore = Math.max(0, Math.min(100, Number(prediction.riskScore) || 0));
      stats.transactionCount += 1;
      stats.suspiciousTransactionCount += riskScore >= RISK_THRESHOLD ? 1 : 0;
      stats.totalRiskScore += riskScore;
      stats.peakRiskScore = Math.max(stats.peakRiskScore, riskScore);
      if (new Date(transaction.date) > new Date(stats.lastTransactionAt)) {
        stats.lastTransactionAt = transaction.date;
      }
      receiverStats.set(receiverHash, stats);
    });
    await ReceiverRisk.bulkWrite(
      Array.from(receiverStats.values()).map((stats) => ({
        updateOne: {
          filter: { userId, receiverHash: stats.receiverHash },
          update: {
            $set: {
              receiverAlias: receiverAlias(stats.receiverHash),
              transactionCount: stats.transactionCount,
              suspiciousTransactionCount: stats.suspiciousTransactionCount,
              averageRiskScore: stats.totalRiskScore / stats.transactionCount,
              peakRiskScore: stats.peakRiskScore,
              lastTransactionAt: stats.lastTransactionAt,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    );
    const alertOps = [];
    for (const prediction of predictions) {
      const transaction = byId.get(prediction.transactionId);
      const riskScore = Math.max(0, Math.min(100, Number(prediction.riskScore) || 0));
      if (riskScore < RISK_THRESHOLD) continue;
      const reasons = prediction.reasons || [];
      alertOps.push({
        updateOne: {
          filter: { userId, transactionId: transaction._id },
          update: {
            $set: {
              userId,
              transactionId: transaction._id,
              amount: transaction.amount,
              riskScore,
              riskCategory: prediction.riskCategory,
              alertMessage: `${prediction.riskCategory} behavior indicator for ${receiverAlias(transaction.receiverHash)}`,
              reason: reasons.join(' '),
              reasons,
              severity: prediction.riskCategory === 'High Risk' ? 'High' : 'Medium',
              detectedAt: now,
            },
            $setOnInsert: { status: 'Active' },
          },
          upsert: true,
        },
      });
    }
    if (alertOps.length) {
      await FraudAlert.bulkWrite(alertOps, { ordered: false });
    }
  }
  return response;
};

module.exports = {
  FraudAnalysisError,
  RISK_THRESHOLD,
  analyzeCandidate,
  analyzeHistory,
  createReceiverHash,
  getFromAI,
  persistPrediction,
  postToAI,
};
