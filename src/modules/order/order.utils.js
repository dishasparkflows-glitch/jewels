const crypto = require('crypto');
const mongoose = require('mongoose');
const Setting = require('../setting/setting.model');
const ApiError = require('../../utils/ApiError');
const { JWT, ROLES } = require('../../config/constants');
const {
  getPricingPopulateOptions,
  resolveAuthoritativeProductPrice,
  roundCurrency,
} = require('../product/product.utils');

// ------------------------------- generate order number ----------------------------
async function generateOrderNumber() {
  return mongoose.model('Order').generateOrderNumber();
}

// ------------------------------- resolve payment provider ----------------------------
async function resolvePaymentProvider(requestedProvider) {
  let configured = 'razorpay';
  try {
    const setting = await Setting.findOne({ 'meta.deletedAt': null })
      .select('thirdPartyConfig.paymentProvider')
      .lean();
    if (setting?.thirdPartyConfig?.paymentProvider) {
      configured = setting.thirdPartyConfig.paymentProvider.toLowerCase();
    }
  } catch {
    configured = 'razorpay';
  }
  return (requestedProvider || configured).toLowerCase();
}

// ------------------------------- format order items ----------------------------
async function formatOrderItems(items = []) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const Product = mongoose.model('Product');

  // Resolve and validate every product reference ID before loading DB prices
  const resolvedRefs = items.map((item) => {
    const rawRefId =
      item?.refId?._id ||
      item?.refId ||
      item?.productId?._id ||
      item?.productId ||
      item?.id ||
      item?._id;
    if (!rawRefId || !mongoose.isValidObjectId(rawRefId)) {
      throw new ApiError(400, 'Invalid product reference in order items');
    }
    return String(rawRefId);
  });

  const uniqueIds = [...new Set(resolvedRefs)];
  const prods = await Product.find({
    _id: { $in: uniqueIds },
    'meta.deletedAt': null,
  })
    .populate(getPricingPopulateOptions())
    .lean();

  const productMap = new Map(prods.map((p) => [String(p._id), p]));

  return items.map((item, idx) => {
    const rawRefId = resolvedRefs[idx];
    const dbProduct = productMap.get(rawRefId);
    if (!dbProduct) {
      throw new ApiError(400, 'One or more ordered products were not found or are no longer available');
    }

    const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
    const selectedSize =
      item.selectedSize ||
      (typeof item.selectedAttributes?.size === 'string'
        ? item.selectedAttributes.size
        : item.selectedAttributes?.sizeRange) ||
      item.selectedAttributes?.size ||
      '';

    const { unitPrice, sku: authoritativeSku } = resolveAuthoritativeProductPrice(dbProduct, {
      selectedAttributes: item.selectedAttributes,
      selectedSize,
    });

    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      throw new ApiError(
        400,
        `Pricing is unavailable for product "${dbProduct.basicInfo?.title || rawRefId}"`
      );
    }

    const resolvedTitle = dbProduct.basicInfo?.title || item.title || '';
    const resolvedSku = authoritativeSku || dbProduct.basicInfo?.sku || item.sku || '';

    return {
      itemType: 'product',
      refId: dbProduct._id || rawRefId,
      title: resolvedTitle,
      sku: resolvedSku,
      price: unitPrice,
      quantity: qty,
      totalItemPrice: roundCurrency(unitPrice * qty),
      selectedMetal: item.selectedMetal || '',
      selectedSize:
        typeof item.selectedSize === 'string'
          ? item.selectedSize
          : typeof selectedSize === 'string'
            ? selectedSize
            : '',
      selectedAttributes: item.selectedAttributes || null,
    };
  });
}

// ------------------------------- map cart items to order items ----------------------------
function mapCartItemsToOrderItems(cartItems = []) {
  return cartItems.map((cartItem) => {
    const qty = Math.max(1, Number(cartItem.quantity) || 1);
    const price = Number(cartItem.price) || 0;
    const doc = cartItem.refId && typeof cartItem.refId === 'object' ? cartItem.refId : null;
    const refId = doc?._id || cartItem.refId;
    const title = doc?.basicInfo?.title || doc?.title || cartItem.title || '';
    const sku = cartItem.sku || doc?.basicInfo?.sku || '';

    return {
      itemType: 'product',
      refId,
      title,
      sku,
      price,
      quantity: qty,
      totalItemPrice: Number(cartItem.totalItemPrice) || price * qty,
      selectedMetal: cartItem.selectedMetal || '',
      selectedSize: cartItem.selectedSize || '',
      selectedAttributes: cartItem.selectedAttributes || null
    };
  });
}

// ------------------------------- calculate order subtotal ----------------------------
function calculateOrderSubtotal(items = []) {
  return roundCurrency(
    items.reduce((acc, curr) => acc + (Number(curr.totalItemPrice) || 0), 0)
  );
}

// ------------------------------- calculate order shipping ----------------------------
function calculateOrderShipping(subtotal) {
  return subtotal > 5000 || subtotal === 0 ? 0 : 250;
}

