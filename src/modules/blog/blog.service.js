const mongoose = require('mongoose');
const { escapeRegex } = require('../../utils/string');
const Blog = require('./blog.model');
const BlogCategory = require('../blogCategory/blogCategory.model');
const ApiError = require('../../utils/ApiError');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');

class BlogService {
    // ------------------------------- create blog post ----------------------------
  async create(data) {
    if (data.basicInfo?.slug) {
      const existing = await Blog.findOne({
        'basicInfo.slug': data.basicInfo.slug,
        'meta.deletedAt': null,
      });

      if (existing) {
        data.basicInfo.slug = `${data.basicInfo.slug}-${Date.now().toString().slice(-4)}`;
      }
    }

    const item = await Blog.create(data);
    return await Blog.findById(item._id).populate('blogCategory', 'name slug').lean();
  }

    // ------------------------------- get single blog post ----------------------------
  async getOne(id) {
    const item = await Blog.findOne({ _id: id, 'meta.deletedAt': null })
      .populate('blogCategory', 'name slug')
      .lean();
    if (!item) {
      throw new ApiError(404, 'Blog post not found');
    }
    return item;
  }

    // ------------------------------- get blog post by slug ----------------------------
  async getBySlug(slug) {
    const item = await Blog.findOneAndUpdate(
      { 'basicInfo.slug': slug, 'meta.deletedAt': null, status: 'active' },
      { $inc: { 'basicInfo.views': 1 } },
      { returnDocument: 'after' }
    )
      .populate('blogCategory', 'name slug')
      .select('-meta -image.key')
      .lean();

    if (!item) {
      throw new ApiError(404, 'Blog post not found');
    }
    return item;
  }

    // ------------------------------- get all blog posts ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status) {
      filter.status = queryParams.status;
    }

    const rawCategory = queryParams.blogCategory || queryParams.category;
    if (rawCategory && rawCategory !== 'all' && rawCategory !== 'undefined' && rawCategory !== 'null') {
      const trimmedCategory = String(rawCategory).trim();
      if (
        mongoose.Types.ObjectId.isValid(trimmedCategory) &&
        String(new mongoose.Types.ObjectId(trimmedCategory)) === trimmedCategory
      ) {
        filter.blogCategory = new mongoose.Types.ObjectId(trimmedCategory);
      } else {
        const catDoc = await BlogCategory.findOne({
          $or: [
            { slug: trimmedCategory.toLowerCase() },
            { name: { $regex: new RegExp(`^${trimmedCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } },
          ],
          'meta.deletedAt': null,
        }).select('_id');

        if (catDoc) {
          filter.blogCategory = catDoc._id;
        } else {
          filter.blogCategory = new mongoose.Types.ObjectId();
        }
      }
    }

    if (queryParams.search) {
      const searchRegex = new RegExp(escapeRegex(queryParams.search.trim()), 'i');
      filter.$or = [
        { 'basicInfo.title': searchRegex },
        { 'basicInfo.slug': searchRegex },
        { 'basicInfo.shortDescription': searchRegex },
        { 'basicInfo.description': searchRegex },
      ];
    }

    const listQuery = Blog.find(filter)
      .populate('blogCategory', 'name slug')
      .sort({ 'meta.createdAt': -1 })
      .skip(skip)
      .limit(limit);
    if (queryParams.status === 'active') {
      listQuery.select('-meta -image.key');
    }

    const [items, total, totalAll, publishedCount, draftCount] = await Promise.all([
      listQuery.lean(),
      Blog.countDocuments(filter),
      Blog.countDocuments({ 'meta.deletedAt': null }),
      Blog.countDocuments({ 'meta.deletedAt': null, status: 'active' }),
      Blog.countDocuments({ 'meta.deletedAt': null, status: 'inactive' }),
    ]);

    return {
      items,
      pagination: getPaginationMeta(total, page, limit),
      facets: {
        total: totalAll,
        published: publishedCount,
        draft: draftCount,
      },
    };
  }

    // ------------------------------- get recent blog posts ----------------------------
  async getRecent(limit = 4) {
    const count = parseInt(limit, 10) || 4;
    return await Blog.find({ 'meta.deletedAt': null, status: 'active' })
      .populate('blogCategory', 'name slug')
      .select('-meta -image.key')
      .sort({ 'meta.createdAt': -1 })
      .limit(count)
      .lean();
  }

    // ------------------------------- update blog post ----------------------------
  async update(id, data) {
    if (data.basicInfo?.slug) {
      const duplicate = await Blog.findOne({
        _id: { $ne: id },
        'basicInfo.slug': data.basicInfo.slug,
        'meta.deletedAt': null,
      });
      if (duplicate) {
        data.basicInfo.slug = `${data.basicInfo.slug}-${Date.now().toString().slice(-4)}`;
      }
    }

    const updateDoc = { ...data };
    if (updateDoc.basicInfo && typeof updateDoc.basicInfo === 'object') {
      const basicInfoObj = updateDoc.basicInfo;
      delete updateDoc.basicInfo;
      Object.entries(basicInfoObj).forEach(([key, val]) => {
        if (val !== undefined) {
          updateDoc[`basicInfo.${key}`] = val;
        }
      });
    }

    const item = await Blog.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: updateDoc },
      { returnDocument: 'after', runValidators: true }
    )
      .populate('blogCategory', 'name slug')
      .lean();

    if (!item) {
      throw new ApiError(404, 'Blog post not found');
    }

    return item;
  }

    // ------------------------------- delete blog post ----------------------------
  async delete(id) {
    const item = await Blog.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );

    if (!item) {
      throw new ApiError(404, 'Blog post not found');
    }

    return { message: 'Blog post deleted successfully', id };
  }

  // ------------------------------- bulk delete blog posts ----------------------------
  async bulkDelete(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please provide an array of blog IDs to delete');
    }

    const result = await Blog.updateMany(
      { _id: { $in: ids } },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } }
    );

    return {
      message: `${result.modifiedCount} blog article(s) deleted successfully`,
      deletedCount: result.modifiedCount,
      ids,
    };
  }
}

module.exports = new BlogService();
