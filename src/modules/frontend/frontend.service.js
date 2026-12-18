const mongoose = require('mongoose');
const Frontend = require('./frontend.model');
const ApiError = require('../../utils/ApiError');

const KEY_REGEX = /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/;
const HEX_REGEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

// ------------------------------- normalize frontend key ----------------------------
function normalizeKey(rawKey) {
  return String(rawKey || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
}

// ------------------------------- normalize hex color ----------------------------
function normalizeColor(rawColor, fallback) {
  const val = String(rawColor || '').trim();
  return HEX_REGEX.test(val) ? val : fallback;
}

class FrontendService {
  // ------------------------------- get all frontend designs ----------------------------
  async getAll(query = {}) {
    const filter = {};
    if (query.status && query.status !== 'all') {
      filter.status = query.status;
    }
    if (query.search && String(query.search).trim()) {
      const rx = new RegExp(String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { key: rx }, { tagline: rx }];
    }
    return await Frontend.find(filter).sort({ order: 1, name: 1 }).lean();
  }

  // ------------------------------- get frontend design by id ----------------------------
  async getById(id) {
    if (!mongoose.Types.ObjectId.isValid(String(id))) {
      throw new ApiError(400, 'Invalid frontend design ID');
    }
    const item = await Frontend.findById(id).lean();
    if (!item) {
      throw new ApiError(404, 'Frontend design not found');
    }
    return item;
  }

  // ------------------------------- create frontend design ----------------------------
  async create(data = {}) {
    const key = normalizeKey(data.key);
    if (!key) {
      throw new ApiError(400, 'Frontend key is required');
    }
    if (!KEY_REGEX.test(key)) {
      throw new ApiError(
        400,
        'Frontend key must contain only lowercase letters, numbers, and hyphens (e.g. frontend-a)'
      );
    }

    const name = String(data.name || '').trim();
    if (!name) {
      throw new ApiError(400, 'Frontend design name is required');
    }

    const existing = await Frontend.findOne({ key }).select('_id').lean();
    if (existing) {
      throw new ApiError(409, `A frontend design with key "${key}" already exists`);
    }

    let order = Number(data.order);
    if (!Number.isFinite(order) || order < 0) {
      const last = await Frontend.findOne().sort({ order: -1 }).select('order').lean();
      order = (Number(last?.order) || 0) + 1;
    }

    const doc = await Frontend.create({
      key,
      name,
      tagline: String(data.tagline || '').trim(),
      description: String(data.description || '').trim(),
      previewAccent: normalizeColor(data.previewAccent, '#8b6f4e'),
      previewBg: normalizeColor(data.previewBg, '#fbf9f5'),
      status: data.status === 'inactive' ? 'inactive' : 'active',
      order,
    });

    return doc.toObject();
  }

  // ------------------------------- update frontend design ----------------------------
  async update(id, data = {}) {
    if (!mongoose.Types.ObjectId.isValid(String(id))) {
      throw new ApiError(400, 'Invalid frontend design ID');
    }
    const existing = await Frontend.findById(id);
    if (!existing) {
      throw new ApiError(404, 'Frontend design not found');
    }

    if (data.key !== undefined) {
      const nextKey = normalizeKey(data.key);
      if (!nextKey || !KEY_REGEX.test(nextKey)) {
        throw new ApiError(
          400,
          'Frontend key must contain only lowercase letters, numbers, and hyphens (e.g. frontend-a)'
        );
      }
      if (nextKey !== existing.key) {
        const duplicate = await Frontend.findOne({ key: nextKey, _id: { $ne: existing._id } })
          .select('_id')
          .lean();
        if (duplicate) {
          throw new ApiError(409, `A frontend design with key "${nextKey}" already exists`);
        }
        existing.key = nextKey;
      }
    }

    if (data.name !== undefined) {
      const nextName = String(data.name || '').trim();
      if (!nextName) {
        throw new ApiError(400, 'Frontend design name is required');
      }
      existing.name = nextName;
    }
    if (data.tagline !== undefined) {
      existing.tagline = String(data.tagline || '').trim();
    }
    if (data.description !== undefined) {
      existing.description = String(data.description || '').trim();
    }
    if (data.previewAccent !== undefined) {
      existing.previewAccent = normalizeColor(data.previewAccent, existing.previewAccent || '#8b6f4e');
    }
    if (data.previewBg !== undefined) {
      existing.previewBg = normalizeColor(data.previewBg, existing.previewBg || '#fbf9f5');
    }
    if (data.status !== undefined) {
      existing.status = data.status === 'inactive' ? 'inactive' : 'active';
    }
    if (data.order !== undefined && Number.isFinite(Number(data.order))) {
      existing.order = Math.max(0, Number(data.order));
    }

    await existing.save();
    return existing.toObject();
  }

  // ------------------------------- delete frontend design ----------------------------
  async delete(id) {
    if (!mongoose.Types.ObjectId.isValid(String(id))) {
      throw new ApiError(400, 'Invalid frontend design ID');
    }
    const existing = await Frontend.findById(id).lean();
    if (!existing) {
      throw new ApiError(404, 'Frontend design not found');
    }

    const Tenant = mongoose.models.Tenant || require('../tenant/tenant.model');
    const inUse = await Tenant.exists({ selectedFrontend: existing._id });
    if (inUse) {
      throw new ApiError(
        400,
        `Cannot delete "${existing.name}" because one or more tenants are currently assigned to it`
      );
    }

    await Frontend.findByIdAndDelete(id);
    return { deletedId: String(id), key: existing.key };
  }

  // ------------------------------- resolve frontend design ----------------------------
  async resolveFrontend(idOrKey) {
    const raw = idOrKey?._id || idOrKey;
    if (raw && mongoose.Types.ObjectId.isValid(String(raw))) {
      const byId = await Frontend.findById(raw).lean();
      if (byId) return byId;
    }
    const key = String(idOrKey?.key || idOrKey || 'frontend-a').trim().toLowerCase() || 'frontend-a';
    const byKey = await Frontend.findOne({ key }).lean();
    if (byKey) return byKey;
    return await Frontend.findOne({ key: 'frontend-a' }).lean();
  }
}

module.exports = new FrontendService();
