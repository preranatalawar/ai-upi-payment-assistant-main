const mongoose = require('mongoose');
const Transaction = require('../Models/Transaction');
const FraudPrediction = require('../Models/FraudPrediction');
const FraudAlert = require('../Models/FraudAlert');
const ReceiverRisk = require('../Models/ReceiverRisk');
const ModelEvaluation = require('../Models/ModelEvaluation');
const {
  FraudAnalysisError,
  analyzeHistory,
  getFromAI,
  postToAI,
} = require('../Services/fraudService');

const objectId = (id) => new mongoose.Types.ObjectId(id);

const handleError = (error, res) => {
  if (error instanceof FraudAnalysisError) {
    return res.status(503).json({
      success: false,
      message: error.message,
    });
  }
  console.error('Fraud analytics request failed:', error.message);
  return res.status(500).json({
    success: false,
    message: 'Unable to complete the fraud analytics request.',
  });
};

exports.detectFraud = async (req, res) => {
  try {
    const transactions = await Transaction.find({
      userId: req.user.id,
      status: 'Success',
    })
      .select('+receiverHash')
      .sort({ date: -1 })
      .limit(5000)
      .lean();
    transactions.reverse();

    if (!transactions.length) {
      return res.status(200).json({
        success: true,
        message: 'Add successful transactions before running behavior analysis.',
        alertCount: 0,
        alerts: [],
        analyzedCount: 0,
      });
    }

    const analysis = await analyzeHistory(req.user.id, transactions);
    const alerts = await FraudAlert.find({ userId: req.user.id })
      .sort({ detectedAt: -1 })
      .limit(100)
      .populate('transactionId', 'merchant date');

    return res.status(200).json({
      success: true,
      message: 'Analysis completed. Scores are risk indicators, not proof of fraud.',
      analyzedCount: analysis.predictions?.length || 0,
      sequenceCount: analysis.sequenceCount || 0,
      alertCount: alerts.filter((alert) => alert.status === 'Active').length,
      alerts,
    });
  } catch (error) {
    return handleError(error, res);
  }
};

exports.getFraudAlerts = async (req, res) => {
  try {
    const alerts = await FraudAlert.find({ userId: req.user.id })
      .sort({ detectedAt: -1 })
      .limit(200)
      .populate('transactionId', 'merchant date');
    res.status(200).json({
      success: true,
      alertCount: alerts.filter((alert) => alert.status === 'Active').length,
      alerts,
    });
  } catch (error) {
    return handleError(error, res);
  }
};

exports.updateFraudAlertStatus = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid alert ID.' });
    }
    const { status } = req.body;
    const validStatuses = ['Reviewed', 'Genuine', 'Suspicious', 'Resolved', 'False Alarm'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be Reviewed, Genuine, or Suspicious.',
      });
    }

    const alert = await FraudAlert.findOne({
      _id: req.params.id,
      userId: req.user.id,
    }).populate('transactionId', 'merchant date');
    if (!alert) {
      return res.status(404).json({ success: false, message: 'Fraud alert not found.' });
    }
    alert.status = status;
    alert.resolvedAt = ['Genuine', 'Suspicious', 'Resolved', 'False Alarm'].includes(status)
      ? new Date()
      : null;
    await alert.save();
    return res.status(200).json({ success: true, alert });
  } catch (error) {
    return handleError(error, res);
  }
};

