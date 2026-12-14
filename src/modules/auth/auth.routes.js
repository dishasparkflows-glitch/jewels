const express = require('express');
const router = express.Router();
const authController = require('./auth.controller');
const { authenticate } = require('../../middleware/auth.middleware');

// Public routes
router.post('/check-availability', authController.checkAvailability);
router.post('/register', authController.register);
router.post('/login', authController.login);
router.get('/google/config', authController.getGoogleConfig);
router.post('/google', authController.googleLogin);
router.post('/forgot-password', authController.requestPasswordReset);
router.post('/reset-password', authController.resetPassword);

// Protected routes
router.get('/me', authenticate, authController.getMe);
router.post('/change-password', authenticate, authController.changePassword);

module.exports = router;
