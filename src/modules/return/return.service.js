const mongoose = require('mongoose');
const Return = require('./return.model');
const Order = require('../order/order.model');
const ApiError = require('../../utils/ApiError');
const { escapeRegex } = require('../../utils/string');
const { checkOrderAccess } = require('../order/order.utils');
const { ROLES } = require('../../config/constants');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

class ReturnService {
  // ------------------------------- create return request ----------------------------
  async createReturn(data, user = null) {
    if (!user) {
      throw new ApiError(401, 'Authentication required');
    }
    const orderId = data.orderId;
    if (!orderId || !mongoose.isValidObjectId(orderId)) {
      throw new ApiError(400, 'Valid Order ID is required');
    }

    const order = await Order.findOne({ _id: orderId, 'meta.deletedAt': null });
    if (!order) throw new ApiError(404, 'Order not found');

    checkOrderAccess(order, user);

    const isAdmin = [ROLES.SUPER_ADMIN, ROLES.ADMIN].includes(user.role);
    const currentOrderStatus = String(order.orderStatus || '').toLowerCase();
    if (!isAdmin && !['delivered', 'completed'].includes(currentOrderStatus)) {
      throw new ApiError(400, 'Return can only be requested for delivered orders');
    }

    const existingReturn = await Return.findOne({
      orderId: order._id,
      'meta.deletedAt': null,
      status: { $nin: ['rejected', 'cancelled'] },
    })
      .select('returnNumber status')
      .lean();
    if (existingReturn) {
      throw new ApiError(
        400,
        `Return request ${existingReturn.returnNumber} is already ${existingReturn.status.replace(/_/g, ' ')} for this order`
      );
    }

    const effectiveUserId = isAdmin ? (order.userId || user._id || null) : user._id;

    // Build pickup address from request or order shipping address
    const reqAddr = data.pickupAddress && typeof data.pickupAddress === 'object' ? data.pickupAddress : {};
    const pickupAddress = {
      fullName:
        reqAddr.fullName ||
        order.shippingAddress?.fullName ||
        `${order.customer?.firstName || ''} ${order.customer?.lastName || ''}`.trim(),
      phone: reqAddr.phone || order.shippingAddress?.phone || order.customer?.phone || '',
      countryCode: reqAddr.countryCode || order.shippingAddress?.countryCode || '+91',
      addressLine: reqAddr.addressLine || order.shippingAddress?.addressLine || '',
      apartment: reqAddr.apartment ?? order.shippingAddress?.apartment ?? '',
      city: reqAddr.city || order.shippingAddress?.city || '',
      state: reqAddr.state || order.shippingAddress?.state || '',
      postalCode: reqAddr.postalCode || order.shippingAddress?.postalCode || '',
      country: reqAddr.country || order.shippingAddress?.country || 'India',
    };

    let items;
    if (Array.isArray(data.items) && data.items.length > 0 && !isAdmin) {
      const orderItems = Array.isArray(order.items) ? order.items : [];
      items = data.items
        .map((reqItem) => {
          const reqOrderItemId = reqItem.orderItemId || reqItem._id;
          const reqProdId = reqItem.productId || reqItem.refId;
          const matched = orderItems.find(
            (it) =>
              (reqOrderItemId && String(it._id) === String(reqOrderItemId)) ||
              (reqProdId && String(it.refId) === String(reqProdId))
          );
          if (!matched) return null;
          const requestedQty = Math.min(Math.max(1, parseInt(reqItem.quantity, 10) || 1), matched.quantity || 1);
          return {
            productId: matched.refId,
            title: matched.title,
            sku: matched.sku || '',
            price: matched.price || 0,
            quantity: requestedQty,
            reason: String(reqItem.reason || data.reason || 'Customer Return').trim(),
          };
        })
        .filter(Boolean);
      if (items.length === 0) {
        throw new ApiError(400, 'Requested return items do not match this order');
      }
    } else if (Array.isArray(data.items) && data.items.length > 0 && isAdmin) {
      items = data.items;
    } else {
      items = order.items.map((it) => ({
        productId: it.refId,
        title: it.title,
        sku: it.sku || '',
        price: it.price || 0,
        quantity: it.quantity || 1,
        reason: data.reason || 'Customer Return',
      }));
    }

    const computedRefundAmount = items.reduce((sum, i) => sum + (Number(i.price || 0) * (Number(i.quantity) || 1)), 0);
    const refundAmount = isAdmin && data.refundAmount !== undefined
      ? Number(data.refundAmount)
      : computedRefundAmount;

    const sanitizedImages = Array.isArray(data.images)
      ? data.images
          .slice(0, 5)
          .map((img) => {
            if (typeof img === 'string' && img.trim()) {
              return { url: img.trim(), key: '' };
            }
            if (img && typeof img === 'object' && typeof img.url === 'string' && img.url.trim()) {
              return {
                url: img.url.trim(),
                key: typeof img.key === 'string' ? img.key.trim() : '',
              };
            }
            return null;
          })
          .filter(Boolean)
      : [];

    const returnDoc = await Return.create({
      orderId: order._id,
      orderNumber: order.orderNumber,
      userId: effectiveUserId,
      customer: {
        firstName: order.customer?.firstName || '',
        lastName: order.customer?.lastName || '',
        email: order.customer?.email || '',
        phone: order.customer?.phone || '',
        countryCode: order.customer?.countryCode || '+91',
      },
      pickupAddress,
      items,
      reason: data.reason || 'Customer Return / Exchange Request',
      images: sanitizedImages,
      status: 'requested',
      refund: {
        amount: refundAmount,
        status: 'pending',
      },
      adminNotes: isAdmin ? (data.adminNotes || '') : '',
    });

    await Order.updateOne(
      { _id: order._id },
      { $set: { orderStatus: 'return_requested' } }
    );

    return returnDoc;
  }

