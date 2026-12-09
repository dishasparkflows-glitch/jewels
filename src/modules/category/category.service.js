const Category = require('./category.model');
const { escapeRegex } = require('../../utils/string');
const MenuSection = require('../menuSection/menuSection.model');
const MenuItem = require('../menuItem/menuItem.model');
const ApiError = require('../../utils/ApiError');
const { assertNotReferenced } = require('../../utils/referenceCheck');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

const id = (value) => String(value?._id || value);
const active = (row) => row.status === 'active' && !row.meta?.deletedAt;
const ordered = (rows) =>
  [...rows].sort((a, b) => {
    const diff = (Number(a.order) || 0) - (Number(b.order) || 0);
    if (diff !== 0) return diff;
    return String(a.name || a.title || '').localeCompare(String(b.name || b.title || ''));
  });

function buildNavigation(categories, sections, items) {
  return ordered(categories.filter(active)).map((category) => ({
    _id: category._id,
    name: category.name,
    slug: category.slug,
    icon: { url: category.icon?.url || '' },
    banner: { url: category.banner?.url || '' },
    order: Number(category.order) || 0,
    promoBanners: ordered(category.promoBanners || []).map((banner) => ({
      _id: banner._id,
      title: banner.title || '',
      image: { url: banner.image?.url || '' },
    })),
    menuSections: ordered(
      sections.filter((section) => active(section) && id(section.categoryId) === id(category))
    ).map((section) => ({
      _id: section._id,
      name: section.title,
      menuItems: ordered(
        items.filter((item) => active(item) && id(item.menuSectionId) === id(section))
      ).map((item) => ({
        _id: item._id,
        name: item.title,
        icon: { url: item.icon?.url || '' },
      })),
    })),
  }));
}