// ------------------------------- calculate order tax ----------------------------
function calculateOrderTax(subtotal) {
  return Math.round(subtotal * 0.03);
}

// ------------------------------- calculate order pricing ----------------------------
function calculateOrderPricing({
  subtotal,
  discount = 0,
  paymentMethod = 'online',
  codFee = 0
}) {
  const shipping = calculateOrderShipping(subtotal);
  const tax = calculateOrderTax(subtotal);
  const total = Math.max(0, subtotal + shipping + tax - discount);

  let codDueNow = 0;
  let codRemaining = 0;

  if (paymentMethod === 'cod') {
    codDueNow = Math.min(total, Number(codFee || 0));
    codRemaining = Math.max(0, total - codDueNow);
  }

  return {
    subtotal,
    shipping,
    tax,
    discount,
    total,
    codDueNow,
    codRemaining,
    paidAmount: 0
  };
}

// ------------------------------- build shipping address ----------------------------
function buildShippingAddress(data, user = null) {
  if (data.shippingAddress) {
    const raw = data.shippingAddress.address || data.shippingAddress;
    return {
      firstName:
        data.shippingAddress.firstName || user?.profile?.firstName || '',
      lastName: data.shippingAddress.lastName || user?.profile?.lastName || '',
      fullName: [
        data.shippingAddress.firstName || user?.profile?.firstName,
        data.shippingAddress.lastName || user?.profile?.lastName
      ]
        .filter(Boolean)
        .join(' '),
      email: data.shippingAddress.email || user?.auth?.email || '',
      phone:
        raw.phone || data.shippingAddress.phone || user?.profile?.phone || '',
      countryCode: data.shippingAddress.countryCode || '+91',
      addressLine: raw.addressLine || raw.street || '',
      apartment: data.shippingAddress.apartment || raw.street || '',
      city: raw.city || '',
      state: raw.state || '',
      postalCode: raw.pincode || raw.postalCode || '',
      country: raw.country || 'India'
    };
  }
  return {
    firstName: data.firstName || user?.profile?.firstName || '',
    lastName: data.lastName || user?.profile?.lastName || '',
    fullName: [
      data.firstName || user?.profile?.firstName,
      data.lastName || user?.profile?.lastName
    ]
      .filter(Boolean)
      .join(' '),
    email: data.email || user?.auth?.email || '',
    phone: data.phone || user?.profile?.phone || '',
    countryCode: data.countryCode || '+91',
    addressLine: data.addressLine || data.street || '',
    apartment: data.apartment || '',
    city: data.city || '',
    state: data.state || '',
    postalCode: data.postalCode || data.pincode || '',
    country: data.country || 'India'
  };
}

// ------------------------------- validate shipping address ----------------------------
function validateShippingAddress(shippingAddress) {
  if (
    !shippingAddress.addressLine ||
    !shippingAddress.city ||
    !shippingAddress.state ||
    !shippingAddress.postalCode
  ) {
    throw new ApiError(
      400,
      'Complete shipping address is required (addressLine, city, state, postalCode).'
    );
  }
  if (!shippingAddress.phone) {
    throw new ApiError(400, 'Phone number is required for shipping.');
  }
}

// ------------------------------- build customer info ----------------------------
function buildCustomerInfo(shippingAddress, user = null) {
  return {
    firstName: shippingAddress.firstName || user?.profile?.firstName || '',
    lastName: shippingAddress.lastName || user?.profile?.lastName || '',
    email: shippingAddress.email || user?.auth?.email || '',
    phone: shippingAddress.phone || user?.profile?.phone || '',
    countryCode:
      shippingAddress.countryCode || user?.profile?.countryCode || '+91'
  };
}

// ------------------------------- order guest access token ----------------------------
function generateOrderAccessToken(order) {
  if (!order?._id) return null;
  const secret = JWT?.SECRET;
  if (!secret) return null;
  const payload = `${String(order._id)}:${String(order.orderNumber || '')}`;
  return crypto.createHmac('sha256', `${secret}:order-access`).update(payload).digest('hex');
}

