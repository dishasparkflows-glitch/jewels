const mongoose = require('mongoose');
const Order = require('./order.model');
const Return = require('../return/return.model');
const Cart = require('../cart/cart.model');
const Setting = require('../setting/setting.model');
const couponService = require('../coupon/coupon.service');
const codSequenceService = require('../codSequence/codSequence.service');
const paymentService = require('../payment/payment.service');
const whatsappService = require('../whatsapp/whatsapp.service');
const productGroupService = require('../productGroup/productGroup.service');
const { sendEmail } = require('../../utils/emailService');
const { generateInvoicePDF } = require('../../utils/invoiceGenerator');
const { getInvoiceEmailHtml } = require('../../template');
const { getCompanyName, getCompanyPrefix } = require('../../utils/brand');
const {
  enqueueOrderInvoiceEmail,
  enqueueOrderInvoiceWhatsApp,
  enqueueWhatsAppNotification,
  WHATSAPP_JOB_NAMES,
} = require('../../queues/notification.queue');
const { isTestPaymentUser } = require('../../utils/testPaymentUtils');
const ApiError = require('../../utils/ApiError');
const { PORT, NODE_ENV, URL } = require('../../config/env');
const { ROLES } = require('../../config/constants');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const {
  generateOrderNumber,
  resolvePaymentProvider,
  formatOrderItems,
  mapCartItemsToOrderItems,
  calculateOrderSubtotal,
  calculateOrderPricing,
  buildShippingAddress,
  validateShippingAddress,
  buildCustomerInfo,
  generateOrderAccessToken,
  checkOrderAccess,
  buildUserOwnershipFilter,
  buildUserOrderFilters,
  buildAdminOrderFilters,
} = require('./order.utils');

class OrderService {
  // ------------------------------- generate order number ----------------------------
  generateOrderNumber() {
    return generateOrderNumber();
  }

