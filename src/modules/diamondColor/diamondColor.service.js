const DiamondColor = require('./diamondColor.model');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { assertNotReferenced } = require('../../utils/referenceCheck');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

class DiamondColorService {
  // ------------------------------- create diamond color ----------------------------
  async create(data) {
    if (data.name) {
      data.name = data.name.trim();
      const existing = await DiamondColor.findOne({
        name: new RegExp(`^${data.name}$`, 'i'),
      });
      if (existing) {
        throw new ApiError(409, `Diamond color "${data.name}" already exists`);
      }
    }
    return await DiamondColor.create(data);
  }

  // ------------------------------- get one diamond color ----------------------------
  async getOne(id) {
    const item = await DiamondColor.findOne({ _id: id });
    if (!item) {
      throw new ApiError(404, 'Diamond color not found');
    }
    return item;
  }

  // ------------------------------- get all diamond colors ----------------------------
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
      DiamondColor.find(filter)
        .sort({ 'meta.createdAt': -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      DiamondColor.countDocuments(filter),
    ]);

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- get diamond color lookup ----------------------------
  async getLookup(queryParams = {}) {
    const filter = { 'meta.deletedAt': null, status: 'active' };
    return await DiamondColor.find(filter)
      .sort({ name: 1 })
      .select('_id name image status')
      .lean();
  }

  // ------------------------------- update diamond color ----------------------------
  async update(id, data) {
    if (data.name) {
      data.name = data.name.trim();
      const existing = await DiamondColor.findOne({
        name: new RegExp(`^${data.name}$`, 'i'),
        _id: { $ne: id },
      });
      if (existing) {
        throw new ApiError(409, `Diamond color "${data.name}" already exists`);
      }
    }

    const item = await DiamondColor.findOneAndUpdate(
      { _id: id },
      { $set: data },
      { returnDocument: 'after', runValidators: true }
    );

    if (!item) {
      throw new ApiError(404, 'Diamond color not found');
    }

    return item;
  }

  // ------------------------------- delete diamond color ----------------------------
  async delete(id) {
    await assertNotReferenced('DiamondColor', id, 'Diamond Color');
    const item = await DiamondColor.findOneAndUpdate(
      { _id: id },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );

    if (!item) {
      throw new ApiError(404, 'Diamond color not found');
    }

    return { message: 'Diamond color deleted successfully', id };
  }

  // ------------------------------- bulk delete diamond colors ----------------------------
  async bulkDelete(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please provide an array of diamond color IDs to delete');
    }

    await assertNotReferenced('DiamondColor', ids, 'Diamond Color');

    const result = await DiamondColor.updateMany(
      { _id: { $in: ids } },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } }
    );

    return {
      message: `${result.modifiedCount} diamond color(s) deleted successfully`,
      deletedCount: result.modifiedCount,
      ids,
    };
  }
}

module.exports = new DiamondColorService();