  // ------------------------------- get all returns ----------------------------
  async getAllReturns(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status && queryParams.status !== 'all') {
      filter.status = queryParams.status;
    }

    if (queryParams.search) {
      const q = escapeRegex(queryParams.search.trim());
      filter.$or = [
        { returnNumber: { $regex: q, $options: 'i' } },
        { orderNumber: { $regex: q, $options: 'i' } },
        { 'customer.firstName': { $regex: q, $options: 'i' } },
        { 'customer.phone': { $regex: q, $options: 'i' } },
        { 'shiprocketReturnInfo.awbCode': { $regex: q, $options: 'i' } },
      ];
    }

    const [items, total] = await Promise.all([
      Return.find(filter)
        .sort({ 'meta.createdAt': -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .populate('orderId', 'orderNumber orderStatus pricing payment shippingAddress customer items orderTimeline meta')
        .populate('items.productId', 'basicInfo ornate colorImages sku image productType isOrnate')
        .lean(),
      Return.countDocuments(filter),
    ]);

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- get my returns ----------------------------
  async getMyReturns(userId, queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { userId, 'meta.deletedAt': null };

    const [items, total] = await Promise.all([
      Return.find(filter)
        .sort({ 'meta.createdAt': -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .populate('orderId', 'orderNumber orderStatus pricing payment shippingAddress customer items orderTimeline meta')
        .populate('items.productId', 'basicInfo ornate colorImages sku image productType isOrnate')
        .lean(),
      Return.countDocuments(filter),
    ]);

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- get return by id ----------------------------
  async getReturnById(returnId, user = null) {
    if (!mongoose.isValidObjectId(returnId)) {
      throw new ApiError(400, 'Invalid return ID');
    }
    const returnDoc = await Return.findOne({ _id: returnId, 'meta.deletedAt': null })
      .populate('orderId')
      .populate('items.productId', 'basicInfo media assets ornate colorImages')
      .lean();
    if (!returnDoc) throw new ApiError(404, 'Return record not found');

    if (!user) {
      throw new ApiError(401, 'Authentication required');
    }

    const isAdmin = [ROLES.SUPER_ADMIN, ROLES.ADMIN].includes(user.role);
    if (!isAdmin) {
      const ownerId = returnDoc.userId ? String(returnDoc.userId) : null;
      if (!ownerId || ownerId !== String(user._id)) {
        throw new ApiError(403, 'You do not have permission to access this return');
      }
    }

    return returnDoc;
  }

  // ------------------------------- update return status ----------------------------
  async updateReturnStatus(returnId, { status, refundStatus, adminNotes } = {}) {
    if (!mongoose.isValidObjectId(returnId)) {
      throw new ApiError(400, 'Invalid return ID');
    }
    const returnDoc = await Return.findOne({ _id: returnId, 'meta.deletedAt': null });
    if (!returnDoc) throw new ApiError(404, 'Return record not found');

    if (status) returnDoc.status = status;
    if (refundStatus) {
      returnDoc.refund = returnDoc.refund || {};
      returnDoc.refund.status = refundStatus;
      if (refundStatus === 'processed' && !returnDoc.refund.processedAt) {
        returnDoc.refund.processedAt = new Date();
      }
    }
    if (adminNotes !== undefined) returnDoc.adminNotes = adminNotes;

    await returnDoc.save();

    if (returnDoc.orderId) {
      const orderPatch = {};
      if (status === 'completed') {
        orderPatch.orderStatus = 'returned';
      } else if (status === 'rejected') {
        orderPatch.orderStatus = 'delivered';
      }
      if (refundStatus === 'processed') {
        orderPatch['payment.status'] = 'refunded';
      }
      if (Object.keys(orderPatch).length > 0) {
        await Order.findByIdAndUpdate(returnDoc.orderId, { $set: orderPatch });
      }
    }

    return returnDoc;
  }

  // ------------------------------- cancel return (customer) ----------------------------
  async cancelReturn(returnId, user = null) {
    if (!user) {
      throw new ApiError(401, 'Authentication required');
    }
    if (!mongoose.isValidObjectId(returnId)) {
      throw new ApiError(400, 'Invalid return ID');
    }
    const returnDoc = await Return.findOne({ _id: returnId, 'meta.deletedAt': null });
    if (!returnDoc) throw new ApiError(404, 'Return record not found');

    const isAdmin = [ROLES.SUPER_ADMIN, ROLES.ADMIN].includes(user.role);
    if (!isAdmin) {
      const ownerId = returnDoc.userId ? String(returnDoc.userId) : null;
      if (!ownerId || ownerId !== String(user._id)) {
        throw new ApiError(403, 'You do not have permission to cancel this return');
      }
      if (returnDoc.status !== 'requested') {
        throw new ApiError(400, 'Only pending return requests can be cancelled');
      }
    }

    returnDoc.status = 'cancelled';
    await returnDoc.save();

    if (returnDoc.orderId) {
      await Order.updateOne(
        { _id: returnDoc.orderId, orderStatus: 'return_requested' },
        { $set: { orderStatus: 'delivered' } }
      );
    }

    return returnDoc;
  }

  // ------------------------------- delete return ----------------------------
  async deleteReturn(returnId, userId = null) {
    if (!mongoose.isValidObjectId(returnId)) {
      throw new ApiError(400, 'Invalid return ID');
    }
    const returnDoc = await Return.findOneAndUpdate(
      { _id: returnId, 'meta.deletedAt': null },
      {
        $set: {
          'meta.deletedAt': new Date(),
          ...(userId ? { 'meta.deletedBy': userId } : {}),
        },
      },
      { returnDocument: 'after' }
    );
    if (!returnDoc) throw new ApiError(404, 'Return record not found');
    return { message: 'Return deleted successfully', id: returnId };
  }

  // ------------------------------- bulk delete returns ----------------------------
  async bulkDeleteReturns(ids = [], userId = null) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'ids array is required for bulk delete');
    }
    const validIds = ids.filter((id) => mongoose.isValidObjectId(id));
    if (validIds.length === 0) {
      throw new ApiError(400, 'No valid return IDs provided');
    }
    const result = await Return.updateMany(
      { _id: { $in: validIds }, 'meta.deletedAt': null },
      {
        $set: {
          'meta.deletedAt': new Date(),
          ...(userId ? { 'meta.deletedBy': userId } : {}),
        },
      }
    );
    return {
      message: `${result.modifiedCount || 0} return(s) deleted successfully`,
      deletedCount: result.modifiedCount || 0,
      ids: validIds,
    };
  }
}

module.exports = new ReturnService();
