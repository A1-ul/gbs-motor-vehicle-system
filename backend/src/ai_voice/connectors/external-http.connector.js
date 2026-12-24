'use strict';

const crypto = require('crypto');
const { ACTION_VERIFICATION_STATUSES } = require('../ai-voice.constants');

/**
 * Standardized External GBS System Connector (Option A — Phase 10):
 * Communicates with external GBS products (School, Hospital, Exam, Loan, Real Estate, Network Security, Police)
 * via signed HMAC-SHA256 HTTPS requests when configured and LIVE_CONNECTED.
 * Never fabricates live records when unmounted or unreachable.
 */
function resolveExternalConfig(connector) {
  const envPrefix = String(connector.system_id || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_');
  const baseUrl = process.env[`GBS_CONNECTOR_${envPrefix}_URL`] || '';
  const sharedSecret = process.env[`GBS_CONNECTOR_${envPrefix}_SECRET`] || '';
  return { baseUrl: baseUrl.trim(), sharedSecret: sharedSecret.trim(), envPrefix };
}

async function executeExternalOperation({ connector, tenantId, actor, operation, params = {} }) {
  const { baseUrl, sharedSecret } = resolveExternalConfig(connector);
  if (!baseUrl || !sharedSecret) {
    return {
      status: ACTION_VERIFICATION_STATUSES.SERVICE_UNAVAILABLE,
      verified: false,
      systemId: connector.system_id,
      operation,
      spokenSummary: `${connector.system_name} is registered in the GBS Universal AI Registry, but its external live API connector is not yet configured in this environment. I cannot retrieve live records from it until connected.`
    };
  }

  const requestId = `AIV-EXT-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const timestamp = new Date().toISOString();
  const payload = JSON.stringify({
    requestId,
    timestamp,
    systemId: connector.system_id,
    tenantId,
    actor: {
      id: actor.id,
      roleCode: actor.roleCode,
      email: actor.email || null
    },
    operation,
    params
  });

  const signature = crypto
    .createHmac('sha256', sharedSecret)
    .update(`${timestamp}.${requestId}.${payload}`, 'utf8')
    .digest('hex');

  const endpoint = `${baseUrl.replace(/\/+$/, '')}${connector.api_base_path || '/api/v1/ai-connector'}/execute`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GBS-Connector-Signature': signature,
        'X-GBS-Request-Id': requestId,
        'X-GBS-Timestamp': timestamp
      },
      body: payload,
      signal: controller.signal
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        status: res.status === 403 ? ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED : ACTION_VERIFICATION_STATUSES.FAILED,
        verified: false,
        systemId: connector.system_id,
        operation,
        spokenSummary: body.spokenSummary || `${connector.system_name} returned status ${res.status}.`
      };
    }
    return {
      status: body.status || ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: Boolean(body.verified),
      systemId: connector.system_id,
      operation,
      data: body.data || null,
      navigationTarget: body.navigationTarget || null,
      spokenSummary: body.spokenSummary || `${connector.system_name} completed ${operation}.`
    };
  } catch (err) {
    return {
      status: ACTION_VERIFICATION_STATUSES.SERVICE_UNAVAILABLE,
      verified: false,
      systemId: connector.system_id,
      operation,
      spokenSummary: `${connector.system_name} connector did not respond (${err.name === 'AbortError' ? 'timeout' : err.message}). I will not guess or fabricate its data.`
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  resolveExternalConfig,
  executeExternalOperation
};
