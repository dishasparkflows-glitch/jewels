const SeasonalEffect = require('./seasonalEffect.model');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

function slugifyKey(raw = '') {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

class SeasonalEffectService {
  // ------------------------------- create seasonal effect ----------------------------
  async create(data = {}) {
    const name = String(data.name || '').trim();
    if (!name) {
      throw new ApiError(400, 'Please provide seasonal effect name');
    }

    const key = slugifyKey(data.key || name);
    if (!key) {
      throw new ApiError(400, 'Please provide a valid unique key');
    }

    const existing = await SeasonalEffect.findOne({
      $or: [{ key }, { name: new RegExp(`^${escapeRegex(name)}$`, 'i') }],
      'meta.deletedAt': null,
    });
    if (existing) {
      throw new ApiError(409, `Seasonal effect "${name}" (${key}) already exists`);
    }

    // Reuse key cleanly if a deleted doc had the same key
    const softDeleted = await SeasonalEffect.findOne({ key, 'meta.deletedAt': { $ne: null } });
    const payload = {
      name,
      key,
      tag: String(data.tag || '').trim(),
      effectType: String(data.effectType || 'custom').trim().toLowerCase() || 'custom',
      icon: String(data.icon || '❄').trim() || '❄',
      image: {
        url: String(data.image?.url || data.imageUrl || '').trim(),
        key: String(data.image?.key || '').trim(),
      },
      defaultColor: String(data.defaultColor || '#8b77f2').trim() || '#8b77f2',
      status: data.status === 'inactive' ? 'inactive' : 'active',
    };

    if (softDeleted) {
      return await SeasonalEffect.findByIdAndUpdate(
        softDeleted._id,
        { $set: { ...payload, 'meta.deletedAt': null, 'meta.updatedAt': new Date() } },
        { returnDocument: 'after', runValidators: true }
      );
    }

    return await SeasonalEffect.create(payload);
  }

  // ------------------------------- get all seasonal effects ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status) {
      filter.status = queryParams.status;
    }

    if (queryParams.search) {
      const rx = new RegExp(escapeRegex(String(queryParams.search).trim()), 'i');
      filter.$or = [{ name: rx }, { key: rx }, { tag: rx }];
    }

    const [items, total, activeCount, inactiveCount] = await Promise.all([
      SeasonalEffect.find(filter)
        .sort({ 'meta.createdAt': 1, name: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SeasonalEffect.countDocuments(filter),
      SeasonalEffect.countDocuments({ 'meta.deletedAt': null, status: 'active' }),
      SeasonalEffect.countDocuments({ 'meta.deletedAt': null, status: 'inactive' }),
    ]);

    return {
      items,
      pagination: getPaginationMeta(total, page, limit),
      stats: {
        total: activeCount + inactiveCount,
        active: activeCount,
        inactive: inactiveCount,
      },
    };
  }

  // ------------------------------- get seasonal effect lookup ----------------------------
  async getLookup(queryParams = {}) {
    const filter = { 'meta.deletedAt': null };
    if (queryParams.includeInactive !== 'true') {
      filter.status = 'active';
    }

    return await SeasonalEffect.find(filter)
      .sort({ 'meta.createdAt': 1, name: 1 })
      .select('_id name key tag effectType icon image defaultColor status')
      .lean();
  }

  // ------------------------------- get single seasonal effect ----------------------------
  async getOne(id) {
    const item = await SeasonalEffect.findOne({ _id: id, 'meta.deletedAt': null });
    if (!item) {
      throw new ApiError(404, 'Seasonal effect not found');
    }
    return item;
  }

  // ------------------------------- update seasonal effect ----------------------------
  async update(id, data = {}) {
    const existingItem = await SeasonalEffect.findOne({ _id: id, 'meta.deletedAt': null });
    if (!existingItem) {
      throw new ApiError(404, 'Seasonal effect not found');
    }

    const updateSet = {};

    if (data.name !== undefined) {
      const cleanName = String(data.name).trim();
      if (!cleanName) throw new ApiError(400, 'Seasonal effect name cannot be empty');
      const dupName = await SeasonalEffect.findOne({
        name: new RegExp(`^${escapeRegex(cleanName)}$`, 'i'),
        _id: { $ne: id },
        'meta.deletedAt': null,
      });
      if (dupName) {
        throw new ApiError(409, `Seasonal effect "${cleanName}" already exists`);
      }
      updateSet.name = cleanName;
    }

    if (data.key !== undefined) {
      const cleanKey = slugifyKey(data.key);
      if (!cleanKey) throw new ApiError(400, 'Please provide a valid key');
      const dupKey = await SeasonalEffect.findOne({
        key: cleanKey,
        _id: { $ne: id },
        'meta.deletedAt': null,
      });
      if (dupKey) {
        throw new ApiError(409, `Seasonal effect key "${cleanKey}" already exists`);
      }
      updateSet.key = cleanKey;
    }

    if (data.tag !== undefined) updateSet.tag = String(data.tag || '').trim();
    if (data.effectType !== undefined) {
      updateSet.effectType = String(data.effectType || 'custom').trim().toLowerCase() || 'custom';
    }
    if (data.icon !== undefined) updateSet.icon = String(data.icon || '❄').trim() || '❄';
    if (data.image !== undefined || data.imageUrl !== undefined) {
      updateSet.image = {
        url: String(data.image?.url ?? data.imageUrl ?? '').trim(),
        key: String(data.image?.key ?? existingItem.image?.key ?? '').trim(),
      };
    }
    if (data.defaultColor !== undefined) {
      updateSet.defaultColor = String(data.defaultColor || '#8b77f2').trim() || '#8b77f2';
    }
    if (data.status !== undefined) {
      updateSet.status = data.status === 'inactive' ? 'inactive' : 'active';
    }

    return await SeasonalEffect.findByIdAndUpdate(
      id,
      { $set: updateSet },
      { returnDocument: 'after', runValidators: true }
    );
  }

  // ------------------------------- toggle seasonal effect status ----------------------------
  async toggleStatus(id) {
    const item = await SeasonalEffect.findOne({ _id: id, 'meta.deletedAt': null });
    if (!item) {
      throw new ApiError(404, 'Seasonal effect not found');
    }
    item.status = item.status === 'active' ? 'inactive' : 'active';
    await item.save();
    return item;
  }

  // ------------------------------- delete seasonal effect ----------------------------
  async delete(id) {
    const item = await SeasonalEffect.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );
    if (!item) {
      throw new ApiError(404, 'Seasonal effect not found');
    }
    return { message: 'Seasonal effect deleted successfully', id };
  }

  // ------------------------------- bulk delete seasonal effects ----------------------------
  async bulkDelete(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please provide seasonal effect IDs to delete');
    }
    const result = await SeasonalEffect.updateMany(
      { _id: { $in: ids }, 'meta.deletedAt': null },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } }
    );
    return {
      message: `${result.modifiedCount || 0} seasonal effect(s) deleted successfully`,
      deletedCount: result.modifiedCount || 0,
    };
  }
}

module.exports = new SeasonalEffectService();
