const { Worker } = require('bullmq');
const { getBullConnectionOptions } = require('./redisConnection');
const {
  EMAIL_QUEUE_NAME,
  WHATSAPP_QUEUE_NAME,
  initNotificationQueues,
} = require('./notification.queue');
const {
  processEmailJob,
  processWhatsAppJob,
} = require('./notification.processors');

const WORKER_CONCURRENCY = 5;

let emailWorker = null;
let whatsappWorker = null;

function createNotificationWorker(queueName, processor, label) {
  const connection = getBullConnectionOptions();
  if (!connection) return null;

  const worker = new Worker(
    queueName,
    async (job) => processor(job.name, job.data),
    {
      connection,
      concurrency: WORKER_CONCURRENCY,
    }
  );

  worker.on('completed', (job) => {
    console.log(`✅ [${label}] Job ${job.name}#${job.id} completed`);
  });

  worker.on('failed', (job, err) => {
    const attemptsMade = job?.attemptsMade ?? 0;
    const maxAttempts = job?.opts?.attempts ?? 3;
    console.error(
      `❌ [${label}] Job ${job?.name || 'unknown'}#${job?.id || '?'} failed (${attemptsMade}/${maxAttempts}): ${err.message}`
    );
  });

  worker.on('error', (err) => {
    console.error(`❌ [${label}] Worker error:`, err.message);
  });

  return worker;
}

function startNotificationWorkers() {
  const queues = initNotificationQueues();
  if (!queues) {
    return null;
  }

  if (!emailWorker) {
    emailWorker = createNotificationWorker(EMAIL_QUEUE_NAME, processEmailJob, 'EmailWorker');
  }
  if (!whatsappWorker) {
    whatsappWorker = createNotificationWorker(
      WHATSAPP_QUEUE_NAME,
      processWhatsAppJob,
      'WhatsAppWorker'
    );
  }

  if (emailWorker && whatsappWorker) {
    console.log(
      `\x1b[36m%s\x1b[0m`,
      `✦ Notification Workers Started [${EMAIL_QUEUE_NAME}, ${WHATSAPP_QUEUE_NAME}]`
    );
  }

  return { emailWorker, whatsappWorker };
}

async function stopNotificationWorkers() {
  const tasks = [];
  if (emailWorker) {
    tasks.push(emailWorker.close());
    emailWorker = null;
  }
  if (whatsappWorker) {
    tasks.push(whatsappWorker.close());
    whatsappWorker = null;
  }
  await Promise.allSettled(tasks);
}

module.exports = {
  startNotificationWorkers,
  stopNotificationWorkers,
};
