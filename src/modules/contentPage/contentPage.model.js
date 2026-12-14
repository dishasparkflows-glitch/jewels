const mongoose = require('mongoose');

const seoSchema = new mongoose.Schema(
  {
    metaTitle: { type: String, trim: true, default: '' },
    metaDescription: { type: String, trim: true, default: '' },
    keywords: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const faqItemSchema = new mongoose.Schema(
  {
    title: { type: String, trim: true, default: '' },
    question: { type: String, trim: true, required: true },
    answer: { type: String, trim: true, required: true },
  },
  { _id: false }
);

const certificateItemSchema = new mongoose.Schema({
  url: { type: String, trim: true, required: true },
  name: { type: String, trim: true, default: '' },
  title: { type: String, trim: true, default: '' },
});

const contentPageSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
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
    faqs: {
      type: [faqItemSchema],
      default: [],
    },
    certificates: {
      type: [certificateItemSchema],
      default: [],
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