function verifyOrderAccessToken(order, token) {
  if (!order?._id || !token || typeof token !== 'string') return false;
  const expected = generateOrderAccessToken(order);
  if (!expected) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(token.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

// ------------------------------- check order access ----------------------------
function checkOrderAccess(order, user = null, accessToken = null) {
  // Admin / super admin has access
  if (user && (user.role === ROLES.ADMIN || user.role === ROLES.SUPER_ADMIN)) {
    return;
  }

  // Signed guest order token allows access for the customer who placed the order
  if (verifyOrderAccessToken(order, accessToken)) {
    return;
  }

  const rawOwner = order.userId;
  const ownerId = rawOwner?._id
    ? rawOwner._id.toString()
    : rawOwner
      ? rawOwner.toString()
      : null;

  // Unauthenticated callers without a valid signed order token cannot access ANY order
  if (!user) {
    throw new ApiError(401, 'Authentication or valid order access token is required to access this order');
  }

  const currentUserId = user._id ? user._id.toString() : null;
  if (ownerId && currentUserId && ownerId === currentUserId) {
    return;
  }

  const userEmail = String(user.auth?.email || user.email || '').trim().toLowerCase();
  const custEmail = String(order.customer?.email || '').trim().toLowerCase();
  const shipEmail = String(order.shippingAddress?.email || '').trim().toLowerCase();
  if (!ownerId && userEmail && (userEmail === custEmail || userEmail === shipEmail)) {
    return;
  }

  throw new ApiError(403, 'You do not have permission to access this order');
}

// ------------------------------- build user order filters ----------------------------
function buildUserOwnershipFilter(userId, userEmail = null) {
  const filter = {
    'meta.deletedAt': null
  };

  if (userId && userEmail) {
    const escapedEmail = String(userEmail).replace(
      /[.*+?^${}()|[\]\\]/g,
      '\\$&'
    );
    const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');
    filter.$or = [
      { userId },
      { 'customer.email': emailRegex },
      { 'shippingAddress.email': emailRegex }
    ];
  } else if (userId) {
    filter.userId = userId;
  } else if (userEmail) {
    const escapedEmail = String(userEmail).replace(
      /[.*+?^${}()|[\]\\]/g,
      '\\$&'
    );
    const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');
    filter.$or = [
      { 'customer.email': emailRegex },
      { 'shippingAddress.email': emailRegex }
    ];
  }

  return filter;
}

function buildUserOrderFilters(userId, queryParams = {}, userEmail = null) {
  const filter = buildUserOwnershipFilter(userId, userEmail);

  const requestedStatus = queryParams.orderStatus || queryParams.status;
  if (requestedStatus && requestedStatus !== 'all') {
    const statusVal = String(requestedStatus).toLowerCase();
    if (statusVal === 'pending') {
      filter.orderStatus = 'pending';
    } else if (statusVal === 'processing') {
      filter.orderStatus = {
        $in: ['processing', 'accepted', 'shipped', 'out_for_delivery']
      };
    } else if (statusVal.includes(',')) {
      filter.orderStatus = { $in: statusVal.split(',').map((s) => s.trim()) };
    } else {
      filter.orderStatus = statusVal;
    }
  }
  if (queryParams.paymentStatus && queryParams.paymentStatus !== 'all') {
    filter['payment.status'] = queryParams.paymentStatus;
  }
  if (queryParams.paymentMethod && queryParams.paymentMethod !== 'all') {
    filter['payment.method'] = queryParams.paymentMethod;
  }

  const searchRaw = String(queryParams.search || '').trim();
  if (searchRaw) {
    const escaped = searchRaw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const reg = new RegExp(escaped, 'i');
    filter.$and = [
      {
        $or: [
          { orderNumber: reg },
          { 'items.title': reg },
          { 'items.sku': reg }
        ]
      }
    ];
  }

  return filter;
}

// ------------------------------- build admin order filters ----------------------------
function buildAdminOrderFilters(queryParams = {}) {
  const filter = { 'meta.deletedAt': null };

  const status = queryParams.orderStatus || queryParams.status;
  if (status && status !== 'all') {
    const statusVal = String(status).toLowerCase();
    if (statusVal === 'pending') {
      filter.orderStatus = 'pending';
    } else if (statusVal === 'processing') {
      filter.orderStatus = {
        $in: ['processing', 'accepted']
      };
    } else if (statusVal === 'shipped') {
      filter.orderStatus = {
        $in: ['shipped', 'out_for_delivery']
      };
    } else if (statusVal.includes(',')) {
      filter.orderStatus = { $in: statusVal.split(',').map((s) => s.trim()) };
    } else {
      filter.orderStatus = statusVal;
    }
  }
  if (queryParams.paymentStatus) {
    filter['payment.status'] = queryParams.paymentStatus;
  }
  if (queryParams.paymentProvider) {
    filter['payment.provider'] = queryParams.paymentProvider;
  }
  if (queryParams.paymentMethod) {
    filter['payment.method'] = queryParams.paymentMethod;
  }
  if (queryParams.search) {
    const escaped = String(queryParams.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const reg = new RegExp(escaped, 'i');
    filter.$or = [
      { orderNumber: reg },
      { 'customer.firstName': reg },
      { 'customer.lastName': reg },
      { 'customer.email': reg },
      { 'customer.phone': reg },
      { 'shippingAddress.fullName': reg },
      { 'shippingAddress.firstName': reg },
      { 'shippingAddress.lastName': reg },
      { 'shippingAddress.phone': reg },
      { 'shippingAddress.email': reg },
      { 'shippingAddress.city': reg }
    ];
  }

  return filter;
}

module.exports = {
  generateOrderNumber,
  resolvePaymentProvider,
  formatOrderItems,
  mapCartItemsToOrderItems,
  calculateOrderSubtotal,
  calculateOrderShipping,
  calculateOrderTax,
  calculateOrderPricing,
  buildShippingAddress,
  validateShippingAddress,
  buildCustomerInfo,
  generateOrderAccessToken,
  verifyOrderAccessToken,
  checkOrderAccess,
  buildUserOwnershipFilter,
  buildUserOrderFilters,
  buildAdminOrderFilters
};
