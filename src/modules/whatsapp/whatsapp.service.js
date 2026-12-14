const mongoose = require('mongoose');
const WhatsAppMessage = require('./whatsappMessage.model');
const User = require('../user/user.model');
const { escapeRegex } = require('../../utils/string');
const WhatsAppTemplate = require('./whatsappTemplate.model');
const IntegrationToken = require('./integrationToken.model');
const connectWhatsClient = require('./connectWhats.client');
const whatsappTemplateService = require('./whatsappTemplate.service');
const { normalizeUrl, normalizePhoneNumber } = require('./whatsapp.utils');
const { encryptToken } = require('../../utils/encryption');
const { getFormatter } = require('../../utils/templateFormatters');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const ApiError = require('../../utils/ApiError');

const PROVIDER = 'connectwhats';
const ACCOUNT_KEY = 'default';

const { getActiveStoreSetting, getCompanyName } = require('../../utils/brand');
const { NODE_ENV } = require('../../config/constants');

class WhatsAppService {
  // ─── Integration Management ────────────────────────────────────────

    // ------------------------------- connect whatsapp integration ----------------------------
  async connectIntegration(customParams = {}) {
    const envConfig = connectWhatsClient.getEnvConfig();
    const apiKey = customParams.apiKey || envConfig.apiKey;
    const apiUrl = normalizeUrl(customParams.apiUrl || envConfig.apiUrl);
    const phoneNumberId =
      customParams.phoneNumberId ||
      envConfig.phoneNumberId ||
      customParams.instanceId ||
      envConfig.instanceId;
    const phoneNumber = customParams.phoneNumber || envConfig.phoneNumber;
    const instanceId = customParams.instanceId || envConfig.instanceId;
    const wabaId = customParams.wabaId || envConfig.wabaId;

    if (!apiKey) {
      throw new ApiError(400, 'ConnectWhats credentials missing. Please provide API key/token.');
    }

    // 1. Validate connection via test API call
    try {
      const endpoint = phoneNumberId
        ? `/api/v2/whatsapp-business/templates/${phoneNumberId}`
        : '/api/v2/whatsapp-business/templates';
      await connectWhatsClient.makeRequest({
        method: 'GET',
        endpoint,
        token: apiKey,
        baseUrl: apiUrl,
      });
    } catch (err) {
      if (
        NODE_ENV === 'development' &&
        (err.message.includes('ENOTFOUND') || err.message.includes('ECONNREFUSED'))
      ) {
        console.warn('[ConnectWhats] Network unreachable in dev; connection accepted via config.');
      } else if (err.statusCode === 401 || err.statusCode === 403) {
        throw new ApiError(401, 'Invalid ConnectWhats credentials. Authentication failed.');
      }
    }

    // 2. Encrypt and upsert record in DB
    const accessTokenEncrypted = encryptToken(apiKey);
    const metadata = {
      apiUrl,
      phoneNumber,
      phoneNumberId,
      instanceId,
      wabaId,
    };

    const tokenDoc = await IntegrationToken.findOneAndUpdate(
      { provider: PROVIDER, accountKey: ACCOUNT_KEY },
      {
        $set: {
          accessTokenEncrypted,
          status: 'connected',
          metadata,
          lastAuthenticatedAt: new Date(),
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000),
          refreshAfter: new Date(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000),
        },
        $unset: { lastAuthError: 1 },
      },
      { upsert: true, returnDocument: 'after' }
    );

