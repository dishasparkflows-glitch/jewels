const { asyncLocalStorage } = require('../utils/context');
const tenantDbManager = require('../db/tenantDbManager');

const EMAIL_JOB_NAMES = {
  SEND_EMAIL: 'send-email',
  ORDER_INVOICE_EMAIL: 'order-invoice-email',
};

const WHATSAPP_JOB_NAMES = {
  ORDER_INVOICE_WHATSAPP: 'order-invoice-whatsapp',
  ORDER_STATUS_UPDATE: 'order-status-update',
  CUSTOM_INQUIRY: 'custom-inquiry',
  APPOINTMENT: 'appointment',
  TEMPLATE_MESSAGE: 'template-message',
  TEXT_MESSAGE: 'text-message',
};

function rehydrateAttachments(attachments = []) {
  if (!Array.isArray(attachments)) return [];
  return attachments.map((att) => {
    if (att && att._isBuffer && typeof att.content === 'string') {
      const { _isBuffer, encoding, ...rest } = att;
      return {
        ...rest,
        content: Buffer.from(att.content, encoding || 'base64'),
      };
    }
    return att;
  });
}

async function runWithTenantScope(data, fn) {
  const tenantId = data?._tenantId ? String(data._tenantId) : null;
  if (!tenantId) {
    return fn();
  }
  const tenantDb = await tenantDbManager.getTenantConnectionByTenantId(tenantId);
  if (!tenantDb) {
    throw new Error(`Tenant database unavailable or tenant inactive (${tenantId})`);
  }
  const store = new Map([
    ['tenantId', tenantId],
    ['tenantDb', tenantDb],
  ]);
  return asyncLocalStorage.run(store, fn);
}

async function processEmailJob(jobName, data = {}) {
  return runWithTenantScope(data, async () => {
    if (jobName === EMAIL_JOB_NAMES.SEND_EMAIL) {
      const { sendEmail } = require('../utils/emailService');
      const mailOptions = {
        ...data,
        ...(Array.isArray(data.attachments)
          ? { attachments: rehydrateAttachments(data.attachments) }
          : {}),
      };
      delete mailOptions._tenantId;
      return sendEmail(mailOptions);
    }

    if (jobName === EMAIL_JOB_NAMES.ORDER_INVOICE_EMAIL) {
      const orderService = require('../modules/order/order.service');
      return orderService.executeInvoiceEmailDispatch(data.orderId, data.requestOrigin || null);
    }

    throw new Error(`Unknown email queue job: ${jobName}`);
  });
}

async function processWhatsAppJob(jobName, data = {}) {
  return runWithTenantScope(data, async () => {
    const whatsappService = require('../modules/whatsapp/whatsapp.service');

    if (jobName === WHATSAPP_JOB_NAMES.ORDER_INVOICE_WHATSAPP) {
      const orderService = require('../modules/order/order.service');
      return orderService.executeInvoiceWhatsAppDispatch(data.orderId);
    }

    if (jobName === WHATSAPP_JOB_NAMES.ORDER_STATUS_UPDATE) {
      let order = data.order;
      if (!order && data.orderId) {
        const Order = require('../modules/order/order.model');
        order = await Order.findById(data.orderId).lean();
      }
      if (!order) {
        throw new Error(`Order not found for WhatsApp status update (${data.orderId || 'unknown'})`);
      }
      return whatsappService.sendOrderStatusUpdate(order);
    }

    if (jobName === WHATSAPP_JOB_NAMES.CUSTOM_INQUIRY) {
      return whatsappService.sendCustomInquiryNotification(data);
    }

    if (jobName === WHATSAPP_JOB_NAMES.APPOINTMENT) {
      return whatsappService.sendAppointmentNotification(data);
    }

    if (jobName === WHATSAPP_JOB_NAMES.TEMPLATE_MESSAGE) {
      return whatsappService.sendTemplateMessage(data);
    }

    if (jobName === WHATSAPP_JOB_NAMES.TEXT_MESSAGE) {
      return whatsappService.sendTextMessage(data.to, data.message, data.options || {});
    }

    throw new Error(`Unknown WhatsApp queue job: ${jobName}`);
  });
}

module.exports = {
  EMAIL_JOB_NAMES,
  WHATSAPP_JOB_NAMES,
  processEmailJob,
  processWhatsAppJob,
};