  // ------------------------------- create order ----------------------------
  async createOrder(data, user = null) {
    const isAdmin = Boolean(user && [ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(user.role));
    const effectiveUserId = isAdmin ? (data.userId || user._id || null) : (user?._id || null);
    let items = Array.isArray(data.items) && data.items.length > 0 ? data.items : [];

    // If no items passed in request body, retrieve items from the user's saved Cart
    if (items.length === 0 && effectiveUserId) {
      const cart = await Cart.findOne({
        userId: effectiveUserId,
      })
        .populate('items.refId')
        .lean();

      if (cart && Array.isArray(cart.items) && cart.items.length > 0) {
        items = mapCartItemsToOrderItems(cart.items);
      }
    }

    if (!items.length) {
      throw new ApiError(400, 'Your bag is empty. Please add items to order.');
    }

    // Format and validate items without redundant conditions
    const formattedItems = await formatOrderItems(items);

    // Calculate subtotal
    const subtotal = calculateOrderSubtotal(formattedItems);

    // Coupon discount calculation
    let discount = 0;
    let appliedCoupon = null;
    const couponCode = data.couponCode || data.coupon?.code;

    if (couponCode) {
      try {
        const couponValidation = await couponService.validateCoupon(couponCode, subtotal, formattedItems);
        if (couponValidation?.isValid) {
          discount = Number(couponValidation.discountAmount) || 0;
          const discType = couponValidation.discount?.type || 'Percentage';
          const discVal = Number(couponValidation.discount?.value) || 0;
          appliedCoupon = {
            code: couponValidation.coupon?.code || couponCode.toUpperCase(),
            discountAmount: discount,
            discountType: discType,
            discountValue: discVal,
            couponId: couponValidation.couponId,
          };
        }
      } catch (err) {
        throw new ApiError(400, `Coupon error: ${err.message}`);
      }
    }

    // Payment method & COD checks
    const paymentMethod = data.paymentMethod === 'cod' ? 'cod' : 'online';
    let codCheck = null;

    if (paymentMethod === 'cod') {
      const tentativeTotal = Math.max(0, subtotal - discount);
      codCheck = await codSequenceService.calculateFee(tentativeTotal);
      if (!codCheck.isAvailable) {
        throw new ApiError(400, codCheck.message || 'Cash on Delivery is not available for this order total.');
      }
    }

    // Complete pricing calculations
    let pricing = calculateOrderPricing({
      subtotal,
      discount,
      paymentMethod,
      codFee: codCheck?.calculatedCharge ?? codCheck?.charge ?? 0,
    });

    // Shipping address & Customer snapshot
    const shippingAddress = buildShippingAddress(data, user);
    validateShippingAddress(shippingAddress);
    const customer = buildCustomerInfo(shippingAddress, user);

    // Override to ₹1 for test payment numbers in .env
    const isTestPayment = isTestPaymentUser({
      user,
      customer,
      shippingAddress,
      phone: data.phone || data.shippingAddress?.phone,
    });

    if (isTestPayment && pricing.total > 0) {
      pricing.discount = Math.max(0, pricing.subtotal + pricing.shipping + pricing.tax - 1);
      pricing.total = 1;
      if (paymentMethod === 'cod' && (pricing.codDueNow > 0 || (codCheck && codCheck.calculatedCharge > 0))) {
        pricing.codDueNow = 1;
        pricing.codRemaining = 0;
      }
    }

    const orderNumber = await generateOrderNumber();
    const chosenProvider = await resolvePaymentProvider(data.paymentProvider);

    // Create the order document
    const order = new Order({
      orderNumber,
      userId: effectiveUserId,
      customer,
      shippingAddress,
      items: formattedItems,
      pricing,
      coupon: appliedCoupon || { code: null, discountAmount: 0, discountType: null, discountValue: 0, couponId: null },
      payment: {
        method: paymentMethod,
        provider: paymentMethod === 'cod' && pricing.codDueNow === 0 ? 'cod' : chosenProvider,
        status: 'pending',
      },
      orderStatus: 'pending',
      orderTimeline: {
        placed: {
          at: new Date(),
          by: effectiveUserId || null,
        },
        accepted: { at: null, by: null },
        cancelled: { at: null, by: null },
        shipped: { at: null, by: null },
        delivered: { at: null, by: null },
      },
      notes: data.notes || '',
    });

    await order.save();

    // Payment initialization (temporarily commented out)
    let paymentResponse = null;

    /*
    if (paymentMethod === 'online' || (paymentMethod === 'cod' && pricing.codDueNow > 0)) {
      paymentResponse = await paymentService.initiateOrderPayment({
        order,
        provider: chosenProvider,
      });
    } else {
      // Pure COD with no advance charge required
      order.orderStatus = 'pending';
      order.payment.status = 'pending';
      await order.save();

      // Clear user's cart
      if (effectiveUserId) {
        await Cart.updateOne(
          { userId: effectiveUserId },
          { $set: { items: [] } }
        );
      }

      // Automated Dispatch: Queue PDF invoice email delivery
      this.enqueueInvoiceDispatch(order._id, ['email']).catch((err) => {
        console.warn('[AutoInvoice] Background order invoice queue failed:', err.message);
      });
    }
    */

    order.orderStatus = 'pending';
    order.payment.status = 'pending';
    await order.save();

    // Increment coupon usage count when a coupon was applied to this order
    if (appliedCoupon?.couponId) {
      await couponService.incrementUsage(appliedCoupon.couponId);
    }

    // Clear user's cart
    if (effectiveUserId) {
      await Cart.updateOne(
        { userId: effectiveUserId },
        { $set: { items: [] } }
      );
    }

    // Automated Dispatch: Queue PDF invoice email delivery
    this.enqueueInvoiceDispatch(order._id, ['email']).catch((err) => {
      console.warn('[AutoInvoice] Background order invoice queue failed:', err.message);
    });

    return {
      order,
      payment: paymentResponse,
      accessToken: generateOrderAccessToken(order),
    };
  }

  // ------------------------------- get order for invoice ----------------------------
  async getOrderForInvoice(orderId) {
    if (!mongoose.isValidObjectId(orderId)) {
      throw new ApiError(400, 'Invalid order ID');
    }
    const order = await Order.findOne({ _id: orderId, 'meta.deletedAt': null })
      .populate('userId', 'profile.firstName profile.lastName auth.email')
      .populate('items.refId', 'basicInfo media assets ornate colorImages sku title image carat')
      .lean();
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }
    return order;
  }

