const mongoose = require('mongoose');
const Coupon = require('./coupon.model');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { assertNotReferenced } = require('../../utils/referenceCheck');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

function normalizeCouponScopeFields(data) {
  if (!data || typeof data !== 'object') return;
  if (Object.prototype.hasOwnProperty.call(data, 'categoryId')) {
    data.categoryId =
      data.categoryId && mongoose.isValidObjectId(data.categoryId)
        ? new mongoose.Types.ObjectId(String(data.categoryId))
        : null;
  }
  if (Object.prototype.hasOwnProperty.call(data, 'menuItemIds')) {
    const rawList = Array.isArray(data.menuItemIds) ? data.menuItemIds : [];
    const seen = new Set();
    const normalized = [];
    for (const entry of rawList) {
      const rawId = typeof entry === 'object' && entry !== null ? entry._id : entry;
      if (!rawId || !mongoose.isValidObjectId(rawId)) continue;
      const idStr = String(rawId);
      if (seen.has(idStr)) continue;
      seen.add(idStr);
      normalized.push(new mongoose.Types.ObjectId(idStr));
    }
    data.menuItemIds = normalized;
  }
}

function extractCartItemProductId(item) {
  if (!item || typeof item !== 'object') return '';
  const raw =
    item.refId?._id ||
    item.refId ||
    item.productId?._id ||
    item.productId ||
    item._id ||
    item.id ||
    '';
  return mongoose.isValidObjectId(raw) ? String(raw) : '';
}

class CouponService {
  // ------------------------------- create coupon ----------------------------
  async create(data) {
    normalizeCouponScopeFields(data);
    if (data.coupon?.code) {
      data.coupon.code = data.coupon.code.trim().toUpperCase();
      const existing = await Coupon.findOne({
        'coupon.code': data.coupon.code,
      });
      if (existing) {
        throw new ApiError(409, `Coupon with code "${data.coupon.code}" already exists`);
      }
    }
    return await Coupon.create(data);
  }

  // ------------------------------- get one coupon ----------------------------
  async getOne(id) {
    const coupon = await Coupon.findOne({ _id: id });
    if (!coupon) {
      throw new ApiError(404, 'Coupon not found');
    }
    return coupon;
  }

