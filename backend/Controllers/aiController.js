// AI Controller - Handles expense predictions and insights
const Transaction = require('../Models/Transaction');
const Prediction = require('../Models/Prediction');
const Insight = require('../Models/Insight');
const axios = require('axios');

const AI_MODEL_URL = process.env.AI_SERVICE_URL || 'http://localhost:5000';

// @desc    Get expense prediction for next month
// @route   GET /api/ai/predict
// @access  Private
exports.predictExpense = async (req, res) => {
  try {
    const userId = req.user.id;

    // Get last 12 months of transactions
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

    const transactions = await Transaction.find({
      userId,
      date: { $gte: oneYearAgo },
      status: 'Success',
    }).sort({ date: -1 });

    if (transactions.length < 3) {
      return res.status(400).json({
        success: false,
        message: 'Not enough transaction history for prediction',
      });
    }

    // Call Python prediction service
    try {
      const response = await axios.post(`${AI_MODEL_URL}/predict`, {
        transactions: transactions.map((t) => ({
          amount: t.amount,
          category: t.category,
          date: t.date,
        })),
      });

      const { predicted_expense, category_predictions, trend, confidence } = response.data;

      // Get current month string
      const now = new Date();
      const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      const monthString = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}`;

      // Save prediction
      let prediction = await Prediction.findOneAndUpdate(
        { userId, month: monthString },
        {
          userId,
          month: monthString,
          predictedExpense: Math.round(predicted_expense),
          categoryPredictions: category_predictions,
          trend,
          confidence,
        },
        { upsert: true, new: true }
      );

      res.status(200).json({
        success: true,
        prediction,
      });
    } catch (pythonError) {
      // Fallback calculation if Python service is down
      const monthlyData = {};
      transactions.forEach((t) => {
        const month = new Date(t.date).toISOString().slice(0, 7);
        monthlyData[month] = (monthlyData[month] || 0) + t.amount;
      });

      const amounts = Object.values(monthlyData).sort((a, b) => a - b);
      const avgExpense = amounts.reduce((a, b) => a + b, 0) / amounts.length;

      res.status(200).json({
        success: true,
        message: 'Using fallback prediction method',
        prediction: {
          predictedExpense: Math.round(avgExpense),
          confidence: 0.7,
        },
      });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Generate AI insights
// @route   GET /api/ai/insights
// @access  Private
exports.generateInsights = async (req, res) => {
  try {
    const userId = req.user.id;

    // Delete old insights
    await Insight.deleteMany({ userId });

    // Get current month transactions
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    const currentMonthTx = await Transaction.find({
      userId,
      date: { $gte: startOfMonth, $lte: endOfMonth },
      status: 'Success',
    });

    // Get last month transactions for comparison
    const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);

    const lastMonthTx = await Transaction.find({
      userId,
      date: { $gte: lastMonthStart, $lte: lastMonthEnd },
      status: 'Success',
    });

    // Calculate spending by category
    const currentCategorySpending = {};
    const lastCategorySpending = {};

    currentMonthTx.forEach((t) => {
      currentCategorySpending[t.category] = (currentCategorySpending[t.category] || 0) + t.amount;
    });

    lastMonthTx.forEach((t) => {
      lastCategorySpending[t.category] = (lastCategorySpending[t.category] || 0) + t.amount;
    });

    const insights = [];

    // Generate insights for each category
    for (const [category, amount] of Object.entries(currentCategorySpending)) {
      const lastAmount = lastCategorySpending[category] || 0;
      const change = lastAmount > 0 ? ((amount - lastAmount) / lastAmount) * 100 : 0;

      if (change > 20) {
        insights.push({
          userId,
          title: `High ${category} Spending`,
          description: `You spent ${Math.round(change)}% more on ${category} this month.`,
          type: 'Warning',
          category,
          value: Math.round(change),
          priority: 'High',
          actionable: true,
        });
      } else if (change < -20) {
        insights.push({
          userId,
          title: `Great ${category} Savings`,
          description: `You spent ${Math.round(Math.abs(change))}% less on ${category} this month.`,
          type: 'Saving',
          category,
          value: Math.round(Math.abs(change)),
          priority: 'Medium',
          actionable: true,
        });
      }
    }

    // Find best saving opportunity
    const totalSpending = Object.values(currentCategorySpending).reduce((a, b) => a + b, 0);
    const categoryKeys = Object.keys(currentCategorySpending);
    if (categoryKeys.length > 0) {
      const maxCategory = Object.entries(currentCategorySpending).reduce((a, b) => (a[1] > b[1] ? a : b))[0];
      const maxAmount = currentCategorySpending[maxCategory];
      const savingPotential = Math.round(maxAmount * 0.1); // 10% saving potential

      if (savingPotential > 100) {
        insights.push({
          userId,
          title: 'Saving Opportunity',
          description: `You can save ₹${savingPotential} by reducing ${maxCategory} expenses by 10%.`,
          type: 'Recommendation',
          category: maxCategory,
          value: savingPotential,
          priority: 'High',
          actionable: true,
        });
      }
    }

    // Save all insights
    await Insight.insertMany(insights);

    res.status(200).json({
      success: true,
      insights,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Get budget recommendations
// @route   GET /api/ai/budget-recommendations
// @access  Private
exports.getBudgetRecommendations = async (req, res) => {
  try {
    const userId = req.user.id;

    // Get last 3 months transactions
    const threeMonthsAgo = new Date();
    threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

    const transactions = await Transaction.find({
      userId,
      date: { $gte: threeMonthsAgo },
      status: 'Success',
    });

    // Calculate average spending per category
    const categorySpending = {};
    const categoryCount = {};

    transactions.forEach((t) => {
      categorySpending[t.category] = (categorySpending[t.category] || 0) + t.amount;
      categoryCount[t.category] = (categoryCount[t.category] || 0) + 1;
    });

    const recommendations = {};
    for (const [category, amount] of Object.entries(categorySpending)) {
      const avgMonthly = amount / 3;
      const recommendedBudget = Math.round(avgMonthly * 1.1); // 10% buffer
      recommendations[category] = {
        avgMonthly: Math.round(avgMonthly),
        recommendedBudget,
        transactionCount: categoryCount[category],
      };
    }

    res.status(200).json({
      success: true,
      recommendations,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
