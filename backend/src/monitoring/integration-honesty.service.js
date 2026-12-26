'use strict';

const { config } = require('../config/env');
const { recordReliabilityError } = require('./error-telemetry.service');

function buildIntegrationInventory() {
  const emailConfigured = Boolean(config.integrations.smtp.configured);
  const smsConfigured = Boolean(config.integrations.sms.configured);
  const paystackConfigured = Boolean(config.integrations.payments.paystackConfigured);
  const hubtelConfigured = Boolean(config.integrations.payments.hubtelConfigured);
  const mtnMomoConfigured = Boolean(config.integrations.payments.mtnMomoConfigured);
  const flutterwaveConfigured = Boolean(process.env.FLUTTERWAVE_SECRET_KEY);
  const stripeConfigured = Boolean(config.integrations.payments.stripeConfigured);
  const geminiConfigured = Boolean(config.integrations.ai.configured);
  const googleMapsConfigured = Boolean(config.integrations.maps.googleMapsConfigured);
  const hardwareConfigured = Boolean(config.integrations.hardware.physicalAdapterConfigured);
  const whatsappConfigured = Boolean(
    String(process.env.DEVELOPER_WHATSAPP_NUMBER || process.env.SUPPORT_WHATSAPP_NUMBER || '').replace(/[^0-9]/g, '').length >= 7
  );
  const turnConfigured = Boolean(process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL);
  const redisConfigured = Boolean(config.redis.url);

  const adapters = [
    {
      adapter: 'EMAIL_SMTP',
      provider: config.integrations.smtp.provider,
      configured: emailConfigured,
      status: emailConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
      honestyPolicy: 'Returns truthful UNCONFIGURED delivery status unless valid SMTP host/credentials are present.'
    },
    {
      adapter: 'SMS_GATEWAY',
      provider: config.integrations.sms.provider,
      configured: smsConfigured,
      status: smsConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
      honestyPolicy: 'Dispatches via Arkesel or Twilio only when live keys exist; never simulates SMS success.'
    },
    {
      adapter: 'PAYSTACK_PAYMENTS',
      provider: 'paystack',
      configured: paystackConfigured,
      status: paystackConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
      honestyPolicy: 'Requires HMAC-SHA512 webhook + server-verified transaction amount before marking invoice paid.'
    },
    {
      adapter: 'HUBTEL_MOMO_PAYMENTS',
      provider: 'hubtel',
      configured: hubtelConfigured,
      status: hubtelConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
      honestyPolicy: 'Dispatches Ghana Mobile Money (MTN/Telecel/AT) prompts via Hubtel only when live merchant credentials exist.'
    },
    {
      adapter: 'MTN_MOMO_DIRECT',
      provider: 'mtn_momo',
      configured: mtnMomoConfigured,
      status: mtnMomoConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
      honestyPolicy: 'Direct MTN MoMo Collections API requires live subscription key & API user; never simulates MoMo approval.'
    },
    {
      adapter: 'FLUTTERWAVE_PAYMENTS',
      provider: 'flutterwave',
      configured: flutterwaveConfigured,
      status: flutterwaveConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
      honestyPolicy: 'Requires live Flutterwave secret key and signed webhook verification before settlement.'
    },
    {
      adapter: 'STRIPE_PAYMENTS',
      provider: 'stripe',
      configured: stripeConfigured,
      status: stripeConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
      honestyPolicy: 'Requires signed Stripe webhook settlement before tenant activation.'
    },
    {
      adapter: 'BANK_AGENT_MOMO_VERIFICATION',
      provider: 'gbs_finance_verification',
      configured: true,
      status: 'AUTHORITY_SEPARATED_REVIEW_ACTIVE',
      honestyPolicy: 'Manual bank transfers & Agent MoMo submissions stay UNDER_REVIEW until an authorized reviewer verifies settlement.'
    },
    {
      adapter: 'AI_VISION_AUDIO_GEMINI',
      provider: config.integrations.ai.provider,
      configured: geminiConfigured,
      status: geminiConfigured ? 'CONFIGURED' : 'PRELIMINARY_LOCAL_DETERMINISTIC',
      honestyPolicy: 'Truthfully discloses deterministic local analysis when GEMINI_API_KEY is unset.'
    },
    {
      adapter: 'MAPPING_GEOLOCATION',
      provider: config.integrations.maps.provider,
      configured: true,
      status: googleMapsConfigured ? 'GOOGLE_MAPS_CONFIGURED' : 'OPENSTREETMAP_LEAFLET_ACTIVE',
      honestyPolicy: 'Coordinates map rendering truthfully without exposing backend API keys.'
    },
    {
      adapter: 'VCI_HARDWARE_BRIDGE',
      provider: 'usb_serial_ble_j2534',
      configured: hardwareConfigured,
      status: hardwareConfigured ? 'PORT_CONFIGURED' : 'AWAITING_HARDWARE_INTERFACE',
      honestyPolicy: 'Defaults to READ_ONLY safety mode and rejects spoofed ECU connection claims.'
    },
    {
      adapter: 'WHATSAPP_SUPPORT',
      provider: 'wa.me',
      configured: whatsappConfigured,
      status: whatsappConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
      honestyPolicy: 'Renders verified Admin WhatsApp escalation link only when number is configured.'
    },
    {
      adapter: 'WEBRTC_TURN_RELAY',
      provider: 'coturn_stun',
      configured: turnConfigured,
      status: turnConfigured ? 'CONFIGURED' : 'STUN_P2P_ONLY',
      honestyPolicy: 'Truthfully distinguishes TURN relay availability from direct STUN peer-to-peer mesh.'
    },
    {
      adapter: 'REDIS_QUEUE_CACHE',
      provider: 'redis',
      configured: redisConfigured,
      status: redisConfigured ? 'CONFIGURED' : 'POSTGRESQL_DURABLE_FALLBACK',
      honestyPolicy: 'Explicitly discloses PostgreSQL durable queue fallback when REDIS_URL is absent or < v5.'
    }
  ];

  return {
    verifiedAt: new Date().toISOString(),
    fakeResponsesPermitted: false,
    configuredCount: adapters.filter((a) => a.configured).length,
    totalAdapters: adapters.length,
    adapters
  };
}

