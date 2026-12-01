const express = require('express');
const router = express.Router();
const frontendController = require('./frontend.controller');

router.get('/', frontendController.getAll);

module.exports = router;
