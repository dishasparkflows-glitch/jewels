const mongoose = require('mongoose');
const CodSequence = require('./codSequence.model');
const ApiError = require('../../utils/ApiError');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

class CodSequenceService {
  // ------------------------------- create cod sequence ----------------------------
  async create(data) {
    return await CodSequence.create(data);
  }

  // ------------------------------- get one cod sequence ----------------------------
  async getOne(id) {
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid COD sequence tier ID');
    }
    const item = await CodSequence.findOne({ _id: id });
    if (!item) {
      throw new ApiError(404, 'COD sequence tier not found');
    }
    return item;
  }

  // ------------------------------- get all cod sequences ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = {};

    if (queryParams.status) {
      filter.status = queryParams.status;
    }

    if (queryParams.search) {
      const amount = Number(queryParams.search);
      if (!isNaN(amount)) {
        filter.uptoAmount = amount;
      }
    }

    const [items, total] = await Promise.all([
      CodSequence.find(filter)
        .sort({ uptoAmount: 1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      CodSequence.countDocuments(filter),
    ]);

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- get cod sequence lookup ----------------------------
  async getLookup() {
    const filter = { status: 'active' };
    return await CodSequence.find(filter)
      .sort({ uptoAmount: 1 })
      .select('_id uptoAmount chargeType chargeValue status')
      .lean();
  }

  async calculateFee(orderAmount) {
    const amount = Number(orderAmount);
    if (isNaN(amount) || amount < 0) {
      throw new ApiError(400, 'Invalid order amount');
    }

    // Find the lowest tier where uptoAmount >= orderAmount
    const tier = await CodSequence.findOne({
      status: 'active',
      uptoAmount: { $gte: amount },
    }).sort({ uptoAmount: 1 });

    if (!tier) {
      return {
        isAvailable: false,
        charge: 0,
        message: 'COD is not available for this amount',
      };
    }

    let charge = 0;
    if (tier.chargeType === 'Percentage') {
      charge = (amount * tier.chargeValue) / 100;
    } else {
      charge = tier.chargeValue;
    }

    return {
      isAvailable: true,
      chargeType: tier.chargeType,
      chargeValue: tier.chargeValue,
      calculatedCharge: Math.round(charge * 100) / 100,
      tierId: tier._id,
    };
  }

  // ------------------------------- update cod sequence ----------------------------
  async update(id, data) {
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid COD sequence tier ID');
    }
    const item = await CodSequence.findOneAndUpdate(
      { _id: id },
      { $set: data },
      { returnDocument: 'after', runValidators: true }
    );

    if (!item) {
      throw new ApiError(404, 'COD sequence tier not found');
    }

    return item;
  }

  // ------------------------------- bulk delete cod sequences ----------------------------
  async bulkDelete(ids = []) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'ids array is required for bulk delete');
    }
    const validIds = ids.filter((id) => mongoose.isValidObjectId(id));
    if (validIds.length === 0) {
      throw new ApiError(400, 'No valid COD sequence tier IDs provided');
    }
    const result = await CodSequence.deleteMany({ _id: { $in: validIds } });
    return {
      message: `${result.deletedCount || 0} COD sequence tier(s) deleted successfully`,
      deletedCount: result.deletedCount || 0,
      ids: validIds,
    };
  }

  // ------------------------------- delete cod sequence ----------------------------
  async delete(id) {
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid COD sequence tier ID');
    }
    const item = await CodSequence.findOneAndDelete({ _id: id });

    if (!item) {
      throw new ApiError(404, 'COD sequence tier not found');
    }

    return { message: 'COD sequence tier deleted successfully', id };
  }
}

module.exports = new CodSequenceService();