  // ------------------------------- get all coupons ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status) {
      filter.status = queryParams.status;
    }
    if (queryParams.validityStatus === 'expired') {
      filter.status = 'expired';
    } else if (queryParams.validityStatus === 'active') {
      filter.status = 'active';
    }
    if (queryParams.discounttype) {
      filter['discount.type'] = queryParams.discounttype;
    }
    if (queryParams.search) {
      const reg = new RegExp(escapeRegex(queryParams.search.trim()), 'i');
      const searchCondition = { $or: [
        { 'coupon.code': reg },
        { 'coupon.description': reg },
      ] };
      if (filter.$and) filter.$and.push(searchCondition);
      else filter.$and = [searchCondition];
    }

    const [items, total] = await Promise.all([
      Coupon.find(filter)
        .sort({ 'meta.createdAt': -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Coupon.countDocuments(filter),
    ]);

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- get coupon lookup ----------------------------
  async getLookup(queryParams = {}) {
    const filter = { 'meta.deletedAt': null };
    filter.status = queryParams.status || 'active';

    const now = new Date();
    filter.$and = filter.$and || [];
    filter.$and.push({
      $or: [
        { 'validity.endDate': null },
        { 'validity.endDate': { $exists: false } },
        { 'validity.endDate': { $gte: now } },
      ],
    });
    filter.$and.push({
      $or: [
        { 'validity.startDate': null },
        { 'validity.startDate': { $exists: false } },
        { 'validity.startDate': { $lte: now } },
      ],
    });
    if (queryParams.search) {
      const searchCond = { 'coupon.code': new RegExp(escapeRegex(queryParams.search.trim()), 'i') };
      if (filter.$and) {
        filter.$and.push(searchCond);
      } else {
        filter['coupon.code'] = searchCond['coupon.code'];
      }
    }

    const items = await Coupon.find(filter)
      .select('_id categoryId menuItemIds coupon.code coupon.description discount.type discount.value discount.minimumOrderAmount')
      .sort({ 'discount.value': -1, 'coupon.code': 1 })
      .lean();

    return items.map((item) => ({
      _id: item._id,
      categoryId: item.categoryId || null,
      menuItemIds: Array.isArray(item.menuItemIds) ? item.menuItemIds : [],
      coupon: {
        code: item.coupon?.code || '',
        description: item.coupon?.description || '',
      },
      discount: {
        type: item.discount?.type || 'Percentage',
        value: Number(item.discount?.value ?? 0),
        minimumOrderAmount: Number(item.discount?.minimumOrderAmount ?? 0),
      },
    }));
  }

  // ------------------------------- validate coupon ----------------------------
  async validateCoupon(code, cartAmount = 0, items = null) {
    if (!code) {
      throw new ApiError(400, 'Coupon code is required');
    }

    const coupon = await Coupon.findOne({
      'coupon.code': code.trim().toUpperCase(),
    });

    if (!coupon) {
      throw new ApiError(404, 'Invalid coupon code');
    }

    if (coupon.status !== 'active') {
      throw new ApiError(400, 'This coupon is currently inactive');
    }

    const now = new Date();
    if (coupon.validity?.startDate && now < new Date(coupon.validity.startDate)) {
      throw new ApiError(400, 'This coupon has not started yet');
    }

    if (coupon.validity?.endDate && now > new Date(coupon.validity.endDate)) {
      throw new ApiError(400, 'This coupon has expired');
    }

    const usageLimit = coupon.usage?.usageLimit;
    const usedCount = coupon.usage?.usedCount || 0;
    if (usageLimit && usedCount >= usageLimit) {
      throw new ApiError(400, 'This coupon has reached its maximum usage limit');
    }

    const totalAmount = Number(cartAmount) || 0;
    const targetCategoryId = coupon.categoryId ? String(coupon.categoryId) : '';
    const targetMenuItemIds = Array.isArray(coupon.menuItemIds)
      ? coupon.menuItemIds.map((id) => String(id)).filter(Boolean)
      : [];
    const hasScopeRestriction = Boolean(targetCategoryId || targetMenuItemIds.length > 0);

    let eligibleAmount = totalAmount;
    if (hasScopeRestriction) {
      const cartItems = Array.isArray(items) ? items : [];
      if (cartItems.length === 0) {
        throw new ApiError(400, 'This coupon is restricted to specific categories or menu items');
      }

      const itemProductIds = [...new Set(cartItems.map(extractCartItemProductId).filter(Boolean))];
      const Product = mongoose.model('Product');
      const products = itemProductIds.length
        ? await Product.find({ _id: { $in: itemProductIds } })
            .select('_id categoryIds menuItemIds')
            .lean()
        : [];
      const productMap = new Map(products.map((p) => [String(p._id), p]));
      const menuSet = new Set(targetMenuItemIds);

      const matchedItems = cartItems.filter((item) => {
        const pid = extractCartItemProductId(item);
        const prod = productMap.get(pid);
        if (!prod) return false;
        const prodCategoryIds = Array.isArray(prod.categoryIds)
          ? prod.categoryIds.map((id) => String(id))
          : [];
        const prodMenuItemIds = Array.isArray(prod.menuItemIds)
          ? prod.menuItemIds.map((id) => String(id))
          : [];
        const categoryMatches = !targetCategoryId || prodCategoryIds.includes(targetCategoryId);
        const menuItemMatches =
          menuSet.size === 0 || prodMenuItemIds.some((id) => menuSet.has(id));
        return categoryMatches && menuItemMatches;
      });

      if (matchedItems.length === 0) {
        throw new ApiError(400, 'This coupon does not apply to the items in your bag');
      }

      const computedEligible = matchedItems.reduce((sum, item) => {
        const qty = Math.max(1, Number(item.quantity) || 1);
        const lineTotal =
          item.totalItemPrice !== undefined && item.totalItemPrice !== null
            ? Number(item.totalItemPrice) || 0
            : (Number(item.price) || 0) * qty;
        return sum + lineTotal;
      }, 0);
      eligibleAmount = totalAmount > 0 ? Math.min(totalAmount, computedEligible) : computedEligible;
    }

    const baseAmount = hasScopeRestriction ? eligibleAmount : totalAmount;
    const minOrder = coupon.discount?.minimumOrderAmount || 0;
    if (baseAmount < minOrder) {
      throw new ApiError(
        400,
        hasScopeRestriction
          ? `Minimum order amount of ₹${minOrder} on eligible items required for this coupon`
          : `Minimum order amount of ₹${minOrder} required for this coupon`
      );
    }

    let discountAmount = 0;
    const discountType = coupon.discount?.type || 'Percentage';
    const discountValue = coupon.discount?.value || 0;
    if (discountType === 'Percentage') {
      discountAmount = (baseAmount * discountValue) / 100;
    } else {
      discountAmount = Math.min(discountValue, baseAmount);
    }

    discountAmount = Math.round(discountAmount * 100) / 100;
    const finalAmount = Math.max(0, totalAmount - discountAmount);

    return {
      isValid: true,
      couponId: coupon._id,
      coupon: coupon.coupon,
      discount: coupon.discount,
      eligibleAmount: baseAmount,
      discountAmount,
      finalAmount,
    };
  }

  // ------------------------------- increment coupon usage ----------------------------
  async incrementUsage(couponId) {
    if (!couponId) return null;
    return Coupon.findOneAndUpdate(
      {
        _id: couponId,
        $or: [
          { 'usage.usageLimit': null },
          { 'usage.usageLimit': { $exists: false } },
          { 'usage.usageLimit': { $lte: 0 } },
          { $expr: { $lt: [{ $ifNull: ['$usage.usedCount', 0] }, '$usage.usageLimit'] } },
        ],
      },
      { $inc: { 'usage.usedCount': 1 } },
      { returnDocument: 'after' }
    );
  }

  // ------------------------------- update coupon ----------------------------
  async update(id, data) {
    normalizeCouponScopeFields(data);
    if (data.coupon?.code) {
      data.coupon.code = data.coupon.code.trim().toUpperCase();
      const existing = await Coupon.findOne({
        'coupon.code': data.coupon.code,
        _id: { $ne: id },
      });
      if (existing) {
        throw new ApiError(409, `Coupon with code "${data.coupon.code}" already exists`);
      }
    }

    const coupon = await Coupon.findOneAndUpdate(
      { _id: id },
      { $set: data },
      { returnDocument: 'after', runValidators: true }
    );

    if (!coupon) {
      throw new ApiError(404, 'Coupon not found');
    }

    return coupon;
  }

  // ------------------------------- bulk delete coupons ----------------------------
  async bulkDelete(ids = []) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'ids array is required for bulk delete');
    }
    await assertNotReferenced('Coupon', ids, 'Coupon');
    const result = await Coupon.updateMany(
      { _id: { $in: ids } },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } }
    );
    return {
      message: `${result.modifiedCount || 0} coupon(s) deleted successfully`,
      deletedCount: result.modifiedCount || 0,
      ids,
    };
  }

  // ------------------------------- delete coupon ----------------------------
  async delete(id) {
    await assertNotReferenced('Coupon', id, 'Coupon');
    const coupon = await Coupon.findOneAndUpdate(
      { _id: id },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );

    if (!coupon) {
      throw new ApiError(404, 'Coupon not found');
    }

    return { message: 'Coupon deleted successfully', id };
  }
}

module.exports = new CouponService();
