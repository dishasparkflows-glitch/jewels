const Size = require('./size.model');
const { escapeRegex } = require('../../utils/string');
require('../category/category.model');
const ApiError = require('../../utils/ApiError');
const { assertNotReferenced } = require('../../utils/referenceCheck');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

class SizeService {
  // ------------------------------- create size ----------------------------
  async create(data) {
    const categoryId = data.categoryId || data.category;

    if (data.name && categoryId) {
      data.name = data.name.trim();
      const existing = await Size.findOne({
        name: new RegExp(`^${data.name}$`, 'i'),
        categoryId,
      });
      if (existing) {
        throw new ApiError(
          409,
          `Size "${data.name}" already exists for this category`
        );
      }
    }

    if (categoryId) data.categoryId = categoryId;
    if (data.sizeType !== undefined) {
      data.sizeType = String(data.sizeType || '').trim();
    }
    delete data.category;
    delete data.subType;
    delete data.subTypeId;

    return await Size.create(data);
  }

  // ------------------------------- get one size ----------------------------
  async getOne(id) {
    const item = await Size.findOne({ _id: id })
      .populate('categoryId', 'name slug type sizingConfig')
      .lean();

    if (!item) {
      throw new ApiError(404, 'Size not found');
    }
    return item;
  }

  // ------------------------------- get all sizes ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status) {
      filter.status = queryParams.status;
    }
    const categoryId = queryParams.categoryId || queryParams.category;
    if (categoryId) {
      filter.categoryId = categoryId;
    }
    if (queryParams.search) {
      filter.name = new RegExp(escapeRegex(queryParams.search.trim()), 'i');
    }

    const [items, total] = await Promise.all([
      Size.find(filter)
        .populate('categoryId', 'name slug type sizingConfig')
        .sort({ 'meta.createdAt': -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Size.countDocuments(filter),
    ]);

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- get size lookup ----------------------------
  async getLookup(queryParams = {}) {
    const filter = { 'meta.deletedAt': null, status: 'active' };
    const categoryId = queryParams.categoryId || queryParams.category;
    if (categoryId) {
      filter.categoryId = categoryId;
    }

    return await Size.find(filter)
      .populate('categoryId', 'name slug type sizingConfig')
      .sort({ name: 1 })
      .select('_id name categoryId sizeType status')
      .lean();
  }

  // ------------------------------- update size ----------------------------
  async update(id, data) {
    const categoryId = data.categoryId || data.category;

    if (data.name && categoryId) {
      data.name = data.name.trim();
      const existing = await Size.findOne({
        name: new RegExp(`^${data.name}$`, 'i'),
        categoryId,
        _id: { $ne: id },
      });
      if (existing) {
        throw new ApiError(
          409,
          `Size "${data.name}" already exists for this category`
        );
      }
    }

    if (categoryId) data.categoryId = categoryId;
    if (data.sizeType !== undefined) {
      data.sizeType = String(data.sizeType || '').trim();
    }
    delete data.category;
    delete data.subType;
    delete data.subTypeId;

    const item = await Size.findOneAndUpdate(
      { _id: id },
      { $set: data },
      { returnDocument: 'after', runValidators: true }
    ).populate('categoryId', 'name slug type sizingConfig');

    if (!item) {
      throw new ApiError(404, 'Size not found');
    }

    return item;
  }

  // ------------------------------- bulk delete sizes ----------------------------
  async bulkDelete(ids = []) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'ids array is required for bulk delete');
    }
    await assertNotReferenced('Size', ids, 'Size');
    const result = await Size.updateMany(
      { _id: { $in: ids } },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } }
    );
    return {
      message: `${result.modifiedCount || 0} size(s) deleted successfully`,
      deletedCount: result.modifiedCount || 0,
      ids,
    };
  }

  // ------------------------------- delete size ----------------------------
  async delete(id) {
    await assertNotReferenced('Size', id, 'Size');
    const item = await Size.findOneAndUpdate(
      { _id: id },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );

    if (!item) {
      throw new ApiError(404, 'Size not found');
    }

    return { message: 'Size deleted successfully', id };
  }
}

module.exports = new SizeService();