  // ------------------------------- get store setting ----------------------------
  async getStoreSetting() {
    try {
      return (await Setting.findOne({ 'meta.deletedAt': null }).lean()) || (await Setting.findOne().lean()) || {};
    } catch (_) {
      return {};
    }
  }

  // ------------------------------- generate order invoice ----------------------------
  async generateOrderInvoice(orderId, user = null, accessToken = null) {
    const order = await this.getOrderForInvoice(orderId);
    checkOrderAccess(order, user, accessToken);
    const setting = await this.getStoreSetting();
    const { getCompanyPrefix } = require('../../utils/brand');
    const brandPrefix = getCompanyPrefix(setting);
    const safeOrderNum = (order.orderNumber || 'ORD').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${brandPrefix}_INVOICE_${safeOrderNum}.pdf`;
    const pdfBuffer = await generateInvoicePDF(order, { setting });
    return { order, pdfBuffer, filename };
  }

  // ------------------------------- execute invoice email job ----------------------------
  async executeInvoiceEmailDispatch(orderId, requestOrigin = null) {
    const order = await this.getOrderForInvoice(orderId);
    const recipientEmail =
      order.customer?.email ||
      order.shippingAddress?.email ||
      order.userId?.auth?.email;

    if (!recipientEmail) {
      return { skipped: true, reason: 'No recipient email found for this order.' };
    }

    const setting = await this.getStoreSetting();
    const pdfBuffer = await generateInvoicePDF(order, { setting });
    const brandName = getCompanyName(setting);
    const brandPrefix = getCompanyPrefix(setting);
    const safeOrderNum = (order.orderNumber || 'ORD').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${brandPrefix}_INVOICE_${safeOrderNum}.pdf`;

    const rawBaseUrl =
      NODE_ENV === 'production'
        ? URL.BACKEND_URL || requestOrigin
        : requestOrigin || `http://localhost:${PORT || 9900}`;
    const cleanBaseUrl = String(rawBaseUrl || '').replace(/\/+$/, '');
    const accessToken = generateOrderAccessToken(order);
    const invoiceUrl = `${cleanBaseUrl}/api/orders/${order._id}/invoice?token=${encodeURIComponent(accessToken)}`;

    await sendEmail({
      to: recipientEmail,
      subject: `${brandName}: Invoice for Order #${order.orderNumber}`,
      text: `Dear Customer,\n\nPlease find attached your tax invoice for Order #${order.orderNumber}.\n\nThank you for choosing ${brandName}.\n\nWarm regards,\n${brandName} Team`,
      html: getInvoiceEmailHtml({ order, setting, invoiceUrl }),
      attachments: [
        {
          filename,
          content: pdfBuffer,
        },
      ],
    });

    return { sent: true, to: recipientEmail };
  }

