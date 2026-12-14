const mongoose = require('mongoose');

const menuSectionSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      required: [true, 'Please add a category ID'],
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Please add a section title'],
      trim: true,
      index: true,
    },
    order: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
      index: true,
    },
  },
  {
    versionKey: false,
    collection: 'menu_sections',
  }
);

menuSectionSchema.index({ categoryId: 1, status: 1 });


module.exports = mongoose.model('MenuSection', menuSectionSchema, 'menu_sections');
