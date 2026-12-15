'use strict';

const { config } = require('../config/env');

async function sendSms({ to, body }) {
  if (!config.integrations.sms.configured) {
    return {
      channel: 'SMS',
      status: 'UNCONFIGURED',
      providerResponse: 'Twilio SMS credentials not configured in environment; SMS dispatch skipped truthfully.'
    };
  }

  try {
    const { accountSid, authToken, fromNumber } = config.integrations.sms;
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
    const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
    const form = new URLSearchParams({ To: to, From: fromNumber, Body: body });

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: form.toString()
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        channel: 'SMS',
        status: 'FAILED',
        providerResponse: payload.message || `HTTP ${response.status}`
      };
    }

    return {
      channel: 'SMS',
      status: 'DELIVERED',
      providerResponse: `sid=${payload.sid || 'ok'}`
    };
  } catch (err) {
    return {
      channel: 'SMS',
      status: 'FAILED',
      providerResponse: err.message
    };
  }
}

module.exports = {
  sendSms
};