exports.getFraudAnalytics = async (req, res) => {
  try {
    const userId = objectId(req.user.id);
    const since = new Date();
    since.setDate(since.getDate() - 30);

    const [
      transactionCount,
      distributionRows,
      averageRiskRows,
      sequenceCount,
      alerts,
      recentPredictions,
      receiverRisks,
      trend,
      velocityTrend,
      latestEvaluation,
    ] = await Promise.all([
      FraudPrediction.countDocuments({ userId }),
      FraudPrediction.aggregate([
        { $match: { userId } },
        { $group: { _id: '$riskCategory', count: { $sum: 1 } } },
      ]),
      FraudPrediction.aggregate([
        { $match: { userId } },
        { $group: { _id: null, averageRiskScore: { $avg: '$riskScore' } } },
      ]),
      FraudPrediction.countDocuments({ userId, sequenceDetected: true }),
      FraudAlert.find({ userId: req.user.id })
        .sort({ detectedAt: -1 })
        .limit(10)
        .populate('transactionId', 'merchant date'),
      FraudPrediction.find({ userId: req.user.id })
        .sort({ transactionDate: -1 })
        .limit(10)
        .populate('transactionId', 'merchant amount date')
        .lean(),
      ReceiverRisk.find({ userId: req.user.id })
        .sort({ suspiciousTransactionCount: -1, peakRiskScore: -1 })
        .limit(10)
        .select('-receiverHash'),
      FraudPrediction.aggregate([
        { $match: { userId, transactionDate: { $gte: since } } },
        {
          $group: {
            _id: {
              $dateToString: { format: '%Y-%m-%d', date: '$transactionDate', timezone: 'UTC' },
            },
            analyzed: { $sum: 1 },
            highRisk: { $sum: { $cond: [{ $eq: ['$riskCategory', 'High Risk'] }, 1, 0] } },
            mediumRisk: { $sum: { $cond: [{ $eq: ['$riskCategory', 'Medium Risk'] }, 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      FraudPrediction.aggregate([
        { $match: { userId, transactionDate: { $gte: since } } },
        {
          $group: {
            _id: {
              $dateToString: { format: '%Y-%m-%d', date: '$transactionDate', timezone: 'UTC' },
            },
            averageTransactionsPerHour: { $avg: '$features.transactions_1h' },
            peakTransactionsPerHour: { $max: '$features.transactions_1h' },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      ModelEvaluation.findOne({ userId: req.user.id }).sort({ evaluatedAt: -1 }).lean(),
    ]);

    const riskDistribution = {
      'Low Risk': 0,
      'Medium Risk': 0,
      'High Risk': 0,
    };
    distributionRows.forEach((row) => {
      if (Object.prototype.hasOwnProperty.call(riskDistribution, row._id)) {
        riskDistribution[row._id] = row.count;
      }
    });
    const openAlertCount = await FraudAlert.countDocuments({
      userId: req.user.id,
      status: 'Active',
    });

    return res.status(200).json({
      success: true,
      analytics: {
        transactionCount,
        suspiciousCount: riskDistribution['Medium Risk'] + riskDistribution['High Risk'],
        highRiskCount: riskDistribution['High Risk'],
        mediumRiskCount: riskDistribution['Medium Risk'],
        lowRiskCount: riskDistribution['Low Risk'],
        sequenceCount,
        averageRiskScore: averageRiskRows[0]?.averageRiskScore
          ? Math.round(averageRiskRows[0].averageRiskScore * 100) / 100
          : 0,
        openAlertCount,
        riskDistribution,
        trend: trend.map((row) => ({
          date: row._id,
          analyzed: row.analyzed,
          highRisk: row.highRisk,
          mediumRisk: row.mediumRisk,
        })),
        velocityTrend: velocityTrend.map((row) => ({
          date: row._id,
          averageTransactionsPerHour: Math.round(row.averageTransactionsPerHour * 100) / 100,
          peakTransactionsPerHour: row.peakTransactionsPerHour,
        })),
        receiverRisks,
        recentAlerts: alerts,
        recentPredictions,
        latestEvaluation,
      },
    });
  } catch (error) {
    return handleError(error, res);
  }
};

exports.evaluateModels = async (req, res) => {
  try {
    const evaluation = await postToAI('/fraud/evaluate', { seed: 2026 });
    const result = await ModelEvaluation.create({
      userId: req.user.id,
      dataset: evaluation.dataset,
      models: evaluation.models,
      note: evaluation.note,
    });
    return res.status(200).json({ success: true, evaluation: result });
  } catch (error) {
    return handleError(error, res);
  }
};

exports.getSyntheticExamples = async (req, res) => {
  try {
    const examples = await getFromAI('/fraud/synthetic-examples');
    return res.status(200).json({ success: true, ...examples });
  } catch (error) {
    return handleError(error, res);
  }
};
