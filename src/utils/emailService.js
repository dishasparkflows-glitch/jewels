const nodemailer = require('nodemailer');
const { getTenantSmtpConfig } = require('./tenantCredentials');

// ------------------------------- get smtp config ----------------------------
async function getSmtpConfig() {
  return await getTenantSmtpConfig();
}

const transporterCache = new Map();

// ------------------------------- get transporter ----------------------------
async function getTransporter() {
  const config = await getSmtpConfig();
  if (!config.host || !config.user || !config.pass) {
    throw new Error('SMTP credentials are not configured in Setting for this tenant.');
  }

  const cacheKey = `${config.host}::${config.port}::${config.user}::${config.pass}`;
  if (!transporterCache.has(cacheKey)) {
    transporterCache.set(
      cacheKey,
      nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        auth: {
          user: config.user,
          pass: config.pass,
        },
        tls: {
          rejectUnauthorized: false,
        },
      })
    );
  }

  return transporterCache.get(cacheKey);
}

// ------------------------------- verify transporter ----------------------------
async function verifyTransporter() {
  try {
    const transporter = await getTransporter();
    const success = await transporter.verify();
    console.log('✅ [EmailService] SMTP connection verified successfully');
    return { success: true, verified: success };
  } catch (error) {
    console.error('❌ [EmailService] SMTP verification failed:', error.message);
    return { success: false, error: error.message };
  }
}

// ------------------------------- send email ----------------------------
async function sendEmail({ to, subject, text, html, from, attachments = [], ...rest }) {
  if (!to) {
    throw new Error('Recipient email ("to") is required');
  }
  if (!subject) {
    throw new Error('Email "subject" is required');
  }

  const config = await getSmtpConfig();
  const transporter = await getTransporter();

  const mailOptions = {
    from: from || config.from,
    to: Array.isArray(to) ? to.join(', ') : to,
    subject,
    text,
    html,
    attachments,
    ...rest,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`📧 [EmailService] Email sent successfully to ${mailOptions.to} (MessageId: ${info.messageId})`);
    return info;
  } catch (error) {
    console.error(`❌ [EmailService] Failed to send email to ${mailOptions.to}:`, error.message);
    throw error;
  }
}

module.exports = {
  getTransporter,
  verifyTransporter,
  sendEmail,
  getSmtpConfig,
};
