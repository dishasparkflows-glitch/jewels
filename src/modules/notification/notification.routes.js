const express = require('express');
const router = express.Router();
const notificationController = require('./notification.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

router.use(authenticate);

router.get('/', notificationController.getAll);
router.get('/queue-status', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), notificationController.getQueueStatus);
router.get('/unread-count', notificationController.getUnreadCount);
router.patch('/read-all', notificationController.markAllAsRead);
router.post('/read-all', notificationController.markAllAsRead);
router.patch('/:id/read', notificationController.markAsRead);
router.post('/bulk-delete', notificationController.bulkDelete);
router.delete('/:id', notificationController.remove);

module.exports = router;
