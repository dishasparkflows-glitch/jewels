const mongoose = require('mongoose');

const codSequenceSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    uptoAmount: {
      type: Number,
      required: [true, 'Please provide an upto amount'],
      min: [0, 'Amount cannot be negative'],
    },
    chargeType: {
      type: String,
      enum: {
        values: ['Fixed', 'Percentage'],
        message: '{VALUE} is not a valid charge type',
      },
      default: 'Fixed',
      required: [true, 'Please specify charge type'],
    },
    chargeValue: {
      type: Number,
      required: [true, 'Please provide charge value'],
      min: [0, 'Charge value cannot be negative'],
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
    collection: 'cod_sequences',
  }
);

// Helpful index for COD calculation: find active tier where orderAmount <= uptoAmount
codSequenceSchema.index({ uptoAmount: 1, status: 1 });


module.exports = mongoose.model('CodSequence', codSequenceSchema, 'cod_sequences');