function normalizeSizeChart(data) {
  if (!data || data.sizeChart === undefined) return;
  if (typeof data.sizeChart === 'string') {
    const url = data.sizeChart.trim();
    let key = data.sizeChartKey || '';
    if (!key && url) {
      const match = url.match(/categories\/[^\s?#]+/);
      if (match) key = match[0];
    }
    data.sizeChart = { url, key };
  } else if (data.sizeChart && typeof data.sizeChart === 'object') {
    const url = (data.sizeChart.url || '').trim();
    let key = (data.sizeChart.key || data.sizeChartKey || '').trim();
    if (!key && url) {
      const match = url.match(/categories\/[^\s?#]+/);
      if (match) key = match[0];
    }
    data.sizeChart = { url, key };
  }
  delete data.sizeChartKey;
}

function sanitizePromoBanners(promoBanners, { includeKey = true } = {}) {
  if (!Array.isArray(promoBanners)) return [];
  return promoBanners.map((pb) => ({
    _id: pb._id,
    title: pb.title || '',
    image: {
      url: pb.image?.url || '',
      ...(includeKey && pb.image?.key ? { key: pb.image.key } : {}),
    },
    order: pb.order !== undefined && pb.order !== null ? Number(pb.order) : 0,
  }));
}

function sanitizeSizingConfig(raw) {
  if (raw === undefined) return undefined;
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      sizeType: String(item.sizeType || '').trim(),
      isScalable: Boolean(item.isScalable),
      sizeLabel: String(item.sizeLabel || 'Size').trim() || 'Size',
      baseSize: Number(item.baseSize ?? 7.0),
      stepSize: Number(item.stepSize ?? 1.0) || 1.0,
      percentPerStep: Number(item.percentPerStep ?? 2.5),
    }));
}

class CategoryService {
  // ------------------------------- create category ----------------------------
  async create(data) {
    normalizeSizeChart(data);
    if (data.sizingConfig !== undefined) {
      data.sizingConfig = sanitizeSizingConfig(data.sizingConfig);
    }
    if (data.order === undefined || data.order === null || data.order === '') {
      const lastCat = await Category.findOne({ 'meta.deletedAt': null })
        .sort({ order: -1 })
        .select('order')
        .lean();
      data.order = (Number(lastCat?.order) || 0) + 1;
    } else {
      data.order = Number(data.order) || 0;
    }
    return await Category.create(data);
  }

  // ------------------------------- get one category ----------------------------
  async getOne(id) {
    const item = await Category.findOne({ _id: id });
    if (!item) {
      throw new ApiError(404, 'Category not found');
    }
    const doc = item.toObject ? item.toObject() : item;
    if (doc.promoBanners) {
      doc.promoBanners = sanitizePromoBanners(doc.promoBanners);
    }
    return doc;
  }

  // ------------------------------- get all categories ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };


    if (queryParams.status) {
      filter.status = queryParams.status;
    }
    if (queryParams.search) {
      filter.name = new RegExp(escapeRegex(queryParams.search.trim()), 'i');
    }

    let sort = { order: 1, name: 1 };
    if (queryParams.sortBy) {
      const order = queryParams.sortOrder === 'desc' || queryParams.sortOrder === '-1' ? -1 : 1;
      sort = { [queryParams.sortBy]: order };
    }

    const [items, total, lastOrderDoc] = await Promise.all([
      Category.find(filter)
        .collation({ locale: 'en', strength: 2 })
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      Category.countDocuments(filter),
      Category.findOne({ 'meta.deletedAt': null }).sort({ order: -1 }).select('order').lean(),
    ]);

    items.forEach((cat) => {
      if (cat.promoBanners) {
        cat.promoBanners = sanitizePromoBanners(cat.promoBanners);
      }
    });

    const pagination = {
      ...getPaginationMeta(total, page, limit),
      maxOrder: Number(lastOrderDoc?.order) || 0,
    };

    return { items, pagination };
  }

  // ------------------------------- get category lookup ----------------------------
  async getLookup(queryParams = {}) {
    const filter = { 'meta.deletedAt': null };
    if (queryParams.status) {
      filter.status = queryParams.status;
    }
    if (queryParams.type) {
      filter.type = queryParams.type;
    }

    const categories = await Category.find(filter)
      .select('_id name status icon.url banner.url type slug sizingConfig order promoBanners')
      .collation({ locale: 'en', strength: 2 })
      .sort({ order: 1, name: 1 })
      .lean();

    return categories.map((cat) => {
      if (cat.promoBanners) {
        cat.promoBanners = sanitizePromoBanners(cat.promoBanners, { includeKey: false });
      }
      return cat;
    });
  }

  // ------------------------------- update category ----------------------------
  async update(id, data) {
    normalizeSizeChart(data);
    if (data.sizingConfig !== undefined) {
      data.sizingConfig = sanitizeSizingConfig(data.sizingConfig);
    }
    if (data.order !== undefined) data.order = Number(data.order) || 0;
    const item = await Category.findOneAndUpdate(
      { _id: id },
      { $set: data },
      { returnDocument: 'after', runValidators: true }
    );

    if (!item) {
      throw new ApiError(404, 'Category not found');
    }

    return item;
  }

  // ------------------------------- delete category ----------------------------
  async delete(id) {
    await assertNotReferenced('Category', id, 'Category');
    const item = await Category.findOneAndUpdate(
      { _id: id },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );

    if (!item) {
      throw new ApiError(404, 'Category not found');
    }

    return { message: 'Category deleted successfully', id };
  }

  // ------------------------------- get storefront navigation ----------------------------
  async getNavigation() {
    const categories = await Category.find({ status: 'active', 'meta.deletedAt': null })
      .select('_id name slug icon.url banner.url promoBanners status meta.deletedAt order')
      .sort({ order: 1, name: 1, _id: 1 })
      .lean();

    const sections = await MenuSection.find({
      categoryId: { $in: categories.map((category) => category._id) },
      status: 'active',
      'meta.deletedAt': null,
    })
      .select('_id categoryId title order status')
      .sort({ order: 1, _id: 1 })
      .lean();

    const items = await MenuItem.find({
      menuSectionId: { $in: sections.map((section) => section._id) },
      status: 'active',
      'meta.deletedAt': null,
    })
      .select('_id menuSectionId title icon.url order status')
      .sort({ order: 1, _id: 1 })
      .lean();

    return buildNavigation(categories, sections, items);
  }

  buildNavigation(categories, sections, items) {
    return buildNavigation(categories, sections, items);
  }
}

module.exports = new CategoryService();
module.exports.buildNavigation = buildNavigation;
