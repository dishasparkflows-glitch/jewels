const express = require('express');
const router = express.Router();
const commonController = require('./common.controller');

// Public storefront initialization endpoints
router.get('/bootstrap', commonController.getBootstrap);
router.get('/revision', commonController.getRevision);

// Common admin utility: smallest missing positive display order for a model/table
router.get('/next-order', commonController.getNextOrder);

module.exports = router;
