const express = require('express');
const router = express.Router();
const returnController = require('./return.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

router.use(authenticate);

router.post('/', returnController.createReturn);
router.get('/my', returnController.getMyReturns);

// Admin-only return management
router.get('/', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), returnController.getAllReturns);
router.post('/bulk-delete', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), returnController.bulkDeleteReturns);
router.get('/:id', returnController.getReturnById);
router.patch('/:id/cancel', returnController.cancelReturn);
router.patch('/:id/status', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), returnController.updateReturnStatus);
router.delete('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), returnController.deleteReturn);

module.exports = router;
