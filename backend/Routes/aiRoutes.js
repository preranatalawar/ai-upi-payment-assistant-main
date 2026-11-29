// AI Routes
const express = require('express');
const router = express.Router();
const {
  predictExpense,
  generateInsights,
  getBudgetRecommendations,
} = require('../Controllers/aiController');
const {
  detectFraud,
  getFraudAlerts,
  updateFraudAlertStatus,
  getFraudAnalytics,
  evaluateModels,
  getSyntheticExamples,
} = require('../Controllers/fraudController');
const { protect } = require('../Middleware/auth');

// All AI routes require authentication
router.use(protect);

router.get('/predict', predictExpense);
router.post('/detect-fraud', detectFraud);
router.get('/fraud-alerts', getFraudAlerts);
router.put('/fraud-alerts/:id', updateFraudAlertStatus);
router.get('/fraud-analytics', getFraudAnalytics);
router.post('/research/evaluate', evaluateModels);
router.get('/research/examples', getSyntheticExamples);
router.get('/insights', generateInsights);
router.get('/budget-recommendations', getBudgetRecommendations);

module.exports = router;