  // ------------------------------- execute invoice WhatsApp job ----------------------------
  async executeInvoiceWhatsAppDispatch(orderId) {
    const order = await this.getOrderForInvoice(orderId);
    const recipientPhone =
      order.customer?.phone ||
      order.shippingAddress?.phone;

    if (!recipientPhone) {
      return { skipped: true, reason: 'No recipient phone number found for this order.' };
    }

    const recipientName = [
      order.customer?.firstName || order.shippingAddress?.firstName,
      order.customer?.lastName || order.shippingAddress?.lastName,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    const waResult = await whatsappService.sendWhatsAppInvoice(
      recipientPhone,
      null,
      order.orderNumber,
      {
        customerId: order.userId || null,
        recipientName,
      }
    );

    if (!waResult?.success) {
      throw new Error(waResult?.error || 'Failed to dispatch WhatsApp invoice notification');
    }

    return { sent: true, to: recipientPhone };
  }

  // ------------------------------- queue background invoice dispatch ----------------------------
  async enqueueInvoiceDispatch(orderId, methods = ['email'], requestOrigin = null) {
    return this.dispatchInvoice(orderId, methods, requestOrigin);
  }

  // ------------------------------- dispatch invoice (queued) ----------------------------
  async dispatchInvoice(orderId, methods = ['email', 'whatsapp'], requestOrigin = null) {
    const order = await this.getOrderForInvoice(orderId);
    const dispatched = [];
    const errors = [];

    // 1. Queue Email Dispatch
    if (methods.includes('email')) {
      const recipientEmail =
        order.customer?.email ||
        order.shippingAddress?.email ||
        order.userId?.auth?.email;

      if (recipientEmail) {
        try {
          await enqueueOrderInvoiceEmail({ orderId: order._id, requestOrigin });
          dispatched.push('email');
        } catch (err) {
          console.error('[OrderService] Invoice email enqueue failed:', err.message);
          errors.push(`Email error: ${err.message}`);
        }
      } else {
        errors.push('No recipient email found for this order.');
      }
    }

    // 2. Queue WhatsApp Dispatch
    if (methods.includes('whatsapp')) {
      const recipientPhone =
        order.customer?.phone ||
        order.shippingAddress?.phone;

      if (recipientPhone) {
        try {
          await enqueueOrderInvoiceWhatsApp({ orderId: order._id });
          dispatched.push('whatsapp');
        } catch (err) {
          console.error('[OrderService] Invoice WhatsApp enqueue failed:', err.message);
          errors.push(`WhatsApp error: ${err.message}`);
        }
      } else {
        errors.push('No recipient phone number found for this order.');
      }
    }

    return {
      orderId: order._id,
      orderNumber: order.orderNumber,
      dispatched,
      queued: true,
      errors: errors.length > 0 ? errors : null,
    };
  }


  // ------------------------------- get order by id ----------------------------
  async getOrderById(orderId, user = null, accessToken = null) {
    if (!mongoose.isValidObjectId(orderId)) {
      throw new ApiError(400, 'Invalid order ID');
    }
    const order = await Order.findOne({ _id: orderId, 'meta.deletedAt': null })
      .populate('userId', 'profile.firstName profile.lastName auth.email')
      .populate('items.refId', 'basicInfo media assets ornate colorImages sku title image carat')
      .populate('orderTimeline.placed.by', 'profile.firstName profile.lastName auth.email role')
      .populate('orderTimeline.accepted.by', 'profile.firstName profile.lastName auth.email role')
      .populate('orderTimeline.cancelled.by', 'profile.firstName profile.lastName auth.email role')
      .populate('orderTimeline.shipped.by', 'profile.firstName profile.lastName auth.email role')
      .populate('orderTimeline.delivered.by', 'profile.firstName profile.lastName auth.email role')
      .lean();
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }

    checkOrderAccess(order, user, accessToken);

    const latestReturn = await Return.findOne({ orderId: order._id, 'meta.deletedAt': null })
      .sort({ 'meta.createdAt': -1, _id: -1 })
      .select('returnNumber status reason images refund pickupAddress meta.createdAt')
      .lean();
    if (latestReturn) {
      order.returnRequest = latestReturn;
    }

    return order;
  }

  // ------------------------------- get order by number ----------------------------
  async getOrderByNumber(orderNumber, user = null, accessToken = null) {
    const order = await Order.findOne({ orderNumber, 'meta.deletedAt': null })
      .populate('items.refId', 'basicInfo media assets ornate colorImages sku title image carat')
      .populate('orderTimeline.placed.by', 'profile.firstName profile.lastName auth.email role')
      .populate('orderTimeline.accepted.by', 'profile.firstName profile.lastName auth.email role')
      .populate('orderTimeline.cancelled.by', 'profile.firstName profile.lastName auth.email role')
      .populate('orderTimeline.shipped.by', 'profile.firstName profile.lastName auth.email role')
      .populate('orderTimeline.delivered.by', 'profile.firstName profile.lastName auth.email role')
      .lean();
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }

    checkOrderAccess(order, user, accessToken);

    const latestReturn = await Return.findOne({ orderId: order._id, 'meta.deletedAt': null })
      .sort({ 'meta.createdAt': -1, _id: -1 })
      .select('returnNumber status reason images refund pickupAddress meta.createdAt')
      .lean();
    if (latestReturn) {
      order.returnRequest = latestReturn;
    }

