const Review = require('./review.model');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

const ADMIN_PRODUCT_POPULATE = 'basicInfo.title basicInfo.slug basicInfo.sku colorImages.images.url ornate.ornateImages.url';
const STOREFRONT_PRODUCT_POPULATE = 'basicInfo.title basicInfo.slug basicInfo.sku';
const STOREFRONT_REVIEW_SELECT = '_id productId customer.name review image.url status';

const sanitizeStorefrontReview = (item) => {
  if (!item) return item;
  return {
    _id: item._id,
    ...(item.productId ? { productId: item.productId } : {}),
    customer: {
      name: item.customer?.name || '',
    },
    review: item.review,
    
    image: item.image?.url ? { url: item.image.url } : { url: '' },
    status: item.status,
  };
};

class ReviewService {
  // ------------------------------- create review ----------------------------
  async create(data) {
    if (!data.productId || data.productId === 'null' || data.productId === '') {
      data.productId = null;
    }
    return await Review.create(data);
  }

  // ------------------------------- get one review ----------------------------
  async getOne(id) {
    const item = await Review.findOne({ _id: id, 'meta.deletedAt': null })
      .populate('productId', ADMIN_PRODUCT_POPULATE)
      .lean();
    if (!item) {
      throw new ApiError(404, 'Review not found');
    }
    return item;
  }

  // ------------------------------- get all reviews ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status) {
      filter.status = queryParams.status;
    }

    if (queryParams['customer.email']) {
      filter['customer.email'] = String(queryParams['customer.email']).trim().toLowerCase();
    }

    if (queryParams.productId) {
      filter.productId = queryParams.productId;
    }

    const isApprovedQuery = queryParams.status === 'approved';

    if (queryParams.search) {
      const reg = new RegExp(escapeRegex(queryParams.search.trim()), 'i');
      filter.$or = [
        { 'customer.name': reg },
        ...(!isApprovedQuery ? [{ 'customer.email': reg }] : []),
        { 'review.title': reg },
        { 'review.comment': reg },
      ];
    }

    const query = Review.find(filter)
      .populate('productId', isApprovedQuery ? STOREFRONT_PRODUCT_POPULATE : ADMIN_PRODUCT_POPULATE)
      .sort({ 'review.reviewDate': -1, 'meta.createdAt': -1 })
      .skip(skip)
      .limit(limit);

    if (isApprovedQuery) {
      query.select(STOREFRONT_REVIEW_SELECT);
    }

    const [rawItems, total] = await Promise.all([
      query.lean(),
      Review.countDocuments(filter),
    ]);

    const items = isApprovedQuery ? rawItems.map(sanitizeStorefrontReview) : rawItems;

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- get review lookup ----------------------------
  async getLookup(queryParams = {}) {
    const filter = { 'meta.deletedAt': null, status: 'approved' };
    if (queryParams.productId) {
      filter.productId = queryParams.productId;
    }
    const items = await Review.find(filter)
      .populate('productId', STOREFRONT_PRODUCT_POPULATE)
      .sort({ 'review.reviewDate': -1 })
      .select(STOREFRONT_REVIEW_SELECT)
      .lean();
    return items.map(sanitizeStorefrontReview);
  }

  // ------------------------------- update review ----------------------------
  async update(id, data) {
    if (data.productId !== undefined) {
      if (!data.productId || data.productId === 'null' || data.productId === '') {
        data.productId = null;
      }
    }

    const item = await Review.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: data },
      { returnDocument: 'after', runValidators: true }
    ).populate('productId', ADMIN_PRODUCT_POPULATE);

    if (!item) {
      throw new ApiError(404, 'Review not found');
    }

    return item;
  }

  // ------------------------------- bulk delete reviews ----------------------------
  async bulkDelete(ids = []) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'ids array is required for bulk delete');
    }
    const result = await Review.updateMany(
      { _id: { $in: ids }, 'meta.deletedAt': null },
      { $set: { 'meta.deletedAt': new Date() } }
    );
    return {
      message: `${result.modifiedCount || 0} review(s) deleted successfully`,
      deletedCount: result.modifiedCount || 0,
      ids,
    };
  }

  // ------------------------------- delete review ----------------------------
  async delete(id) {
    const item = await Review.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: { 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );

    if (!item) {
      throw new ApiError(404, 'Review not found');
    }

    return { message: 'Review deleted successfully', id };
  }
}

module.exports = new ReviewService();
