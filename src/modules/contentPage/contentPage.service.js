const ContentPage = require('./contentPage.model');
const ApiError = require('../../utils/ApiError');

class ContentPageService {
  _normalizeSlug(slug, title) {
    const raw = slug || title || '';
    return raw
      .toLowerCase()
      .trim()
      .replace(/^\/+|\/+$/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  _normalizeFaqs(faqs) {
    if (!Array.isArray(faqs)) return undefined;
    return faqs
      .map((item) => ({
        title: String(item?.title || '').trim(),
        question: String(item?.question || '').trim(),
        answer: String(item?.answer || '').trim(),
      }))
      .filter((item) => item.question && item.answer);
  }

  _normalizeCertificates(certificates) {
    if (!Array.isArray(certificates)) return undefined;
    return certificates
      .map((item) => {
        const url = String(item?.url || '').trim();
        if (!url) return null;
        const name = String(item?.name || item?.fileName || '').trim() || url.split('/').pop()?.split('?')[0] || '';
        const title = String(item?.title || '').trim();

        return {
          ...(item?._id ? { _id: item._id } : {}),
          url,
          name,
          title,
        };
      })
      .filter(Boolean);
  }

  // ------------------------------- get all content pages ----------------------------
  async getAll(query = {}) {
    const filter = {};
    if (query.search) {
      const searchRegex = new RegExp(query.search.trim(), 'i');
      filter.$or = [
        { title: searchRegex },
        { slug: searchRegex },
        { 'seo.metaTitle': searchRegex },
        { 'seo.keywords': searchRegex },
      ];
    }
    if (query.status && query.status !== 'all') {
      filter.status = query.status;
    }

    return await ContentPage.find(filter).sort({ order: 1, 'meta.updatedAt': -1 }).lean();
  }

  // ------------------------------- get public content pages ----------------------------
  async getPublic(query = {}) {
    const filter = { status: { $in: ['published', 'active'] } };
    if (query.search) {
      const searchRegex = new RegExp(query.search.trim(), 'i');
      filter.$or = [
        { title: searchRegex },
        { slug: searchRegex },
        { 'seo.metaTitle': searchRegex },
        { 'seo.keywords': searchRegex },
      ];
    }
    return await ContentPage.find(filter)
      .select('-meta')
      .sort({ order: 1, 'meta.updatedAt': -1 })
      .lean();
  }

  // ------------------------------- get single content page ----------------------------
  async getOne(id) {
    const page = await ContentPage.findById(id).lean();
    if (!page) {
      throw new ApiError(404, 'Content page not found');
    }
    return page;
  }

  // ------------------------------- get content page by slug ----------------------------
  async getBySlug(rawSlug) {
    const slug = this._normalizeSlug(rawSlug);
    const page = await ContentPage.findOne({
      slug,
      status: { $in: ['published', 'active'] },
    })
      .select('-meta')
      .lean();

    if (!page) {
      throw new ApiError(404, `Page with slug '${slug}' not found`);
    }
    return page;
  }

  // ------------------------------- create content page ----------------------------
  async create(data) {
    const payload = { ...data };
    payload.slug = this._normalizeSlug(payload.slug, payload.title);

    if (payload.faqs !== undefined) {
      payload.faqs = this._normalizeFaqs(payload.faqs) || [];
    }
    const rawCerts = payload.certificates !== undefined ? payload.certificates : payload.documents;
    if (rawCerts !== undefined) {
      payload.certificates = this._normalizeCertificates(rawCerts) || [];
      delete payload.documents;
    }

    if (!payload.slug) {
      throw new ApiError(400, 'Please provide a valid page title or URL slug');
    }

    // Check slug uniqueness
    const existing = await ContentPage.findOne({ slug: payload.slug });
    if (existing) {
      throw new ApiError(400, `A page with URL slug '/${payload.slug}' already exists`);
    }

    return await ContentPage.create(payload);
  }

  // ------------------------------- update content page ----------------------------
  async update(id, data) {
    const page = await ContentPage.findById(id);
    if (!page) {
      throw new ApiError(404, 'Content page not found');
    }

    const payload = { ...data };
    if (payload.faqs !== undefined) {
      payload.faqs = this._normalizeFaqs(payload.faqs) || [];
    }
    const rawCerts = payload.certificates !== undefined ? payload.certificates : payload.documents;
    if (rawCerts !== undefined) {
      payload.certificates = this._normalizeCertificates(rawCerts) || [];
      delete payload.documents;
    }
    if (payload.slug) {
      payload.slug = this._normalizeSlug(payload.slug, payload.title);
      // Check duplicate slug if slug changed
      if (payload.slug !== page.slug) {
        const existing = await ContentPage.findOne({ slug: payload.slug, _id: { $ne: id } });
        if (existing) {
          throw new ApiError(400, `A page with URL slug '/${payload.slug}' already exists`);
        }
      }
    }

    Object.assign(page, payload);
    await page.save();
    return page;
  }

  // ------------------------------- delete content page ----------------------------
  async delete(id) {
    const page = await ContentPage.findByIdAndDelete(id);
    if (!page) {
      throw new ApiError(404, 'Content page not found');
    }
    return { id, message: 'Content page deleted successfully' };
  }

  // ------------------------------- bulk delete content pages ----------------------------
  async bulkDelete(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please provide an array of page IDs to delete');
    }

    const result = await ContentPage.deleteMany({ _id: { $in: ids } });

    return {
      message: `${result.deletedCount} content page(s) deleted successfully`,
      deletedCount: result.deletedCount,
      ids,
    };
  }
}

module.exports = new ContentPageService();
