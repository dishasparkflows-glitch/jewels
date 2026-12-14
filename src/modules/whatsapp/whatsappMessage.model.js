const mongoose = require('mongoose');

const templateContentSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      default: '',
    },
    language: {
      type: String,
      default: 'en_US',
      trim: true,
    },
    variables: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    parameters: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    expectedParameterCount: {
      type: Number,
      default: 0,
    },
    actualParameterCount: {
      type: Number,
      default: 0,
    },
    renderedPreview: {
      type: String,
      default: '',
    },
  },
  { _id: false }
);

const contentSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['text', 'template', 'image', 'video', 'document', 'audio'],
      default: 'text',
    },
    text: {
      type: String,
      default: '',
    },
    template: {
      type: templateContentSchema,
      default: null,
    },
  },
  { _id: false }
);

const messageErrorSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      trim: true,
      default: '',
    },
    message: {
      type: String,
      trim: true,
      default: '',
    },
    failureReason: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { _id: false }
);

const whatsAppMessageSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    integration: {
      tokenId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'IntegrationToken',
        default: null,
      },
      provider: {
        type: String,
        required: true,
        default: 'connectwhats',
        trim: true,
      },
    },
    recipient: {
      customerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null,
        index: true,
      },
      phone: {
        type: String,
        required: true,
        trim: true,
        index: true,
      },
      name: {
        type: String,
        trim: true,
        default: '',
      },
    },
    sender: {
      phone: {
        type: String,
        trim: true,
        default: '',
      },
      name: {
        type: String,
        trim: true,
        default: '',
      },
    },
    content: {
      type: contentSchema,
      default: () => ({ type: 'text', text: '', template: null }),
    },
    delivery: {
      status: {
        type: String,
        enum: ['queued', 'sent', 'delivered', 'read', 'failed'],
        default: 'queued',
        index: true,
      },
      externalMessageId: {
        type: String,
        trim: true,
        index: true,
      },
      providerMessageId: {
        type: String,
        trim: true,
      },
      sentAt: { type: Date },
      deliveredAt: { type: Date },
      readAt: { type: Date },
      failedAt: { type: Date },
    },
    error: {
      type: messageErrorSchema,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'whatsapp_messages',
  }
);

whatsAppMessageSchema.index({ createdAt: -1 });
whatsAppMessageSchema.index({ 'integration.provider': 1, 'recipient.phone': 1, 'delivery.status': 1 });

module.exports = mongoose.model('WhatsAppMessage', whatsAppMessageSchema, 'whatsapp_messages');
