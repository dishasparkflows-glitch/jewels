const express = require('express');
const router = express.Router();
const orderController = require('./order.controller');
const { authenticate, authorize, optionalAuth } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

// Public / Guest / Customer checkout
router.post('/', optionalAuth, orderController.createOrder);

// User orders list (protected)
router.get('/my-orders', authenticate, orderController.getMyOrders);

// Admin order lookup (for invoice creation & pickers)
router.get(
  '/lookup',
  authenticate,
  authorize(ROLES.ADMIN, ROLES.SUPER_ADMIN),
  orderController.getLookup
);

// Order lookup by order number (e.g. tracking page / order confirmation, supports numbers with slashes like RJ/ORD-0002)
router.get('/lookup/:orderNumber(*)', optionalAuth, orderController.getOrderByNumber);

// Send Invoice (Admin / Super Admin)
router.post(
  '/send-invoice',
  authenticate,
  authorize(ROLES.ADMIN, ROLES.SUPER_ADMIN),
  orderController.sendInvoice
);

// Download PDF Invoice (Supports customer or admin)
router.get('/:id/invoice', optionalAuth, orderController.downloadInvoice);

// Get single order by ID
router.get('/:id', optionalAuth, orderController.getOrderById);

// Cancel order
router.post('/:id/cancel', optionalAuth, orderController.cancelOrder);

// Admin endpoints
router.get(
  '/',
  authenticate,
  authorize(ROLES.ADMIN, ROLES.SUPER_ADMIN),
  orderController.getAllOrders
);

router.patch(
  '/:id/status',
  authenticate,
  authorize(ROLES.ADMIN, ROLES.SUPER_ADMIN),
  orderController.updateOrderStatus
);

// Bulk delete orders (Admin / Super Admin)
router.post(
  '/bulk-delete',
  authenticate,
  authorize(ROLES.ADMIN, ROLES.SUPER_ADMIN),
  orderController.bulkDeleteOrders
);

// Delete single order (Admin / Super Admin)
router.delete(
  '/:id',
  authenticate,
  authorize(ROLES.ADMIN, ROLES.SUPER_ADMIN),
  orderController.deleteOrder
);

module.exports = router;

