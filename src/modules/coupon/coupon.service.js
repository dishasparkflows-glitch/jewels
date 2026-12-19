const mongoose = require('mongoose');
const Coupon = require('./coupon.model');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { assertNotReferenced } = require('../../utils/referenceCheck');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const {
  getPricingPopulateOptions,
  resolveAuthoritativeProductPrice,
  roundCurrency,
} = require('../product/product.utils');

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
      .populate('categoryId', 'name slug')
      .populate('menuItemIds', 'title')
      .sort({ 'discount.value': -1, 'coupon.code': 1 })
      .lean();

    return items.map((item) => {
      const catObj = item.categoryId && typeof item.categoryId === 'object' ? item.categoryId : null;
      const categoryId = catObj?._id || item.categoryId || null;
      const menuList = Array.isArray(item.menuItemIds) ? item.menuItemIds : [];
      const menuItemIds = menuList.map((m) => m?._id || m).filter(Boolean);
      const menuItemNames = menuList
        .map((m) => (typeof m === 'object' ? m?.title : ''))
        .filter(Boolean);

      return {
        _id: item._id,
        categoryId,
        categoryName: catObj?.name || '',
        menuItemIds,
        menuItemNames,
        coupon: {
          code: item.coupon?.code || '',
          description: item.coupon?.description || '',
        },
        discount: {
          type: item.discount?.type || 'Percentage',
          value: Number(item.discount?.value ?? 0),
          minimumOrderAmount: Number(item.discount?.minimumOrderAmount ?? 0),
        },
      };
    });
  }

  // ------------------------------- validate coupon ----------------------------
  async validateCoupon(code, cartAmount = 0, items = null) {
    if (!code) {
      throw new ApiError(400, 'Coupon code is required');
    }

    const coupon = await Coupon.findOne({
      'coupon.code': code.trim().toUpperCase(),
      'meta.deletedAt': null,
    })
      .populate('categoryId', 'name slug')
      .populate('menuItemIds', 'title');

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

    const cartItems = Array.isArray(items) ? items : [];
    const categoryObj = coupon.categoryId && typeof coupon.categoryId === 'object' ? coupon.categoryId : null;
    const targetCategoryId = categoryObj?._id
      ? String(categoryObj._id)
      : (coupon.categoryId ? String(coupon.categoryId) : '');
    const categoryName = categoryObj?.name || '';
    const rawMenuList = Array.isArray(coupon.menuItemIds) ? coupon.menuItemIds : [];
    const targetMenuItemIds = rawMenuList
      .map((m) => String(m?._id || m))
      .filter(Boolean);
    const menuItemNames = rawMenuList
      .map((m) => (typeof m === 'object' ? m?.title : ''))
      .filter(Boolean);
    const scopeLabel = [categoryName, ...menuItemNames].filter(Boolean).join(' · ');
    const hasScopeRestriction = Boolean(targetCategoryId || targetMenuItemIds.length > 0);

    if (hasScopeRestriction && cartItems.length === 0) {
      throw new ApiError(
        400,
        scopeLabel
          ? `This coupon is only valid on ${scopeLabel} items`
          : 'This coupon is restricted to specific categories or menu items'
      );
    }

    let totalAmount = roundCurrency(cartAmount);
    let eligibleAmount = totalAmount;
    let eligibleProductIds = null;

    if (cartItems.length > 0) {
      const itemProductIds = cartItems.map(extractCartItemProductId);
      if (itemProductIds.some((id) => !id)) {
        throw new ApiError(400, 'Invalid product reference in bag items');
      }

      const uniqueIds = [...new Set(itemProductIds)];
      const Product = mongoose.model('Product');
      const products = await Product.find({
        _id: { $in: uniqueIds },
        'meta.deletedAt': null,
      })
        .populate(getPricingPopulateOptions())
        .lean();
      const productMap = new Map(products.map((p) => [String(p._id), p]));

      const pricedItems = cartItems.map((item, idx) => {
        const prod = productMap.get(itemProductIds[idx]);
        if (!prod) {
          throw new ApiError(400, 'One or more products in your bag are no longer available');
        }
        const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
        const selectedSize =
          item.selectedSize ||
          (typeof item.selectedAttributes?.size === 'string'
            ? item.selectedAttributes.size
            : item.selectedAttributes?.sizeRange) ||
          item.selectedAttributes?.size ||
          '';
        const { unitPrice } = resolveAuthoritativeProductPrice(prod, {
          selectedAttributes: item.selectedAttributes,
          selectedSize,
        });
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
          throw new ApiError(400, 'Product price is unavailable');
        }
        return { prod, lineTotal: roundCurrency(unitPrice * qty) };
      });

      totalAmount = roundCurrency(
        pricedItems.reduce((sum, entry) => sum + entry.lineTotal, 0)
      );

      if (hasScopeRestriction) {
        const menuSet = new Set(targetMenuItemIds);
        const matchedEntries = pricedItems.filter(({ prod }) => {
          const prodCategoryIds = Array.isArray(prod.categoryIds)
            ? prod.categoryIds.map((cat) => String(cat?._id || cat))
            : [];
          const prodMenuItemIds = Array.isArray(prod.menuItemIds)
            ? prod.menuItemIds.map((id) => String(id?._id || id))
            : [];
          const categoryMatches = !targetCategoryId || prodCategoryIds.includes(targetCategoryId);
          const menuItemMatches =
            menuSet.size === 0 || prodMenuItemIds.some((id) => menuSet.has(id));
          return categoryMatches && menuItemMatches;
        });

        if (matchedEntries.length === 0) {
          throw new ApiError(
            400,
            scopeLabel
              ? `This coupon applies only to ${scopeLabel} products in your bag`
              : 'This coupon does not apply to the items in your bag'
          );
        }

        eligibleProductIds = [
          ...new Set(matchedEntries.map((entry) => String(entry.prod._id))),
        ];
        eligibleAmount = roundCurrency(
          matchedEntries.reduce((sum, entry) => sum + entry.lineTotal, 0)
        );
      } else {
        eligibleAmount = totalAmount;
      }
    }

    const baseAmount = hasScopeRestriction ? eligibleAmount : totalAmount;
    const minOrder = coupon.discount?.minimumOrderAmount || 0;
    if (baseAmount < minOrder) {
      throw new ApiError(
        400,
        hasScopeRestriction
          ? `Minimum order amount of ₹${minOrder} on ${scopeLabel || 'eligible'} items required for this coupon`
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
    const finalAmount = Math.max(0, roundCurrency(totalAmount - discountAmount));

    return {
      isValid: true,
      couponId: coupon._id,
      coupon: coupon.coupon,
      discount: coupon.discount,
      categoryId: targetCategoryId || null,
      categoryName,
      menuItemIds: targetMenuItemIds,
      menuItemNames,
      isScoped: hasScopeRestriction,
      eligibleProductIds,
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
