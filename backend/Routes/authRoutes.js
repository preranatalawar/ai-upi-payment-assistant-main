// Auth Routes
const express = require('express');
const router = express.Router();
const { register, login, getMe } = require('../Controllers/authController');
const { protect } = require('../Middleware/auth');

// Public routes
router.post('/register', register);
router.post('/login', login);

// Protected routes
router.get('/me', protect, getMe);

module.exports = router;
