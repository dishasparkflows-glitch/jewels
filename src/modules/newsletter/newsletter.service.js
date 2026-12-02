const Newsletter = require('./newsletter.model');
const Setting = require('../setting/setting.model');
const Coupon = require('../coupon/coupon.model');
const ApiError = require('../../utils/ApiError');
const { escapeRegex } = require('../../utils/string');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function normalizePhoneNumber(raw) {
  return String(raw || '').replace(/\D/g, '');
}

function normalizeCountryCode(raw) {
  const digits = String(raw || '91').replace(/\D/g, '');
  return digits || '91';
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

class NewsletterService {
  // ------------------------------- build filter ----------------------------
  buildFilter(queryParams = {}) {
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status && ['subscribed', 'unsubscribed'].includes(queryParams.status)) {
      filter.status = queryParams.status;
    }

    if (queryParams.source) {
      filter.source = String(queryParams.source).trim();
    }

    if (queryParams.startDate || queryParams.endDate) {
      filter.subscribedAt = {};
      if (queryParams.startDate) filter.subscribedAt.$gte = new Date(queryParams.startDate);
      if (queryParams.endDate) filter.subscribedAt.$lte = new Date(queryParams.endDate);
    }

    if (queryParams.search && String(queryParams.search).trim()) {
      const reg = new RegExp(escapeRegex(String(queryParams.search).trim()), 'i');
      filter.$or = [
        { email: reg },
        { name: reg },
        { 'whatsapp.number': reg },
        { welcomeCouponCode: reg },
      ];
    }

    return filter;
  }

  // ------------------------------- resolve welcome coupon ----------------------------
  async resolveWelcomeCoupon() {
    try {
      const setting = await Setting.findOne({ 'meta.deletedAt': null })
        .select('newsletter')
        .lean();

      const cfg = setting?.newsletter;
      if (!cfg?.enableWelcomeCoupon || !cfg?.welcomeCouponCode) {
        return null;
      }

      const now = new Date();
      const coupon = await Coupon.findOne({
        'coupon.code': String(cfg.welcomeCouponCode).trim().toUpperCase(),
        status: 'active',
        'meta.deletedAt': null,
      }).lean();

      if (!coupon) return null;
      if (coupon.validity?.startDate && new Date(coupon.validity.startDate) > now) return null;
      if (coupon.validity?.endDate && new Date(coupon.validity.endDate) < now) return null;

      return {
        code: coupon.coupon.code,
        description: coupon.coupon.description || '',
        discountType: coupon.discount?.type || 'Percentage',
        discountValue: coupon.discount?.value || 0,
        minimumOrderAmount: coupon.discount?.minimumOrderAmount || 0,
      };
    } catch {
      return null;
    }
  }

  // ------------------------------- public subscribe ----------------------------
  async subscribe(data = {}) {
    const email = normalizeEmail(data.email);
    const rawWa = typeof data.whatsapp === 'object' ? data.whatsapp?.number : data.whatsapp;
    const whatsappNumber = normalizePhoneNumber(rawWa || data.phone || data.mobile);
    const countryCode = normalizeCountryCode(
      typeof data.whatsapp === 'object' ? data.whatsapp?.countryCode : data.countryCode
    );

    if (!email && !whatsappNumber) {
      throw new ApiError(400, 'Please provide an email address or WhatsApp number');
    }

    if (email && !EMAIL_REGEX.test(email)) {
      throw new ApiError(400, 'Please provide a valid email address');
    }

    if (whatsappNumber && (whatsappNumber.length < 7 || whatsappNumber.length > 15)) {
      throw new ApiError(400, 'Please provide a valid WhatsApp number');
    }

    const subscriberKey = email ? `email:${email}` : `wa:${countryCode}${whatsappNumber}`;

    const existingQuery = [{ subscriberKey }];
    if (email) existingQuery.push({ email });
    if (whatsappNumber) existingQuery.push({ 'whatsapp.number': whatsappNumber });

    const existing = await Newsletter.findOne({
      $or: existingQuery,
    });

    const welcomeCoupon = await this.resolveWelcomeCoupon();

    if (existing) {
      if (!existing.meta?.deletedAt && existing.status === 'subscribed') {
        // Merge newly supplied channel if missing
        let modified = false;
        if (whatsappNumber && !existing.whatsapp?.number) {
          existing.whatsapp = { countryCode, number: whatsappNumber };
          modified = true;
        }
        if (email && !existing.email) {
          existing.email = email;
          modified = true;
        }
        if (modified) await existing.save();

        return {
          subscriber: existing.toObject(),
          alreadySubscribed: true,
          welcomeCoupon:
            welcomeCoupon ||
            (existing.welcomeCouponCode ? { code: existing.welcomeCouponCode } : null),
          message: 'You are already subscribed to our updates',
        };
      }

      // Reactivate previously unsubscribed or soft-deleted subscriber
      existing.status = 'subscribed';
      existing.subscribedAt = new Date();
      existing.unsubscribedAt = null;
      existing.meta = { ...(existing.meta || {}), deletedAt: null };
      if (email) existing.email = email;
      if (whatsappNumber) existing.whatsapp = { countryCode, number: whatsappNumber };
      if (data.name) existing.name = String(data.name).trim();
      if (data.source) existing.source = data.source;
      if (welcomeCoupon?.code && !existing.welcomeCouponCode) {
        existing.welcomeCouponCode = welcomeCoupon.code;
      }
      await existing.save();

      return {
        subscriber: existing.toObject(),
        alreadySubscribed: false,
        resubscribed: true,
        welcomeCoupon:
          welcomeCoupon ||
          (existing.welcomeCouponCode ? { code: existing.welcomeCouponCode } : null),
        message: 'Welcome back! Your newsletter subscription is active again',
      };
    }

    const requestedStatus = ['subscribed', 'unsubscribed'].includes(data.status)
      ? data.status
      : 'subscribed';
    const customCoupon = String(data.welcomeCouponCode || '').trim().toUpperCase();

    const created = await Newsletter.create({
      subscriberKey,
      email,
      whatsapp: {
        countryCode,
        number: whatsappNumber,
      },
      name: String(data.name || '').trim(),
      source: data.source || 'footer',
      welcomeCouponCode: customCoupon || welcomeCoupon?.code || '',
      status: requestedStatus,
      subscribedAt: new Date(),
      unsubscribedAt: requestedStatus === 'unsubscribed' ? new Date() : null,
    });

    return {
      subscriber: created.toObject(),
      alreadySubscribed: false,
      welcomeCoupon,
      message: welcomeCoupon?.code
        ? `Subscribed successfully! Use code ${welcomeCoupon.code} for your welcome offer.`
        : 'Subscribed to our newsletter successfully',
    };
  }

  // ------------------------------- public unsubscribe ----------------------------
  async unsubscribe(data = {}) {
    const email = normalizeEmail(data.email);
    const rawWa = typeof data.whatsapp === 'object' ? data.whatsapp?.number : data.whatsapp;
    const whatsappNumber = normalizePhoneNumber(rawWa || data.phone || data.mobile);

    if (!email && !whatsappNumber) {
      throw new ApiError(400, 'Please provide an email address or WhatsApp number to unsubscribe');
    }

    const orClauses = [];
    if (email) orClauses.push({ email });
    if (whatsappNumber) orClauses.push({ 'whatsapp.number': whatsappNumber });

    const subscriber = await Newsletter.findOneAndUpdate(
      { $or: orClauses, 'meta.deletedAt': null },
      { $set: { status: 'unsubscribed', unsubscribedAt: new Date() } },
      { returnDocument: 'after' }
    );

    if (!subscriber) {
      throw new ApiError(404, 'No active subscription found for the provided details');
    }

    return {
      subscriber: subscriber.toObject(),
      message: 'You have been unsubscribed successfully',
    };
  }

  // ------------------------------- admin get all ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = this.buildFilter(queryParams);

    const [items, total] = await Promise.all([
      Newsletter.find(filter)
        .sort({ subscribedAt: -1, 'meta.createdAt': -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Newsletter.countDocuments(filter),
    ]);

    return {
      items,
      pagination: getPaginationMeta(total, page, limit),
    };
  }

  // ------------------------------- admin stats ----------------------------
  async getStats() {
    const baseFilter = { 'meta.deletedAt': null };
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [total, subscribed, unsubscribed, recent30Days, bySource] = await Promise.all([
      Newsletter.countDocuments(baseFilter),
      Newsletter.countDocuments({ ...baseFilter, status: 'subscribed' }),
      Newsletter.countDocuments({ ...baseFilter, status: 'unsubscribed' }),
      Newsletter.countDocuments({ ...baseFilter, subscribedAt: { $gte: thirtyDaysAgo } }),
      Newsletter.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$source', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
    ]);

    return {
      total,
      subscribed,
      unsubscribed,
      recent30Days,
      bySource: bySource.map((row) => ({ source: row._id || 'footer', count: row.count })),
    };
  }

  // ------------------------------- admin export csv ----------------------------
  async exportCsv(queryParams = {}) {
    const filter = this.buildFilter(queryParams);
    const rows = await Newsletter.find(filter)
      .sort({ subscribedAt: -1, 'meta.createdAt': -1 })
      .lean();

    const headers = [
      'Email',
      'WhatsApp',
      'Name',
      'Status',
      'Source',
      'Welcome Coupon',
      'Subscribed At',
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];

    for (const row of rows) {
      const wa = row.whatsapp?.number
        ? `+${row.whatsapp.countryCode || '91'} ${row.whatsapp.number}`
        : '';
      lines.push(
        [
          row.email || '',
          wa,
          row.name || '',
          row.status || 'subscribed',
          row.source || 'footer',
          row.welcomeCouponCode || '',
          row.subscribedAt ? new Date(row.subscribedAt).toISOString() : '',
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    return '\uFEFF' + lines.join('\r\n');
  }

  // ------------------------------- admin get one ----------------------------
  async getOne(id) {
    const item = await Newsletter.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!item) {
      throw new ApiError(404, 'Newsletter subscriber not found');
    }
    return item;
  }

  // ------------------------------- admin update ----------------------------
  async update(id, data = {}) {
    const existing = await Newsletter.findOne({ _id: id, 'meta.deletedAt': null });
    if (!existing) {
      throw new ApiError(404, 'Newsletter subscriber not found');
    }

    const updateData = {};
    let nextEmail = existing.email || '';
    let nextWa = {
      countryCode: existing.whatsapp?.countryCode || '91',
      number: existing.whatsapp?.number || '',
    };

    if (data.email !== undefined) {
      nextEmail = normalizeEmail(data.email);
      if (nextEmail && !EMAIL_REGEX.test(nextEmail)) {
        throw new ApiError(400, 'Please provide a valid email address');
      }
      updateData.email = nextEmail;
    }

    if (data.whatsapp !== undefined && typeof data.whatsapp === 'object') {
      const nextNum = normalizePhoneNumber(data.whatsapp.number);
      if (nextNum && (nextNum.length < 7 || nextNum.length > 15)) {
        throw new ApiError(400, 'Please provide a valid WhatsApp number');
      }
      nextWa = {
        countryCode: normalizeCountryCode(data.whatsapp.countryCode),
        number: nextNum,
      };
      updateData.whatsapp = nextWa;
    }

    if (!nextEmail && !nextWa.number) {
      throw new ApiError(400, 'Please provide an email address or WhatsApp number');
    }

    if (data.email !== undefined || data.whatsapp !== undefined) {
      updateData.subscriberKey = nextEmail
        ? `email:${nextEmail}`
        : `wa:${nextWa.countryCode}${nextWa.number}`;
    }

    if (data.status && ['subscribed', 'unsubscribed'].includes(data.status)) {
      updateData.status = data.status;
      updateData.unsubscribedAt = data.status === 'unsubscribed' ? new Date() : null;
      if (data.status === 'subscribed') updateData.subscribedAt = new Date();
    }
    if (data.name !== undefined) updateData.name = String(data.name || '').trim();
    if (data.source !== undefined) updateData.source = data.source;
    if (data.welcomeCouponCode !== undefined) {
      updateData.welcomeCouponCode = String(data.welcomeCouponCode || '').trim().toUpperCase();
    }

    const updated = await Newsletter.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: updateData },
      { returnDocument: 'after', runValidators: true }
    ).lean();

    return updated;
  }

  // ------------------------------- admin delete ----------------------------
  async delete(id) {
    const deleted = await Newsletter.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: { 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );

    if (!deleted) {
      throw new ApiError(404, 'Newsletter subscriber not found');
    }

    return { message: 'Subscriber deleted successfully', id };
  }

  // ------------------------------- admin bulk delete ----------------------------
  async bulkDelete(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please provide an array of subscriber IDs to delete');
    }

    const result = await Newsletter.updateMany(
      { _id: { $in: ids }, 'meta.deletedAt': null },
      { $set: { 'meta.deletedAt': new Date() } }
    );

    return {
      message: `${result.modifiedCount || 0} subscriber(s) deleted successfully`,
      deletedCount: result.modifiedCount || 0,
    };
  }
}

module.exports = new NewsletterService();
