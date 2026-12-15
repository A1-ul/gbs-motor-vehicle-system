'use strict';

const nodemailer = require('nodemailer');
const { config } = require('../config/env');

let transporter = null;

function getTransporter() {
  if (!config.integrations.smtp.configured) {
    return null;
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.integrations.smtp.host,
      port: config.integrations.smtp.port,
      secure: config.integrations.smtp.port === 465,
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
      status: 'UNCONFIGURED',
      providerResponse: 'SMTP credentials not configured in environment; email dispatch skipped truthfully.'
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
      status: 'DELIVERED',
      providerResponse: `messageId=${info.messageId}`
    };
  } catch (err) {
    return {
      channel: 'EMAIL',
      status: 'FAILED',
      providerResponse: err.message
    };
  }
}

module.exports = {
  sendEmail
};
