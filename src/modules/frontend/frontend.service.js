const mongoose = require('mongoose');
const Frontend = require('./frontend.model');

class FrontendService {
  async getAll(query = {}) {
    const filter = {};
    if (query.status && query.status !== 'all') {
      filter.status = query.status;
    }
    return await Frontend.find(filter).sort({ order: 1, name: 1 }).lean();
  }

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
