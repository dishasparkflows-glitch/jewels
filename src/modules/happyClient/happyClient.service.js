const HappyClient = require('./happyClient.model');
const Setting = require('../setting/setting.model');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const cloudflareR2 = require('../../utils/cloudflareR2');

class HappyClientService {
  normalizeImagePayload(image) {
    if (!image) return { url: '', key: '' };
    if (typeof image === 'string') return { url: image.trim(), key: '' };
    return {
      url: String(image.url || '').trim(),
      key: String(image.key || '').trim(),
    };
  }

  async bumpRevision() {
    await Setting.updateOne(
      { 'meta.deletedAt': null },
      { $set: { 'meta.updatedAt': new Date() } }
    ).catch(() => {});
  }

  async getNextOrderNumber() {
    const docs = await HappyClient.find({ 'meta.deletedAt': null })
      .select('order')
      .lean();
    const maxOrder = docs.reduce((max, doc) => {
      const n = Number(doc?.order) || 0;
      return n > max ? n : max;
    }, 0);
    return maxOrder + 1;
  }

  async create(data) {
    const image = this.normalizeImagePayload(data?.image);
    if (!image.url) {
      throw new ApiError(400, 'Client photo is required');
    }

    const nextOrder =
      Number.isFinite(Number(data?.order)) && Number(data.order) > 0
        ? Number(data.order)
        : await this.getNextOrderNumber();

    const created = await HappyClient.create({
      image,
      clientName: String(data?.clientName || '').trim(),
      caption: String(data?.caption || '').trim(),
      linkUrl: String(data?.linkUrl || '').trim(),
      order: nextOrder,
      status: data?.status === 'inactive' ? 'inactive' : 'active',
    });

    await this.bumpRevision();
    return created;
  }

