const { Queue } = require('bullmq');
const { getBullConnectionOptions } = require('./redisConnection');
const { getRequestContext } = require('../utils/context');
const {
  EMAIL_JOB_NAMES,
  WHATSAPP_JOB_NAMES,
  processEmailJob,
  processWhatsAppJob,
} = require('./notification.processors');

const EMAIL_QUEUE_NAME = 'email-notifications';
const WHATSAPP_QUEUE_NAME = 'whatsapp-notifications';

const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 5000,
  },
  removeOnComplete: {
    age: 24 * 60 * 60,
    count: 500,
  },
  removeOnFail: {
    age: 7 * 24 * 60 * 60,
    count: 1000,
  },
};

let emailQueue = null;
let whatsappQueue = null;

function initNotificationQueues() {
  const connection = getBullConnectionOptions();
  if (!connection) {
    console.warn('⚠️ [NotificationQueue] REDIS_URL missing; running without Redis queue');
    return null;
  }

  if (!emailQueue) {
    emailQueue = new Queue(EMAIL_QUEUE_NAME, {
      connection,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    emailQueue.on('error', (err) => {
      console.error('❌ [EmailQueue] Queue error:', err.message);
    });
  }

  if (!whatsappQueue) {
    whatsappQueue = new Queue(WHATSAPP_QUEUE_NAME, {
      connection,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    whatsappQueue.on('error', (err) => {
      console.error('❌ [WhatsAppQueue] Queue error:', err.message);
    });
  }

  return { emailQueue, whatsappQueue };
}

function getQueues() {
  if (!emailQueue || !whatsappQueue) {
    initNotificationQueues();
  }
  return { emailQueue, whatsappQueue };
}

function serializeAttachments(attachments = []) {
  if (!Array.isArray(attachments)) return [];
  return attachments.map((att) => {
    if (att && Buffer.isBuffer(att.content)) {
      return {
        ...att,
        content: att.content.toString('base64'),
        encoding: 'base64',
        _isBuffer: true,
      };
    }
    return att;
  });
}

function runDirectAsync(label, handler) {
  setImmediate(() => {
    Promise.resolve(handler()).catch((err) => {
      console.error(`❌ [DirectNotification:${label}] Failed:`, err.message);
    });
  });
}

function withCurrentTenantOwner(payload = {}) {
  if (payload && payload._ownerId !== undefined) return payload;
  const ownerId = getRequestContext('ownerId');
  return ownerId ? { ...payload, _ownerId: String(ownerId) } : payload;
}

/**
 * Enqueues a generic outbound email job.
 */
async function enqueueEmail(mailOptions = {}, jobOptions = {}) {
  const { emailQueue: queue } = getQueues();
  const payload = withCurrentTenantOwner({
    ...mailOptions,
    ...(Array.isArray(mailOptions.attachments)
      ? { attachments: serializeAttachments(mailOptions.attachments) }
      : {}),
  });

  if (!queue) {
    runDirectAsync(EMAIL_JOB_NAMES.SEND_EMAIL, () =>
      processEmailJob(EMAIL_JOB_NAMES.SEND_EMAIL, payload)
    );
    return { queued: false, mode: 'direct' };
  }

  const job = await queue.add(EMAIL_JOB_NAMES.SEND_EMAIL, payload, jobOptions);
  return { queued: true, queue: EMAIL_QUEUE_NAME, jobId: job.id };
}

/**
 * Enqueues PDF invoice generation and email dispatch for an order.
 */
async function enqueueOrderInvoiceEmail({ orderId, requestOrigin = null }, jobOptions = {}) {
  const { emailQueue: queue } = getQueues();
  const payload = withCurrentTenantOwner({ orderId: String(orderId), requestOrigin });

  if (!queue) {
    runDirectAsync(EMAIL_JOB_NAMES.ORDER_INVOICE_EMAIL, () =>
      processEmailJob(EMAIL_JOB_NAMES.ORDER_INVOICE_EMAIL, payload)
    );
    return { queued: false, mode: 'direct' };
  }

  const job = await queue.add(EMAIL_JOB_NAMES.ORDER_INVOICE_EMAIL, payload, jobOptions);
  return { queued: true, queue: EMAIL_QUEUE_NAME, jobId: job.id };
}

/**
 * Enqueues WhatsApp invoice notification dispatch for an order.
 */
async function enqueueOrderInvoiceWhatsApp({ orderId }, jobOptions = {}) {
  return enqueueWhatsAppNotification(
    WHATSAPP_JOB_NAMES.ORDER_INVOICE_WHATSAPP,
    { orderId: String(orderId) },
    jobOptions
  );
}

/**
 * Enqueues a WhatsApp notification job on whatsapp-notifications.
 */
async function enqueueWhatsAppNotification(jobName, payload = {}, jobOptions = {}) {
  const { whatsappQueue: queue } = getQueues();
  const scopedPayload = withCurrentTenantOwner(payload);

  if (!queue) {
    runDirectAsync(jobName, () => processWhatsAppJob(jobName, scopedPayload));
    return { queued: false, mode: 'direct' };
  }

  const job = await queue.add(jobName, scopedPayload, jobOptions);
  return { queued: true, queue: WHATSAPP_QUEUE_NAME, jobId: job.id };
}

async function getNotificationQueueStats() {
  const { emailQueue: eq, whatsappQueue: wq } = getQueues();
  if (!eq || !wq) {
    return { enabled: false, queues: {} };
  }

  const [emailCounts, whatsappCounts] = await Promise.all([
    eq.getJobCounts('wait', 'active', 'delayed', 'completed', 'failed'),
    wq.getJobCounts('wait', 'active', 'delayed', 'completed', 'failed'),
  ]);

  return {
    enabled: true,
    queues: {
      [EMAIL_QUEUE_NAME]: emailCounts,
      [WHATSAPP_QUEUE_NAME]: whatsappCounts,
    },
  };
}

async function closeNotificationQueues() {
  const tasks = [];
  if (emailQueue) {
    tasks.push(emailQueue.close());
    emailQueue = null;
  }
  if (whatsappQueue) {
    tasks.push(whatsappQueue.close());
    whatsappQueue = null;
  }
  await Promise.allSettled(tasks);
}

module.exports = {
  EMAIL_QUEUE_NAME,
  WHATSAPP_QUEUE_NAME,
  EMAIL_JOB_NAMES,
  WHATSAPP_JOB_NAMES,
  initNotificationQueues,
  enqueueEmail,
  enqueueOrderInvoiceEmail,
  enqueueOrderInvoiceWhatsApp,
  enqueueWhatsAppNotification,
  getNotificationQueueStats,
  closeNotificationQueues,
};