/**
 * Wraps outbound third-party HTTP/gateway calls with bounded timeout and strict HTTP 502/504 error classification.
 * Never swallows upstream failure into a false 200 success response.
 */
async function executeVerifiedExternalCall({ adapterName = 'EXTERNAL_API', fn, timeoutMs = 8000, requestId = null }) {
  let timerId = null;
  try {
    const result = await Promise.race([
      Promise.resolve().then(() => fn()),
      new Promise((_, reject) => {
        timerId = setTimeout(() => {
          const timeoutErr = new Error(`${adapterName} request timed out after ${timeoutMs}ms.`);
          timeoutErr.statusCode = 504;
          timeoutErr.code = 'NETWORK_TIMEOUT';
          reject(timeoutErr);
        }, timeoutMs);
      })
    ]);
    return result;
  } catch (err) {
    const status = err.statusCode === 504 || ['ETIMEDOUT', 'ECONNABORTED'].includes(err.code) ? 504 : 502;
    const code = status === 504 ? 'NETWORK_TIMEOUT' : 'BAD_GATEWAY';
    const message = `${adapterName} upstream failure: ${err.message || 'Downstream provider failed'}`;

    await recordReliabilityError({
      requestId,
      sourceLayer: 'INTEGRATION',
      httpMethod: 'OUTBOUND',
      requestPath: `/integrations/${String(adapterName).toLowerCase()}`,
      httpStatus: status,
      errorCode: code,
      category: 'CONNECTIVITY',
      message,
      clientContext: { adapterName }
    });

    const outErr = new Error(message);
    outErr.statusCode = status;
    outErr.code = code;
    outErr.isBadGateway = status === 502;
    throw outErr;
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

module.exports = {
  buildIntegrationInventory,
  executeVerifiedExternalCall
};
