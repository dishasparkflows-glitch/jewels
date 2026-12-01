const DiamondType = require('./diamondType.model');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { assertNotReferenced } = require('../../utils/referenceCheck');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

class DiamondTypeService {
  // ------------------------------- create diamond type ----------------------------
  async create(data) {
    if (data.name) {
      data.name = data.name.trim();
      const existing = await DiamondType.findOne({
        name: new RegExp(`^${data.name}$`, 'i'),
      });
      if (existing) {
        throw new ApiError(409, `Diamond type "${data.name}" already exists`);
      }
    }
    return await DiamondType.create(data);
  }

  // ------------------------------- get one diamond type ----------------------------
  async getOne(id) {
    const item = await DiamondType.findOne({ _id: id });
    if (!item) {
      throw new ApiError(404, 'Diamond type not found');
    }
    return item;
  }

  // ------------------------------- get all diamond types ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status) {
      filter.status = queryParams.status;
    }

    if (queryParams.search) {
      filter.name = new RegExp(escapeRegex(queryParams.search.trim()), 'i');
    }

    const [items, total] = await Promise.all([
      DiamondType.find(filter)
        .sort({ 'meta.createdAt': -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      DiamondType.countDocuments(filter),
    ]);

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- get diamond type lookup ----------------------------
  async getLookup(queryParams = {}) {
    const filter = { 'meta.deletedAt': null, status: 'active' };
    return await DiamondType.find(filter)
      .sort({ name: 1 })
      .select('_id name image status')
      .lean();
  }

  // ------------------------------- update diamond type ----------------------------
  async update(id, data) {
    if (data.name) {
      data.name = data.name.trim();
      const existing = await DiamondType.findOne({
        name: new RegExp(`^${data.name}$`, 'i'),
        _id: { $ne: id },
      });
      if (existing) {
        throw new ApiError(409, `Diamond type "${data.name}" already exists`);
      }
    }

    const item = await DiamondType.findOneAndUpdate(
      { _id: id },
      { $set: data },
      { returnDocument: 'after', runValidators: true }
    );

    if (!item) {
      throw new ApiError(404, 'Diamond type not found');
    }

    return item;
  }

  // ------------------------------- delete diamond type ----------------------------
  async delete(id) {
    await assertNotReferenced('DiamondType', id, 'Diamond Type');
    const item = await DiamondType.findOneAndUpdate(
      { _id: id },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );

    if (!item) {
      throw new ApiError(404, 'Diamond type not found');
    }

    return { message: 'Diamond type deleted successfully', id };
  }

  // ------------------------------- bulk delete diamond types ----------------------------
  async bulkDelete(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please provide an array of diamond type IDs to delete');
    }

    await assertNotReferenced('DiamondType', ids, 'Diamond Type');

    const result = await DiamondType.updateMany(
      { _id: { $in: ids } },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } }
    );

    return {
      message: `${result.modifiedCount} diamond type(s) deleted successfully`,
      deletedCount: result.modifiedCount,
      ids,
    };
  }
}

module.exports = new DiamondTypeService();
