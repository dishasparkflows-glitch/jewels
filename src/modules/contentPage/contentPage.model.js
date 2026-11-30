const mongoose = require('mongoose');

const seoSchema = new mongoose.Schema(
  {
    metaTitle: { type: String, trim: true, default: '' },
    metaDescription: { type: String, trim: true, default: '' },
    keywords: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const contentPageSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Please provide a page title'],
      trim: true,
      index: true,
    },
    slug: {
      type: String,
      required: [true, 'Please provide a page slug'],
      trim: true,
      unique: true,
      lowercase: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['published', 'draft', 'active', 'inactive'],
      default: 'published',
      index: true,
    },
    seo: {
      type: seoSchema,
      default: () => ({}),
    },
    content: {
      type: String,
      default: '',
    },
    order: {
      type: Number,
      default: 0,
    },
  },
  {
    versionKey: false,
    collection: 'content_pages',
  }
);

const ContentPage = mongoose.model('ContentPage', contentPageSchema, 'content_pages');

module.exports = ContentPage;
