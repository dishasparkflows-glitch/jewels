const Coupon = require('./coupon.model');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { assertNotReferenced } = require('../../utils/referenceCheck');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

class CouponService {
  // ------------------------------- create coupon ----------------------------
  async create(data) {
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
      .select('_id categoryId coupon.code coupon.description discount.type discount.value discount.minimumOrderAmount')
      .sort({ 'discount.value': -1, 'coupon.code': 1 })
      .lean();

    return items.map((item) => ({
      _id: item._id,
      categoryId: item.categoryId || null,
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
  async validateCoupon(code, cartAmount = 0) {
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

    const amount = Number(cartAmount) || 0;
    const minOrder = coupon.discount?.minimumOrderAmount || 0;
    if (amount < minOrder) {
      throw new ApiError(
        400,
        `Minimum order amount of ₹${minOrder} required for this coupon`
      );
    }

    let discountAmount = 0;
    const discountType = coupon.discount?.type || 'Percentage';
    const discountValue = coupon.discount?.value || 0;
    if (discountType === 'Percentage') {
      discountAmount = (amount * discountValue) / 100;
    } else {
      discountAmount = Math.min(discountValue, amount);
    }

    discountAmount = Math.round(discountAmount * 100) / 100;
    const finalAmount = Math.max(0, amount - discountAmount);

    return {
      isValid: true,
      couponId: coupon._id,
      coupon: coupon.coupon,
      discount: coupon.discount,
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
