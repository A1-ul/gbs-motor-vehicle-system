'use strict';

const { config } = require('../config/env');

function normalizePhoneForArkesel(phone) {
  return String(phone || '').replace(/[^\d+]/g, '').replace(/^\+/, '');
}

async function sendViaArkesel({ to, body }) {
  const { arkeselApiKey, arkeselSenderId } = config.integrations.sms;
  if (!arkeselApiKey) {
    return {
      channel: 'SMS',
      provider: 'arkesel',
      status: 'UNCONFIGURED',
      providerResponse: 'Arkesel API key not configured in environment; SMS dispatch skipped truthfully.'
    };
  }

  try {
    const recipient = normalizePhoneForArkesel(to);
    const response = await fetch('https://sms.arkesel.com/api/v2/sms/send', {
      method: 'POST',
      headers: {
        'api-key': arkeselApiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        sender: arkeselSenderId || 'GBS-UIMDES',
        message: body,
        recipients: [recipient]
      })
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.status === 'error') {
      return {
        channel: 'SMS',
        provider: 'arkesel',
        status: 'FAILED',
        providerResponse: payload.message || `HTTP ${response.status}`
      };
    }

    return {
      channel: 'SMS',
      provider: 'arkesel',
      status: 'DELIVERED',
      providerResponse: `arkesel_status=${payload.status || 'success'}`
    };
  } catch (err) {
    return {
      channel: 'SMS',
      provider: 'arkesel',
      status: 'FAILED',
      providerResponse: err.message
    };
  }
}

async function sendViaTwilio({ to, body }) {
  const { accountSid, authToken, fromNumber } = config.integrations.sms;
  if (!accountSid || !authToken || !fromNumber) {
    return {
      channel: 'SMS',
      provider: 'twilio',
      status: 'UNCONFIGURED',
      providerResponse: 'Twilio SMS credentials not configured in environment; SMS dispatch skipped truthfully.'
    };
  }

  try {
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
        provider: 'twilio',
        status: 'FAILED',
        providerResponse: payload.message || `HTTP ${response.status}`
      };
    }

    return {
      channel: 'SMS',
      provider: 'twilio',
      status: 'DELIVERED',
      providerResponse: `twilio_sid=${payload.sid || 'ok'}`
    };
  } catch (err) {
    return {
      channel: 'SMS',
      provider: 'twilio',
      status: 'FAILED',
      providerResponse: err.message
    };
  }
}

async function sendSms({ to, body }) {
  const provider = (config.integrations.sms.provider || 'arkesel').toLowerCase();
  if (!config.integrations.sms.configured) {
    return {
      channel: 'SMS',
      provider,
      status: 'UNCONFIGURED',
      providerResponse: `SMS provider (${provider}) credentials not configured in environment; SMS dispatch skipped truthfully.`
    };
  }

  if (provider === 'arkesel' && config.integrations.sms.arkeselConfigured) {
    return sendViaArkesel({ to, body });
  }
  if (provider === 'twilio' && config.integrations.sms.twilioConfigured) {
    return sendViaTwilio({ to, body });
  }
  if (config.integrations.sms.arkeselConfigured) {
    return sendViaArkesel({ to, body });
  }
  return sendViaTwilio({ to, body });
}

module.exports = {
  sendSms,
  sendViaArkesel,
  sendViaTwilio,
  normalizePhoneForArkesel
};
