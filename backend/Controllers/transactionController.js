
const Transaction = require('../Models/Transaction');
const User = require('../Models/User');
const axios = require('axios');
const {
  FraudAnalysisError,
  analyzeCandidate,
  createReceiverHash,
  persistPrediction,
} = require('../Services/fraudService');

const AI_MODEL_URL = process.env.AI_SERVICE_URL || 'http://localhost:5000';

const categorizeMerchant = (merchant) => {
  const merchantLower = merchant.toLowerCase();

  const categories = {
    Food: ['swiggy', 'zomato', 'restaurant', 'cafe', 'pizza', 'burger', 'food', 'mcdonalds', 'kfc', 'dominos'],
    Travel: ['uber', 'ola', 'metro', 'railway', 'bus', 'travel', 'flight', 'taxi', 'auto'],
    Shopping: ['amazon', 'flipkart', 'mall', 'store', 'shop', 'retail', 'myntra', 'ajio', 'bigbasket'],
    Bills: ['bescom', 'electricity', 'water', 'telephone', 'mobile', 'internet', 'gas', 'bills'],
    Entertainment: ['movie', 'cinema', 'theater', 'gaming', 'music', 'spotify', 'netflix', 'prime'],
    Healthcare: ['hospital', 'doctor', 'clinic', 'pharmacy', 'medical', 'health'],
    Education: ['school', 'college', 'university', 'course', 'class', 'tuition', 'institute'],
  };

  for (const [category, keywords] of Object.entries(categories)) {
    for (const keyword of keywords) {
      if (merchantLower.includes(keyword)) {
        return category;
      }
    }
  }

  return 'Other';
};

// @desc    Categorize merchant using AI model with fallback to local function
// @access  Private
const categorizeMerchantWithAI = async (merchant) => {
  try {
    const response = await axios.post(`${AI_MODEL_URL}/categorize`, {
      merchant,
    });
    return response.data.category || categorizeMerchant(merchant);
  } catch (error) {
    console.warn('AI model categorization failed, using local fallback:', error.message);
    return categorizeMerchant(merchant);
  }
};

// @desc    Create a new transaction
// @route   POST /api/transactions
// @access  Private
exports.createTransaction = async (req, res) => {
  try {
    const { merchant, receiver, amount, paymentMethod, description } = req.body;
    const amountValue = Number(amount);
    const merchantName = typeof merchant === 'string' ? merchant.trim() : '';
    const receiverId = typeof receiver === 'string' && receiver.trim()
      ? receiver.trim()
      : merchantName;

    if (
      !merchantName ||
      merchantName.length > 120 ||
      !Number.isFinite(amountValue) ||
      amountValue <= 0 ||
      amountValue > 100000000 ||
      typeof receiverId !== 'string' ||
      receiverId.length > 160 ||
      (receiver !== undefined && typeof receiver !== 'string') ||
      (description && (typeof description !== 'string' || description.length > 500))
    ) {
      return res.status(400).json({
        success: false,
        message: 'Provide a merchant, a positive valid amount, and valid optional transaction details.',
      });
    }

    const category = await categorizeMerchantWithAI(merchantName);
    const date = new Date();
    const receiverHash = createReceiverHash(req.user.id, receiverId);
    const transactionData = {
      userId: req.user.id,
      merchant: merchantName,
      receiverHash,
      amount: amountValue,
      category,
      paymentMethod: paymentMethod || 'UPI',
      description: description || '',
      date,
      status: 'Success',
      isFraudulent: false,
      riskScore: 0,
    };

    let fraudPrediction;
    try {
      fraudPrediction = await analyzeCandidate(req.user.id, transactionData);
    } catch (error) {
      if (error instanceof FraudAnalysisError) {
        return res.status(503).json({
          success: false,
          message: `${error.message}. Start the Python AI service and retry.`,
        });
      }
      throw error;
    }

    const transaction = await Transaction.create({
      ...transactionData,
      riskScore: fraudPrediction.riskScore,
      riskCategory: fraudPrediction.riskCategory,
    });
    const { alert: fraudAlertRecord } = await persistPrediction(
      req.user.id,
      transaction,
      fraudPrediction
    );

    await User.findByIdAndUpdate(
      req.user.id,
      { $inc: { totalSpending: amountValue } },
      { new: true }
    );

    res.status(201).json({
      success: true,
      message: 'Transaction recorded and analyzed. Risk scores are indicators, not proof of fraud.',
      data: {
        transaction,
        fraudAlert: fraudAlertRecord,
        fraudPrediction,
      },
    });
  } catch (error) {
    console.error('Error creating transaction:', error.message);
    const status = error.name === 'ValidationError' ? 400 : 500;
    res.status(status).json({
      success: false,
      message: status === 400 ? error.message : 'Unable to record and analyze this transaction.',
    });
  }
};

