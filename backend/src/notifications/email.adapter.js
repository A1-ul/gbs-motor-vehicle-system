'use strict';

const nodemailer = require('nodemailer');
const { config } = require('../config/env');

let transporter = null;

function getTransporter() {
  if (!config.integrations.smtp.configured) {
    return null;
  }
  if (!transporter) {
    const isGmail = /gmail\.com/i.test(config.integrations.smtp.host || '');
    transporter = nodemailer.createTransport({
      host: config.integrations.smtp.host,
      port: config.integrations.smtp.port,
      secure: config.integrations.smtp.port === 465,
      requireTLS: isGmail && config.integrations.smtp.port === 587,
      auth: {
        user: config.integrations.smtp.user,
        pass: config.integrations.smtp.pass
      }
    });
  }
  return transporter;
}

async function sendEmail({ to, subject, text, html }) {
  if (!config.integrations.smtp.configured) {
    return {
      channel: 'EMAIL',
      provider: config.integrations.smtp.provider,
      status: 'UNCONFIGURED',
      providerResponse: 'Gmail/SMTP credentials not configured in environment; email dispatch skipped truthfully.'
    };
  }
  try {
    const info = await getTransporter().sendMail({
      from: config.integrations.smtp.from,
      to,
      subject,
      text,
      html
    });
    return {
      channel: 'EMAIL',
      provider: config.integrations.smtp.provider,
      status: 'DELIVERED',
      providerResponse: `provider=${config.integrations.smtp.provider} messageId=${info.messageId}`
    };
  } catch (err) {
    return {
      channel: 'EMAIL',
      provider: config.integrations.smtp.provider,
      status: 'FAILED',
      providerResponse: err.message
    };
  }
}

module.exports = {
  sendEmail
};