    return {
      provider: PROVIDER,
      status: 'connected',
      phoneNumber,
      phoneNumberId,
      wabaId,
      instanceId,
      lastAuthenticatedAt: tokenDoc.lastAuthenticatedAt,
    };
  }

    // ------------------------------- get whatsapp integration status ----------------------------
  async getIntegrationStatus() {
    const envConfig = connectWhatsClient.getEnvConfig();
    const dbToken = await IntegrationToken.findOne({ provider: PROVIDER, accountKey: ACCOUNT_KEY });

    const metadata = dbToken?.metadata || {};
    const status = dbToken ? dbToken.status : envConfig.isConfigured ? 'connected' : 'disconnected';

    return {
      provider: PROVIDER,
      status: status || 'disconnected',
      phoneNumber: metadata.phoneNumber || envConfig.phoneNumber || '',
      phoneNumberId: metadata.phoneNumberId || envConfig.phoneNumberId || '',
      wabaId: metadata.wabaId || envConfig.wabaId || '',
      instanceId: metadata.instanceId || envConfig.instanceId || '',
      lastAuthenticatedAt: dbToken?.lastAuthenticatedAt || null,
    };
  }

    // ------------------------------- disconnect whatsapp integration ----------------------------
  async disconnectIntegration() {
    await IntegrationToken.findOneAndUpdate(
      { provider: PROVIDER, accountKey: ACCOUNT_KEY },
      { $set: { status: 'disconnected' } }
    );
    return { provider: PROVIDER, status: 'disconnected' };
  }

  // ─── Messaging Helpers ─────────────────────────────────────────────

  async _resolveParticipants({ to, customerId = null, recipientName = '', senderPhone = '' }) {
    let resolvedCustomerId =
      customerId && mongoose.Types.ObjectId.isValid(customerId) ? customerId : null;
    let resolvedRecipientName = typeof recipientName === 'string' ? recipientName.trim() : '';

    if ((!resolvedCustomerId || !resolvedRecipientName) && to) {
      try {
        const digits = String(to).replace(/\D/g, '');
        const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
        if (last10) {
          const userDoc = await User.findOne({
            'profile.phone': { $regex: `${escapeRegex(last10)}$` },
          })
            .select('_id profile.firstName profile.lastName')
            .lean();

          if (userDoc) {
            if (!resolvedCustomerId) resolvedCustomerId = userDoc._id;
            if (!resolvedRecipientName) {
              resolvedRecipientName = [userDoc.profile?.firstName, userDoc.profile?.lastName]
                .filter(Boolean)
                .join(' ')
                .trim();
            }
          }
        }
      } catch {
        // Recipient lookup is best-effort and should not block message dispatch
      }
    }

    const brandName = getCompanyName(await getActiveStoreSetting());

    return {
      recipient: {
        customerId: resolvedCustomerId,
        phone: to,
        name: resolvedRecipientName,
      },
      sender: {
        phone: senderPhone || '',
        name: brandName || '',
      },
    };
  }

  _extractExternalMessageId(result) {
    return (
      result?.id ||
      result?.messageId ||
      result?.data?.id ||
      `cw_${Date.now()}_${Math.random().toString(36).substring(7)}`
    );
  }

  async _markMessageSent(messageRecord, result) {
    const externalMessageId = this._extractExternalMessageId(result);
    messageRecord.delivery.status = 'sent';
    messageRecord.delivery.externalMessageId = externalMessageId;
    messageRecord.delivery.providerMessageId = externalMessageId;
    messageRecord.delivery.sentAt = new Date();
    messageRecord.error = null;
    await messageRecord.save();
    return externalMessageId;
  }

  async _markMessageFailed(messageRecord, err, fallbackCode) {
    messageRecord.delivery.status = 'failed';
    messageRecord.delivery.failedAt = new Date();
    messageRecord.error = {
      code: String(err.statusCode || fallbackCode),
      message: err.message || 'Message delivery failed',
      failureReason: err.message || 'Message delivery failed',
    };
    await messageRecord.save();
  }

  // ─── Messaging ─────────────────────────────────────────────────────

    // ------------------------------- send text message ----------------------------
  async sendTextMessage(to, message, options = {}) {
    if (!to || !message) {
      throw new ApiError(400, 'Recipient phone number and message are required');
    }

    const creds = await connectWhatsClient.getActiveCredentials();
    if (creds.status === 'disconnected') {
      throw new ApiError(400, 'WhatsApp integration is currently disconnected');
    }

    const normalizedTo = normalizePhoneNumber(to);
    const normalizedSender = (creds.phoneNumber || '').replace(/\D/g, '');

    if (normalizedTo && normalizedSender && normalizedTo === normalizedSender) {
      throw new ApiError(400, 'Cannot send WhatsApp message to the sender business phone number.');
    }

    const { recipient, sender } = await this._resolveParticipants({
      to: normalizedTo,
      customerId: options.customerId || null,
      recipientName: options.recipientName || '',
      senderPhone: creds.phoneNumber || '',
    });

    // Create queued message record
    const messageRecord = await WhatsAppMessage.create({
      integration: {
        tokenId: creds.dbTokenId || null,
        provider: PROVIDER,
      },
      recipient,
      sender,
      content: {
        type: 'text',
        text: message.trim(),
        template: null,
      },
      delivery: {
        status: 'queued',
      },
      error: null,
    });

    try {
      const phoneNoId = creds.phoneNumberId || creds.instanceId;
      const payload = {
        to: normalizedTo,
        phoneNoId: String(phoneNoId),
        type: 'text',
        text: message.trim(),
      };

      const result = await connectWhatsClient.makeRequest({
        method: 'POST',
        endpoint: '/api/v2/whatsapp-business/messages',
        data: payload,
        token: creds.token,
        baseUrl: creds.apiUrl,
      });

      const externalMessageId = await this._markMessageSent(messageRecord, result);

      return {
        success: true,
        externalMessageId,
        messageId: messageRecord._id,
        data: result,
      };
    } catch (err) {
      await this._markMessageFailed(messageRecord, err, 'SEND_ERROR');
      throw err;
    }
  }

    // ------------------------------- send test message ----------------------------
  async sendTestMessage(to, message, options = {}) {
    const brandName = getCompanyName(await getActiveStoreSetting());
    const text = message || `${brandName} WhatsApp integration test message.`;
    return this.sendTextMessage(to, text, options);
  }

    // ------------------------------- send template message ----------------------------
  async sendTemplateMessage({
    to,
    templateName,
    language = 'en_US',
    variables = [],
    context = null,
    customerId = null,
    recipientName = '',
  }) {
    if (!to || !templateName) {
      throw new ApiError(400, 'Recipient phone number and templateName are required');
    }

    const creds = await connectWhatsClient.getActiveCredentials();
    if (creds.status === 'disconnected') {
      throw new ApiError(400, 'WhatsApp integration is currently disconnected');
    }

    const normalizedTo = normalizePhoneNumber(to);

    // 1. Look up template
    const template = await WhatsAppTemplate.findOne({
      $or: [
        { 'template.name': templateName.trim().toLowerCase() },
        { name: templateName.trim().toLowerCase() },
      ],
      'meta.deletedAt': null,
    });

    if (!template) {
      throw new ApiError(404, `WhatsApp template '${templateName}' not found`);
    }

    const t = template.template || {};
    const tName = t.name || template.name;
    const tDisplayName = t.displayName || template.displayName || tName;

    if (template.status === 'DISABLED') {
      throw new ApiError(400, `WhatsApp template '${tDisplayName}' is currently disabled.`);
    }

    // 2. Resolve parameters dynamically via template service
    let parameters = [];
    if (context && typeof context === 'object') {
      parameters = whatsappTemplateService.resolveTemplateVariables(template, context);
      whatsappTemplateService.validateTemplateParameters(template, parameters);
    } else if (Array.isArray(variables) && variables.length > 0) {
      parameters = variables.map((v, idx) => ({
        type: 'text',
        text: String(v ?? ''),
        position: idx + 1,
      }));
    } else {
      parameters = whatsappTemplateService.resolveTemplateVariables(template, {});
    }

    const renderedPreview = whatsappTemplateService.renderTemplatePreview(template, parameters);
    const plainVariables = parameters.map((p) => p.text);
    const templateLang = t.language || template.language || language || 'English';
    const providerTemplateName = template.provider?.templateName || tName;

    const contextCustomerName =
      recipientName ||
      context?.customer?.name ||
      context?.appointment?.customerName ||
      [context?.customer?.firstName, context?.customer?.lastName].filter(Boolean).join(' ') ||
      '';
    const contextCustomerId = customerId || context?.customer?._id || context?.customer?.id || null;

    const { recipient, sender } = await this._resolveParticipants({
      to: normalizedTo,
      customerId: contextCustomerId,
      recipientName: contextCustomerName,
      senderPhone: creds.phoneNumber || '',
    });

    // 3. Create queued message record
    const messageRecord = await WhatsAppMessage.create({
      integration: {
        tokenId: creds.dbTokenId || null,
        provider: PROVIDER,
      },
      recipient,
      sender,
      content: {
        type: 'template',
        text: '',
        template: {
          name: tName,
          language: templateLang,
          variables: plainVariables,
          parameters,
          expectedParameterCount: (template.variables || []).length,
          actualParameterCount: parameters.length,
          renderedPreview,
        },
      },
      delivery: {
        status: 'queued',
      },
      error: null,
    });

    // 4. Dispatch via ConnectWhats
    try {
      const phoneNoId = creds.phoneNumberId || creds.instanceId;
      const payload = {
        to: normalizedTo,
        phoneNoId: String(phoneNoId),
        type: 'template',
        name: providerTemplateName,
        language: templateLang,
      };

      if (plainVariables.length > 0) {
        payload.bodyParams = plainVariables;
      }

      const result = await connectWhatsClient.makeRequest({
        method: 'POST',
        endpoint: '/api/v2/whatsapp-business/messages',
        data: payload,
        token: creds.token,
        baseUrl: creds.apiUrl,
      });

      const externalMessageId = await this._markMessageSent(messageRecord, result);

      return {
        success: true,
        externalMessageId,
        messageId: messageRecord._id,
        renderedPreview,
        templateName: template.template?.name || template.name,
        data: result,
      };
    } catch (err) {
      await this._markMessageFailed(messageRecord, err, 'TEMPLATE_ERROR');
      throw err;
    }
  }

    // ------------------------------- get message history ----------------------------
  async getMessageHistory(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = {};

    if (queryParams.status) {
      filter['delivery.status'] = String(queryParams.status).trim().toLowerCase();
    }
    if (queryParams.type) {
      filter['content.type'] = String(queryParams.type).trim().toLowerCase();
    }
    if (queryParams.to || queryParams.phone) {
      const phoneDigits = String(queryParams.to || queryParams.phone).replace(/\D/g, '');
      if (phoneDigits) {
        filter['recipient.phone'] = new RegExp(phoneDigits, 'i');
      }
    }
    if (queryParams.customerId && mongoose.Types.ObjectId.isValid(queryParams.customerId)) {
      filter['recipient.customerId'] = queryParams.customerId;
    }
    if (queryParams.search && queryParams.search.trim()) {
      const searchRx = new RegExp(escapeRegex(queryParams.search.trim()), 'i');
      filter.$or = [
        { 'recipient.phone': searchRx },
        { 'recipient.name': searchRx },
        { 'content.template.name': searchRx },
        { 'content.text': searchRx },
        { 'content.template.renderedPreview': searchRx },
      ];
    }

    const [items, total] = await Promise.all([
      WhatsAppMessage.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      WhatsAppMessage.countDocuments(filter),
    ]);

    return {
      items,
      pagination: getPaginationMeta(total, page, limit),
    };
  }

    // ------------------------------- get message details ----------------------------
  async getMessageDetails(id) {
    const message = await WhatsAppMessage.findById(id).lean();
    if (!message) {
      throw new ApiError(404, 'WhatsApp message record not found');
    }
    return message;
  }

    // ------------------------------- bulk delete messages ----------------------------
  async bulkDeleteMessages(ids = []) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please select at least one message to delete');
    }

    const validIds = ids.filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (validIds.length === 0) {
      throw new ApiError(400, 'No valid message IDs provided');
    }

    const result = await WhatsAppMessage.deleteMany({ _id: { $in: validIds } });
    return {
      deletedCount: result.deletedCount || 0,
    };
  }

    // ------------------------------- handle webhook ----------------------------
  async handleWebhook(payload) {
    if (!payload) return { handled: false };

    const messageId = payload.id || payload.messageId || payload.externalMessageId || payload.msgId;
    const status = (payload.status || payload.event || '').toLowerCase();

    if (!messageId && !payload.to) {
      return { handled: false, reason: 'No identifier found in webhook payload' };
    }

    const update = {};
    if (['sent', 'delivered', 'read', 'failed'].includes(status)) {
      update['delivery.status'] = status;
      if (status === 'sent') update['delivery.sentAt'] = new Date();
      if (status === 'delivered') update['delivery.deliveredAt'] = new Date();
      if (status === 'read') update['delivery.readAt'] = new Date();
      if (status === 'failed') {
        const failureReason = payload.reason || payload.error?.message || 'Delivery failed';
        update['delivery.failedAt'] = new Date();
        update.error = {
          code: String(payload.error?.code || payload.code || 'WEBHOOK_FAILED'),
          message: payload.error?.message || failureReason,
          failureReason,
        };
      }
    }

    if (Object.keys(update).length > 0) {
      const filter = messageId
        ? {
            $or: [
              { 'delivery.externalMessageId': messageId },
              { 'delivery.providerMessageId': messageId },
            ],
          }
        : { 'recipient.phone': normalizePhoneNumber(payload.to) };

      await WhatsAppMessage.findOneAndUpdate(filter, { $set: update }, { sort: { createdAt: -1 } });
    }

    return { handled: true, status };
  }

  // ─── Business Notification Helpers ─────────────────────────────────

    // ------------------------------- send appointment notification ----------------------------
  async sendAppointmentNotification(appointment) {
    const fullName = appointment.customer?.name || appointment.fullName || 'Valued Client';
    const phoneNumber = appointment.customer?.phone?.number || appointment.phoneNumber || '';
    const appointmentDate = appointment.appointment?.date || appointment.appointmentDate || new Date();
    const preferredTime = appointment.appointment?.preferredTime || appointment.preferredTime || '';
    const status = appointment.status;
    if (!phoneNumber) return;

    const normalizedPhone = normalizePhoneNumber(phoneNumber);
    const dateStr = getFormatter('date')(appointmentDate);

    const setting = await getActiveStoreSetting();
    const brandName = getCompanyName(setting);
    const brandUpper = brandName.toUpperCase();
    const storeLocation = setting?.businessDetails?.storeAddress || `${brandName} Atelier, Gandhinagar, Gujarat`;

    const templateTargetName = status === 'confirmed' ? 'neirah_appointment_confirmed' : 'neirah_appointment_request';
    const tmpl = await WhatsAppTemplate.findOne({
      $or: [
        { 'template.name': templateTargetName },
        { name: templateTargetName },
      ],
      status: { $ne: 'DISABLED' },
    });

    if (tmpl) {
      await this.sendTemplateMessage({
        to: normalizedPhone,
        templateName: tmpl.template?.name || tmpl.name,
        customerId: appointment.userId || null,
        recipientName: fullName,
        context: {
          customer: { name: fullName },
          appointment: {
            customerName: fullName,
            date: dateStr,
            time: preferredTime,
            location: storeLocation,
          },
        },
      });
      return;
    }

    let msg = '';
    if (status === 'confirmed') {
      msg = `💍 *${brandUpper}: CONSULTATION CONFIRMED* ✨\n\nHello ${fullName},\nYour jewelry consultation has been officially *CONFIRMED*!\n\n📅 Date: ${dateStr}\n⏰ Time: ${preferredTime}\n📍 Location: ${storeLocation}\n\nWe look forward to welcoming you! ✨`;
    } else {
      msg = `💍 *${brandUpper}: APPOINTMENT REQUEST RECEIVED* ✨\n\nHello ${fullName},\nWe have received your appointment request.\n\n📅 Date: ${dateStr}\n⏰ Time: ${preferredTime}\n⏳ Status: Under Review\n\nOur stylists will confirm your slot shortly. ✨`;
    }

    await this.sendTextMessage(normalizedPhone, msg, {
      customerId: appointment.userId || null,
      recipientName: fullName,
    });
  }

    // ------------------------------- send custom inquiry notification ----------------------------
  async sendCustomInquiryNotification(inquiry) {
    const { name, phone } = inquiry.customer;
    const normalizedPhone = normalizePhoneNumber(`${phone.countryCode}${phone.number}`);
    const { stoneType, metalType, budget } = inquiry.requirements;
    const brandUpper = getCompanyName(await getActiveStoreSetting()).toUpperCase();

    const msg = inquiry.status === 'confirmed'
      ? `💍 *${brandUpper}: CUSTOM DESIGN CONFIRMED* ✨\n\nHello ${name},\nYour custom jewelry consultation is *CONFIRMED*. Our jewelry designers will contact you shortly to review CAD drafts. 💍`
      : `💍 *${brandUpper}: CUSTOM INQUIRY RECEIVED* ✨\n\nHello ${name},\nThank you for reaching out for a bespoke jewelry design!\n\n💎 Stone: ${stoneType}\n👑 Metal: ${metalType}\n💰 Budget: ₹${budget}\n\nOur styling team will contact you shortly. ✨`;

    await this.sendTextMessage(normalizedPhone, msg, {
      customerId: inquiry.userId || null,
      recipientName: name,
    });
  }

  // ------------------------------- send order status notification ----------------------------
  async sendOrderStatusUpdate(order) {
    const phone = order?.customer?.phone || order?.shippingAddress?.phone || '';
    if (!phone) return null;

    const normalizedPhone = normalizePhoneNumber(phone);
    const recipientName = [
      order.customer?.firstName || order.shippingAddress?.firstName,
      order.customer?.lastName || order.shippingAddress?.lastName,
    ]
      .filter(Boolean)
      .join(' ')
      .trim() || 'Valued Client';
    const orderNum = order.orderNumber ? String(order.orderNumber).replace(/^#/, '') : 'N/A';
    const statusLabel = String(order.orderStatus || 'updated').replace(/_/g, ' ').toUpperCase();
    const brandName = getCompanyName(await getActiveStoreSetting());
    const brandUpper = brandName.toUpperCase();

    const trackingUrl = order.shipping?.trackingUrl ? `\n🔗 Track: ${order.shipping.trackingUrl}` : '';
    const msg = `💍 *${brandUpper}: ORDER UPDATE* ✨\n\nHello ${recipientName},\nYour order *#${orderNum}* is now *${statusLabel}*.${trackingUrl}\n\n_Thank you for shopping with ${brandName}._`;

    return this.sendTextMessage(normalizedPhone, msg, {
      customerId: order.userId || null,
      recipientName,
    });
  }

  // ------------------------------- send invoice notification ----------------------------
  async sendWhatsAppInvoice(to, pdfBuffer, orderNumber, options = {}) {
    try {
      const normalizedPhone = normalizePhoneNumber(to);
      const cleanOrderNum = orderNumber ? String(orderNumber).replace(/^#/, '') : 'N/A';
      const brandName = getCompanyName(await getActiveStoreSetting());
      const brandUpper = brandName.toUpperCase();
      const msg = `💍 *${brandUpper}: YOUR INVOICE* 💍\n\nYour invoice for order *#${cleanOrderNum}* is ready. Please view or download it from your ${brandName} account order history.\n\n_Thank you for choosing ${brandUpper}._`;

      await this.sendTextMessage(normalizedPhone, msg, options);
      return { success: true };
    } catch (err) {
      console.error('[WhatsAppService] Failed to send WhatsApp invoice notification:', err.message);
      return { success: false, error: err.message };
    }
  }

  // ─── Forwarded Template Operations (Backward Compatibility) ────────
  getTemplates(queryParams) {
    return whatsappTemplateService.getTemplates(queryParams);
  }
  getTemplateById(id) {
    return whatsappTemplateService.getTemplateById(id);
  }
  createTemplate(data, userId) {
    return whatsappTemplateService.createTemplate(data, userId);
  }
  updateTemplate(id, data, userId) {
    return whatsappTemplateService.updateTemplate(id, data, userId);
  }
  updateTemplateStatus(id, statusData, userId) {
    return whatsappTemplateService.updateTemplateStatus(id, statusData, userId);
  }
  previewTemplate(id, context) {
    return whatsappTemplateService.previewTemplate(id, context);
  }
  deleteTemplate(id) {
    return whatsappTemplateService.deleteTemplate(id);
  }
  getProviderTemplates() {
    return whatsappTemplateService.getProviderTemplates();
  }
  syncProviderTemplates() {
    return whatsappTemplateService.syncProviderTemplates();
  }
}

module.exports = new WhatsAppService();
