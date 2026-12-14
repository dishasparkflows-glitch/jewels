const express = require('express');
const router = express.Router();
const settingController = require('./setting.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

// Public or storefront config getter
router.get('/', settingController.getSettings);
router.get('/lookup', settingController.getLookup);

// Protected admin settings
router.use(authenticate, authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN));

router.put('/', settingController.updateSettings);
router.post('/credentials/unlock', settingController.unlockCredentials);
router.put('/credentials', settingController.updateCredentials);

module.exports = router;
