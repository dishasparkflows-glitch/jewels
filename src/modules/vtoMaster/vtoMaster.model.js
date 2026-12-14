const mongoose = require('mongoose');

const vtoMasterSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    bodyPart: {
      type: String,
      enum: {
        values: ['hand', 'neck', 'ear', 'wrist'],
        message: '{VALUE} is not a valid body part. Must be hand, neck, ear, or wrist',
      },
      required: [true, 'Please specify body part'],
      unique: true,
      index: true,
    },
    lightImage: {
      url: {
        type: String,
        default: '',
      },
      key: {
        type: String,
        default: '',
      },
    },
    darkImage: {
      url: {
        type: String,
        default: '',
      },
      key: {
        type: String,
        default: '',
      },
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
    collection: 'vto_masters',
  }
);




module.exports = mongoose.model('VTOMaster', vtoMasterSchema, 'vto_masters');
