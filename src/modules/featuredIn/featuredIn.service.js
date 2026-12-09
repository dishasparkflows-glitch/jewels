const FeaturedIn = require('./featuredIn.model');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const cloudflareR2 = require('../../utils/cloudflareR2');

class FeaturedInService {
  // ------------------------------- normalize logo payload ----------------------------
  normalizeLogoPayload(logo) {
    if (!logo) return { url: '', key: '' };
    if (typeof logo === 'string') return { url: logo.trim(), key: '' };
    return {
      url: String(logo.url || '').trim(),
      key: String(logo.key || '').trim(),
    };
  }

  // ------------------------------- create featured in ----------------------------
  async create(data) {
    const name = String(data?.name || '').trim();
    const logo = this.normalizeLogoPayload(data?.logo);
    const linkUrl = String(data?.linkUrl ?? data?.link ?? '').trim();

    if (!name) {
      throw new ApiError(400, 'Publication / brand name is required');
    }
    if (!logo.url) {
      throw new ApiError(400, 'Publication logo is required');
    }

    const existing = await FeaturedIn.findOne({
      name: { $regex: new RegExp(`^${escapeRegex(name)}$`, 'i') },
      'meta.deletedAt': null,
    });
    if (existing) {
      throw new ApiError(400, 'Publication with this name already exists');
    }

    return await FeaturedIn.create({
      name,
      logo,
      linkUrl,
      status: data?.status === 'inactive' ? 'inactive' : 'active',
    });
  }

  // ------------------------------- get all featured in ----------------------------
  async getAll(query = {}) {
    const { page, limit, skip } = getPagination(query);
    const filter = { 'meta.deletedAt': null };

    if (query.status) {
      filter.status = query.status;
    }

    if (query.search) {
      const rx = new RegExp(escapeRegex(query.search), 'i');
      filter.name = rx;
    }

    const [items, totalItems, activeCount, inactiveCount] = await Promise.all([
      FeaturedIn.find(filter)
        .sort({ 'meta.createdAt': 1, name: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      FeaturedIn.countDocuments(filter),
      FeaturedIn.countDocuments({ 'meta.deletedAt': null, status: 'active' }),
      FeaturedIn.countDocuments({ 'meta.deletedAt': null, status: 'inactive' }),
    ]);

    return {
      items,
      pagination: getPaginationMeta(totalItems, page, limit),
      stats: {
        total: activeCount + inactiveCount,
        active: activeCount,
        inactive: inactiveCount,
      },
    };
  }

  // ------------------------------- get featured in lookup ----------------------------
  async getLookup(query = {}) {
    const filter = { 'meta.deletedAt': null };
    if (query.status !== 'all') {
      filter.status = query.status || 'active';
    }
    return await FeaturedIn.find(filter)
      .select('name logo.url linkUrl status')
      .sort({ 'meta.createdAt': 1, name: 1 })
      .lean();
  }

  // ------------------------------- get single featured in ----------------------------
  async getOne(id) {
    const item = await FeaturedIn.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!item) {
      throw new ApiError(404, 'Featured In entry not found');
    }
    return item;
  }

  // ------------------------------- update featured in ----------------------------
  async update(id, data) {
    const existing = await FeaturedIn.findOne({ _id: id, 'meta.deletedAt': null });
    if (!existing) {
      throw new ApiError(404, 'Featured In entry not found');
    }

    const updateFields = {};

    if (data?.name !== undefined) {
      const name = String(data.name).trim();
      if (!name) {
        throw new ApiError(400, 'Publication / brand name is required');
      }
      const dup = await FeaturedIn.findOne({
        name: { $regex: new RegExp(`^${escapeRegex(name)}$`, 'i') },
        _id: { $ne: id },
        'meta.deletedAt': null,
      });
      if (dup) {
        throw new ApiError(400, 'Another publication with this name already exists');
      }
      updateFields.name = name;
    }

    if (data?.logo !== undefined) {
      const nextLogo = this.normalizeLogoPayload(data.logo);
      if (!nextLogo.url) {
        throw new ApiError(400, 'Publication logo is required');
      }
      if (existing.logo?.key && nextLogo.key !== existing.logo.key) {
        await cloudflareR2.deleteFile(existing.logo.key).catch(() => {});
      }
      updateFields.logo = nextLogo;
    }

    if (data?.status === 'active' || data?.status === 'inactive') {
      updateFields.status = data.status;
    }

    if (data?.linkUrl !== undefined || data?.link !== undefined) {
      updateFields.linkUrl = String(data?.linkUrl ?? data?.link ?? '').trim();
    }

    updateFields['meta.updatedAt'] = new Date();

    return await FeaturedIn.findByIdAndUpdate(
      id,
      { $set: updateFields },
      { new: true, runValidators: true }
    );
  }

  // ------------------------------- toggle featured in status ----------------------------
  async toggleStatus(id) {
    const item = await FeaturedIn.findOne({ _id: id, 'meta.deletedAt': null });
    if (!item) {
      throw new ApiError(404, 'Featured In entry not found');
    }
    const nextStatus = item.status === 'active' ? 'inactive' : 'active';
    return await FeaturedIn.findByIdAndUpdate(
      id,
      { $set: { status: nextStatus, 'meta.updatedAt': new Date() } },
      { new: true }
    );
  }

  // ------------------------------- delete featured in ----------------------------
  async delete(id) {
    const item = await FeaturedIn.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: { 'meta.deletedAt': new Date(), 'meta.updatedAt': new Date() } },
      { new: true }
    );
    if (!item) {
      throw new ApiError(404, 'Featured In entry not found');
    }
    if (item.logo?.key) {
      await cloudflareR2.deleteFile(item.logo.key).catch(() => {});
    }
    return { message: 'Featured In entry deleted successfully' };
  }

  // ------------------------------- bulk delete featured in ----------------------------
  async bulkDelete(ids = []) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'No items selected for deletion');
    }
    const items = await FeaturedIn.find({
      _id: { $in: ids },
      'meta.deletedAt': null,
    }).select('logo.key').lean();

    const result = await FeaturedIn.updateMany(
      { _id: { $in: ids }, 'meta.deletedAt': null },
      { $set: { 'meta.deletedAt': new Date(), 'meta.updatedAt': new Date() } }
    );

    await Promise.allSettled(
      items
        .map((i) => i.logo?.key)
        .filter(Boolean)
        .map((key) => cloudflareR2.deleteFile(key))
    );

    return {
      message: `${result.modifiedCount || 0} Featured In entr${result.modifiedCount === 1 ? 'y' : 'ies'} deleted successfully`,
      deletedCount: result.modifiedCount || 0,
    };
  }
}

module.exports = new FeaturedInService();
