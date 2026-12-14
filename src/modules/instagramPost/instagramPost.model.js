const mongoose = require('mongoose');

const instagramPostSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    url: {
      type: String,
      required: [true, 'Please provide Instagram post URL'],
      trim: true,
      unique: true,
      index: true,
    },
    title: {
      type: String,
      trim: true,
      default: '',
    },
    order: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ['draft', 'approved'],
      default: 'approved',
      index: true,
    },
  },
  {
    versionKey: false,
    collection: 'instagram_posts',
  }
);


module.exports = mongoose.model('InstagramPost', instagramPostSchema, 'instagram_posts');
