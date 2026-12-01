const mongoose = require('mongoose');

const frontendSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: [true, 'Frontend key is required'],
      unique: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Frontend name is required'],
      trim: true,
    },
    tagline: {
      type: String,
      trim: true,
      default: '',
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    previewAccent: {
      type: String,
      trim: true,
      default: '#8b6f4e',
    },
    previewBg: {
      type: String,
      trim: true,
      default: '#fbf9f5',
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
      index: true,
    },
    order: {
      type: Number,
      default: 0,
    },
  },
  {
    versionKey: false,
    collection: 'frontends',
  }
);

module.exports = mongoose.model('Frontend', frontendSchema, 'frontends');