    return order;
  }

  // ------------------------------- get my orders ----------------------------
  async getMyOrders(userId, queryParams = {}, userEmail = null) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = buildUserOrderFilters(userId, queryParams, userEmail);
    const ownershipFilter = buildUserOwnershipFilter(userId, userEmail);
    const sortSpec =
      queryParams.sortBy === 'oldest'
        ? { 'meta.createdAt': 1, 'orderTimeline.placed.at': 1, _id: 1 }
        : queryParams.sortBy === 'amount_desc'
          ? { 'pricing.total': -1, _id: -1 }
          : queryParams.sortBy === 'amount_asc'
            ? { 'pricing.total': 1, _id: 1 }
            : { 'meta.createdAt': -1, 'orderTimeline.placed.at': -1, _id: -1 };

    const [items, total, statusAgg] = await Promise.all([
      Order.find(filter)
        .sort(sortSpec)
        .skip(skip)
        .limit(limit)
        .populate('items.refId', 'basicInfo ornate colorImages image carat')
        .populate('orderTimeline.placed.by', 'profile.firstName profile.lastName auth.email role')
        .populate('orderTimeline.accepted.by', 'profile.firstName profile.lastName auth.email role')
        .populate('orderTimeline.cancelled.by', 'profile.firstName profile.lastName auth.email role')
        .lean(),
      Order.countDocuments(filter),
      Order.aggregate([
        { $match: ownershipFilter },
        {
          $group: {
            _id: { $toLower: '$orderStatus' },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const statusCounts = {
      all: 0,
      pending: 0,
      processing: 0,
      delivered: 0,
      cancelled: 0,
      return_requested: 0,
      returned: 0,
    };
    for (const row of statusAgg) {
      const cnt = Number(row.count) || 0;
      statusCounts.all += cnt;
      const st = String(row._id || '').toLowerCase();
      if (st === 'pending') statusCounts.pending += cnt;
      else if (['processing', 'accepted', 'shipped', 'out_for_delivery'].includes(st)) {
        statusCounts.processing += cnt;
      } else if (st === 'delivered') statusCounts.delivered += cnt;
      else if (st === 'cancelled') statusCounts.cancelled += cnt;
      else if (st === 'return_requested') statusCounts.return_requested += cnt;
      else if (st === 'returned') statusCounts.returned += cnt;
    }

    const orderIds = items.map((ord) => ord._id).filter(Boolean);
    if (orderIds.length > 0) {
      const returnsList = await Return.find({
        orderId: { $in: orderIds },
        'meta.deletedAt': null,
      })
        .sort({ 'meta.createdAt': -1, _id: -1 })
        .select('orderId returnNumber status reason refund meta.createdAt')
        .lean();

      const returnMap = new Map();
      for (const ret of returnsList) {
        const key = String(ret.orderId);
        const existing = returnMap.get(key);
        const isActive = !['rejected', 'cancelled'].includes(ret.status);
        if (!existing || (isActive && ['rejected', 'cancelled'].includes(existing.status))) {
          returnMap.set(key, ret);
        }
      }
      for (const ord of items) {
        const matchedReturn = returnMap.get(String(ord._id));
        if (matchedReturn) {
          ord.returnRequest = matchedReturn;
        }
      }
    }

    return { items, pagination: getPaginationMeta(total, page, limit), statusCounts };
  }

  // ------------------------------- Admin: Get Order Lookup for Invoices ----------------------------
  async getLookup(queryParams = {}) {
    if (queryParams.id) {
      if (!mongoose.isValidObjectId(queryParams.id)) {
        throw new ApiError(400, 'Invalid order ID');
      }
      const order = await Order.findOne({ _id: queryParams.id, 'meta.deletedAt': null })
        .populate('userId', 'profile.firstName profile.lastName auth.email')
        .populate(
          'items.refId',
          'basicInfo pricing specifications ornate colorImages variants productType isOrnate image images carat'
        )
        .lean();
      if (!order) {
        throw new ApiError(404, 'Order not found');
      }
      return order;
    }

    const limit = Math.min(Math.max(1, Number(queryParams.limit) || 50), 100);
    const page = Math.max(1, Number(queryParams.page) || 1);
    const skip = (page - 1) * limit;
    const filter = buildAdminOrderFilters(queryParams);
    if (!queryParams.status && !queryParams.orderStatus && queryParams.includeCancelled !== 'true') {
      filter.orderStatus = { $ne: 'cancelled' };
    }

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .sort({ 'meta.createdAt': -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .select('_id orderNumber orderStatus userId customer shippingAddress pricing items payment orderTimeline meta.createdAt')
        .populate('userId', 'profile.firstName profile.lastName auth.email')
        .populate(
          'items.refId',
          'basicInfo pricing specifications ornate colorImages variants productType isOrnate image images carat'
        )
        .lean(),
      Order.countDocuments(filter),
    ]);

    const items = orders.map((ord) => {
      const custName = (
        ord.shippingAddress?.fullName ||
        [ord.customer?.firstName, ord.customer?.lastName].filter(Boolean).join(' ').trim() ||
        [ord.shippingAddress?.firstName, ord.shippingAddress?.lastName].filter(Boolean).join(' ').trim() ||
        [ord.userId?.profile?.firstName, ord.userId?.profile?.lastName].filter(Boolean).join(' ').trim() ||
        'Customer'
      ).trim();

      return {
        ...ord,
        customerName: custName,
        customerPhone: ord.customer?.phone || ord.shippingAddress?.phone || '',
        customerEmail: ord.customer?.email || ord.shippingAddress?.email || ord.userId?.auth?.email || '',
        itemsCount: Array.isArray(ord.items) ? ord.items.length : 0,
      };
    });

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- get all orders ----------------------------
  async getAllOrders(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = buildAdminOrderFilters(queryParams);

    const [items, total, statusAgg] = await Promise.all([
      Order.find(filter)
        .sort({ 'meta.createdAt': -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .populate('userId', 'profile.firstName profile.lastName auth.email')
        .populate('items.refId', 'basicInfo ornate colorImages image carat')
        .populate('orderTimeline.placed.by', 'profile.firstName profile.lastName auth.email role')
        .populate('orderTimeline.accepted.by', 'profile.firstName profile.lastName auth.email role')
        .populate('orderTimeline.cancelled.by', 'profile.firstName profile.lastName auth.email role')
        .lean(),
      Order.countDocuments(filter),
      Order.aggregate([
        { $match: { 'meta.deletedAt': null } },
        {
          $group: {
            _id: { $toLower: '$orderStatus' },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const counts = {
      total: 0,
      all: 0,
      pending: 0,
      processing: 0,
      shipped: 0,
      delivered: 0,
      cancelled: 0,
      return_requested: 0,
      returned: 0,
    };
    (statusAgg || []).forEach((item) => {
      const st = String(item._id || '').toLowerCase();
      const count = Number(item.count) || 0;
      counts.total += count;
      if (st === 'pending') counts.pending += count;
      else if (st === 'processing' || st === 'confirmed' || st === 'accepted') counts.processing += count;
      else if (st === 'shipped' || st === 'out_for_delivery') counts.shipped += count;
      else if (st === 'delivered') counts.delivered += count;
      else if (st === 'cancelled') counts.cancelled += count;
      else if (st === 'return_requested') counts.return_requested += count;
      else if (st === 'returned') counts.returned += count;
    });
    counts.all = counts.total;

    return { items, pagination: getPaginationMeta(total, page, limit), counts };
  }
  
  // ------------------------------- update order status ----------------------------
  async updateOrderStatus(orderId, { orderStatus }, adminUser = null) {
    const order = await Order.findById(orderId);
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }

    const previousStatus = String(order.orderStatus || '').toLowerCase();
    order.orderStatus = orderStatus;
    if (!order.orderTimeline) {
      order.orderTimeline = {
        placed: { at: order.meta?.createdAt || new Date(), by: order.userId || null },
        accepted: { at: null, by: null },
        cancelled: { at: null, by: null },
        shipped: { at: null, by: null },
        delivered: { at: null, by: null },
      };
    }

    const now = new Date();
    const adminId = adminUser?._id || adminUser?.id || null;
    const normalizedStatus = String(orderStatus).toLowerCase();

    if (normalizedStatus === 'processing' || normalizedStatus === 'accepted') {
      if (!order.orderTimeline.accepted) order.orderTimeline.accepted = {};
      order.orderTimeline.accepted.at = order.orderTimeline.accepted.at || now;
      if (adminId) order.orderTimeline.accepted.by = adminId;
    } else if (normalizedStatus === 'shipped') {
      if (!order.orderTimeline.shipped) order.orderTimeline.shipped = {};
      order.orderTimeline.shipped.at = order.orderTimeline.shipped.at || now;
      if (adminId) order.orderTimeline.shipped.by = adminId;
    } else if (normalizedStatus === 'delivered') {
      if (!order.orderTimeline.delivered) order.orderTimeline.delivered = {};
      order.orderTimeline.delivered.at = order.orderTimeline.delivered.at || now;
      if (adminId) order.orderTimeline.delivered.by = adminId;
    } else if (normalizedStatus === 'cancelled') {
      if (!order.orderTimeline.cancelled) order.orderTimeline.cancelled = {};
      order.orderTimeline.cancelled.at = order.orderTimeline.cancelled.at || now;
      if (adminId) order.orderTimeline.cancelled.by = adminId;
    }

    await order.save();

    // When an order is accepted, mark any ornate items Out of Stock and promote next highest-price primary in their groups
    if (
      ['processing', 'accepted'].includes(normalizedStatus) &&
      !['processing', 'accepted', 'shipped', 'out_for_delivery', 'delivered'].includes(previousStatus)
    ) {
      const itemProductIds = (order.items || [])
        .map((it) => it?.refId?._id || it?.refId)
        .filter(Boolean);
      if (itemProductIds.length > 0) {
        await productGroupService.markOrnateProductsSoldAndRefreshGroups(itemProductIds, adminId);
      }
    }

    if (normalizedStatus !== previousStatus && (order.customer?.phone || order.shippingAddress?.phone)) {
      enqueueWhatsAppNotification(WHATSAPP_JOB_NAMES.ORDER_STATUS_UPDATE, {
        orderId: String(order._id),
      }).catch((err) => {
        console.warn('[OrderService] Status WhatsApp queue enqueue failed:', err.message);
      });
    }

    return order;
  }

  // ------------------------------- cancel order ----------------------------
  async cancelOrder(orderId, user = null, reason = null, accessToken = null) {
    if (!mongoose.isValidObjectId(orderId)) {
      throw new ApiError(400, 'Invalid order ID');
    }
    const order = await Order.findOne({ _id: orderId, 'meta.deletedAt': null });
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }

    checkOrderAccess(order, user, accessToken);

    if (['shipped', 'out_for_delivery', 'delivered'].includes(order.orderStatus)) {
      throw new ApiError(400, `Order cannot be cancelled as it is already ${order.orderStatus}`);
    }

    order.orderStatus = 'cancelled';
    if (!order.orderTimeline) {
      order.orderTimeline = {
        placed: { at: order.meta?.createdAt || new Date(), by: order.userId || null },
        accepted: { at: null, by: null },
        cancelled: { at: null, by: null },
        shipped: { at: null, by: null },
        delivered: { at: null, by: null },
      };
    }
    if (!order.orderTimeline.cancelled) order.orderTimeline.cancelled = {};
    order.orderTimeline.cancelled.at = new Date();
    order.orderTimeline.cancelled.by = user?._id || user?.id || null;

    await order.save();
    if (order.customer?.phone || order.shippingAddress?.phone) {
      enqueueWhatsAppNotification(WHATSAPP_JOB_NAMES.ORDER_STATUS_UPDATE, {
        orderId: String(order._id),
      }).catch((err) => {
        console.warn('[OrderService] Cancel WhatsApp queue enqueue failed:', err.message);
      });
    }
    return order;
  }

  // ------------------------------- delete order ----------------------------
  async deleteOrder(id, adminUser = null) {
    const item = await Order.findOneAndUpdate(
      { _id: id },
      {
        $set: {
          'meta.deletedAt': new Date(),
          'meta.deletedBy': adminUser?._id || adminUser?.id || null,
        },
      },
      { returnDocument: 'after' }
    );

    if (!item) {
      throw new ApiError(404, 'Order not found');
    }

    return { message: 'Order deleted successfully', id };
  }

  // ------------------------------- bulk delete orders ----------------------------
  async bulkDeleteOrders(ids, adminUser = null) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please provide an array of order IDs to delete');
    }

    const result = await Order.updateMany(
      { _id: { $in: ids } },
      {
        $set: {
          'meta.deletedAt': new Date(),
          'meta.deletedBy': adminUser?._id || adminUser?.id || null,
        },
      }
    );

    return {
      message: `${result.modifiedCount} order(s) deleted successfully`,
      deletedCount: result.modifiedCount,
      ids,
    };
  }
}

module.exports = new OrderService();
