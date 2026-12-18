const mongoose = require('mongoose');
const { encryptDatabaseUrl } = require('../../utils/encryption');

const tenantSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Tenant / client name is required'],
      unique: true,
      trim: true,
      index: true,
    },
    databaseUrl: {
      type: String,
      required: [true, 'Database URL is required'],
      trim: true,
    },
    websiteUrl: {
      type: String,
      trim: true,
      default: '',
    },
    allowedModules: {
      type: [String],
      default: [],
    },
    selectedFrontend: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Frontend',
      default: null,
    },
    themeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Theme',
      default: null,
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
      index: true,
    },
  },
  {
    versionKey: false,
    collection: 'tenants',
  }
);

tenantSchema.pre('save', function encryptTenantDatabaseUrl() {
  if (this.isModified('databaseUrl') && this.databaseUrl) {
    this.databaseUrl = encryptDatabaseUrl(this.databaseUrl);
  }
});

module.exports = mongoose.model('Tenant', tenantSchema, 'tenants');