// @desc    Get all transactions for a user
// @route   GET /api/transactions
// @access  Private
exports.getTransactions = async (req, res) => {
  try {
    const { page = 1, limit = 10, category, startDate, endDate } = req.query;

    let filter = { userId: req.user.id };

    if (category) {
      filter.category = category;
    }

    if (startDate || endDate) {
      filter.date = {};
      if (startDate) {
        filter.date.$gte = new Date(startDate);
      }
      if (endDate) {
        filter.date.$lte = new Date(endDate);
      }
    }

    const skip = (page - 1) * limit;

    const transactions = await Transaction.find(filter)
      .sort({ date: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    const total = await Transaction.countDocuments(filter);

    res.status(200).json({
      success: true,
      count: transactions.length,
      total,
      pages: Math.ceil(total / limit),
      transactions,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Get transaction stats
// @route   GET /api/transactions/stats
// @access  Private
exports.getStats = async (req, res) => {
  try {
    // Get current month stats
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    const monthlyTransactions = await Transaction.find({
      userId: req.user.id,
      date: { $gte: startOfMonth, $lte: endOfMonth },
    });

    // Calculate category-wise spending
    const categorySpending = {};
    let totalSpending = 0;

    monthlyTransactions.forEach((tx) => {
      categorySpending[tx.category] = (categorySpending[tx.category] || 0) + tx.amount;
      totalSpending += tx.amount;
    });

    // Get recent transactions
    const recentTransactions = await Transaction.find({
      userId: req.user.id,
    })
      .sort({ date: -1 })
      .limit(5);

    // Get all transactions for average calculation
    const allTransactions = await Transaction.find({
      userId: req.user.id,
    });

    const averageTransaction = allTransactions.length > 0
      ? allTransactions.reduce((sum, tx) => sum + tx.amount, 0) / allTransactions.length
      : 0;
    const nowUtc = new Date();
    const todayUtc = new Date(Date.UTC(
      nowUtc.getUTCFullYear(),
      nowUtc.getUTCMonth(),
      nowUtc.getUTCDate()
    ));
    const dailySpending = Array.from({ length: 7 }, (_, index) => {
      const start = new Date(todayUtc);
      start.setUTCDate(start.getUTCDate() - (6 - index));
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 1);
      return {
        label: start.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
        value: allTransactions
          .filter((tx) => new Date(tx.date) >= start && new Date(tx.date) < end)
          .reduce((sum, tx) => sum + tx.amount, 0),
      };
    });
    const weeklySpending = Array.from({ length: 4 }, (_, index) => {
      const start = new Date(todayUtc);
      start.setUTCDate(start.getUTCDate() - (3 - index) * 7);
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 7);
      return {
        label: index === 3 ? 'This week' : `Week ${index + 1}`,
        value: allTransactions
          .filter((tx) => new Date(tx.date) >= start && new Date(tx.date) < end)
          .reduce((sum, tx) => sum + tx.amount, 0),
      };
    });
    const monthlySpendingTrend = Array.from({ length: 6 }, (_, index) => {
      const start = new Date(Date.UTC(
        nowUtc.getUTCFullYear(),
        nowUtc.getUTCMonth() - (5 - index),
        1
      ));
      const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
      return {
        label: start.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }),
        value: allTransactions
          .filter((tx) => new Date(tx.date) >= start && new Date(tx.date) < end)
          .reduce((sum, tx) => sum + tx.amount, 0),
      };
    });

    res.status(200).json({
      success: true,
      stats: {
        monthlySpending: totalSpending,
        categorySpending,
        recentTransactions,
        averageTransaction: Math.round(averageTransaction),
        transactionCount: monthlyTransactions.length,
        dailySpending,
        weeklySpending,
        monthlySpendingTrend,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Update a transaction
// @route   PUT /api/transactions/:id
// @access  Private
exports.updateTransaction = async (req, res) => {
  try {
    let transaction = await Transaction.findById(req.params.id);

    if (!transaction) {
      return res.status(404).json({
        success: false,
        message: 'Transaction not found',
      });
    }

    // Check ownership
    if (transaction.userId.toString() !== req.user.id) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to update this transaction',
      });
    }

    const { merchant, amount, paymentMethod, description, receiver } = req.body;
    if (
      (merchant !== undefined && (typeof merchant !== 'string' || !merchant.trim() || merchant.trim().length > 120)) ||
      (amount !== undefined && (!Number.isFinite(Number(amount)) || Number(amount) <= 0 || Number(amount) > 100000000)) ||
      (paymentMethod !== undefined && !['UPI', 'Credit Card', 'Debit Card', 'Net Banking'].includes(paymentMethod)) ||
      (description !== undefined && (typeof description !== 'string' || description.length > 500)) ||
      (receiver !== undefined && (typeof receiver !== 'string' || !receiver.trim() || receiver.trim().length > 160))
    ) {
      return res.status(400).json({
        success: false,
        message: 'One or more transaction fields are invalid.',
      });
    }

    const oldAmount = transaction.amount;
    if (merchant !== undefined) transaction.merchant = merchant.trim();
    if (amount !== undefined) transaction.amount = Number(amount);
    if (paymentMethod !== undefined) transaction.paymentMethod = paymentMethod;
    if (description !== undefined) transaction.description = description;
    if (receiver !== undefined) {
      transaction.receiverHash = createReceiverHash(req.user.id, receiver);
    }
    transaction = await transaction.save();

    // Update user total spending
    const amountDifference = transaction.amount - oldAmount;
    await User.findByIdAndUpdate(
      req.user.id,
      { $inc: { totalSpending: amountDifference } },
      { new: true }
    );

    res.status(200).json({
      success: true,
      message: 'Transaction updated successfully',
      transaction,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Delete a transaction
// @route   DELETE /api/transactions/:id
// @access  Private
exports.deleteTransaction = async (req, res) => {
  try {
    const transaction = await Transaction.findById(req.params.id);

    if (!transaction) {
      return res.status(404).json({
        success: false,
        message: 'Transaction not found',
      });
    }

    // Check ownership
    if (transaction.userId.toString() !== req.user.id) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to delete this transaction',
      });
    }

    // Update user total spending
    await User.findByIdAndUpdate(
      req.user.id,
      { $inc: { totalSpending: -transaction.amount } },
      { new: true }
    );

    await Transaction.findByIdAndDelete(req.params.id);

    res.status(200).json({
      success: true,
      message: 'Transaction deleted successfully',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