  async bulkCreate(items = []) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new ApiError(400, 'Please provide at least one client photo');
    }

    let nextOrder = await this.getNextOrderNumber();
    const docs = [];

    for (const raw of items) {
      const image = this.normalizeImagePayload(raw?.image || raw);
      if (!image.url) continue;
      const explicitOrder = Number(raw?.order);
      const order = Number.isFinite(explicitOrder) && explicitOrder > 0 ? explicitOrder : nextOrder++;
      docs.push({
        image,
        clientName: String(raw?.clientName || '').trim(),
        caption: String(raw?.caption || '').trim(),
        linkUrl: String(raw?.linkUrl || '').trim(),
        order,
        status: raw?.status === 'inactive' ? 'inactive' : 'active',
      });
    }

    if (docs.length === 0) {
      throw new ApiError(400, 'No valid client photos were provided');
    }

    const created = await HappyClient.insertMany(docs);
    await this.bumpRevision();
    return created;
  }

  async getAll(query = {}) {
    const { page, limit, skip } = getPagination(query);
    const filter = { 'meta.deletedAt': null };

    if (query.status && query.status !== 'all') {
      filter.status = query.status;
    }

    if (query.search) {
      const rx = new RegExp(escapeRegex(query.search), 'i');
      filter.$or = [{ clientName: rx }, { caption: rx }, { linkUrl: rx }];
    }

    const [items, totalItems, activeCount, inactiveCount] = await Promise.all([
      HappyClient.find(filter)
        .sort({ order: 1, 'meta.createdAt': -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      HappyClient.countDocuments(filter),
      HappyClient.countDocuments({ 'meta.deletedAt': null, status: 'active' }),
      HappyClient.countDocuments({ 'meta.deletedAt': null, status: 'inactive' }),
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

  async getLookup(query = {}) {
    const filter = { 'meta.deletedAt': null };
    if (query.status !== 'all') {
      filter.status = query.status || 'active';
    }
    return await HappyClient.find(filter)
      .select('_id image.url clientName caption linkUrl order status')
      .sort({ order: 1, 'meta.createdAt': -1 })
      .lean();
  }

  async getOne(id) {
    const item = await HappyClient.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!item) {
      throw new ApiError(404, 'Happy client photo not found');
    }
    return item;
  }

  async update(id, data) {
    const existing = await HappyClient.findOne({ _id: id, 'meta.deletedAt': null });
    if (!existing) {
      throw new ApiError(404, 'Happy client photo not found');
    }

    const updateFields = {};

    if (data?.image !== undefined) {
      const nextImage = this.normalizeImagePayload(data.image);
      if (!nextImage.url) {
        throw new ApiError(400, 'Client photo is required');
      }
      if (existing.image?.key && nextImage.key !== existing.image.key) {
        await cloudflareR2.deleteFile(existing.image.key).catch(() => {});
      }
      updateFields.image = nextImage;
    }

    if (data?.clientName !== undefined) {
      updateFields.clientName = String(data.clientName || '').trim();
    }
    if (data?.caption !== undefined) {
      updateFields.caption = String(data.caption || '').trim();
    }
    if (data?.linkUrl !== undefined) {
      updateFields.linkUrl = String(data.linkUrl || '').trim();
    }
    if (data?.order !== undefined && Number.isFinite(Number(data.order))) {
      updateFields.order = Number(data.order);
    }
    if (data?.status === 'active' || data?.status === 'inactive') {
      updateFields.status = data.status;
    }

    updateFields['meta.updatedAt'] = new Date();

    const updated = await HappyClient.findByIdAndUpdate(
      id,
      { $set: updateFields },
      { new: true, runValidators: true }
    );
    await this.bumpRevision();
    return updated;
  }

  async toggleStatus(id) {
    const item = await HappyClient.findOne({ _id: id, 'meta.deletedAt': null });
    if (!item) {
      throw new ApiError(404, 'Happy client photo not found');
    }
    const nextStatus = item.status === 'active' ? 'inactive' : 'active';
    const updated = await HappyClient.findByIdAndUpdate(
      id,
      { $set: { status: nextStatus, 'meta.updatedAt': new Date() } },
      { new: true }
    );
    await this.bumpRevision();
    return updated;
  }

  async reorder(items = []) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new ApiError(400, 'No items provided for reorder');
    }
    const now = new Date();
    const bulkOps = items
      .map((it, idx) => {
        const id = it?.id || it?._id;
        if (!id) return null;
        return {
          updateOne: {
            filter: { _id: id, 'meta.deletedAt': null },
            update: {
              $set: {
                order: Number.isFinite(Number(it.order)) ? Number(it.order) : idx + 1,
                'meta.updatedAt': now,
              },
            },
          },
        };
      })
      .filter(Boolean);

    if (bulkOps.length > 0) {
      await HappyClient.bulkWrite(bulkOps);
      await this.bumpRevision();
    }

    return { message: 'Happy client photos reordered successfully' };
  }

  async delete(id) {
    const item = await HappyClient.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: { 'meta.deletedAt': new Date(), 'meta.updatedAt': new Date() } },
      { new: true }
    );
    if (!item) {
      throw new ApiError(404, 'Happy client photo not found');
    }
    if (item.image?.key) {
      await cloudflareR2.deleteFile(item.image.key).catch(() => {});
    }
    await this.bumpRevision();
    return { message: 'Happy client photo deleted successfully' };
  }

  async bulkDelete(ids = []) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'No items selected for deletion');
    }
    const items = await HappyClient.find({
      _id: { $in: ids },
      'meta.deletedAt': null,
    })
      .select('image.key')
      .lean();

    const result = await HappyClient.updateMany(
      { _id: { $in: ids }, 'meta.deletedAt': null },
      { $set: { 'meta.deletedAt': new Date(), 'meta.updatedAt': new Date() } }
    );

    await Promise.allSettled(
      items
        .map((i) => i.image?.key)
        .filter(Boolean)
        .map((key) => cloudflareR2.deleteFile(key))
    );

    await this.bumpRevision();
    return {
      message: `${result.modifiedCount || 0} happy client photo${result.modifiedCount === 1 ? '' : 's'} deleted successfully`,
      deletedCount: result.modifiedCount || 0,
    };
  }
}

module.exports = new HappyClientService();
