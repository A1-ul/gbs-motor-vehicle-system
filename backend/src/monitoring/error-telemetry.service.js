'use strict';

const { getPrimaryPool } = require('../config/database');
const { getHttpMetricsSnapshot } = require('./http-metrics.middleware');

const SECRET_KEY_RE = /(password|secret|token|authorization|cookie|api_key|apikey|totp|credential|pin|cvv|cvc|card_number|cardnumber|otp|passcode)/i;

function scrubObject(input, depth = 0) {
  if (depth > 4 || input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => scrubObject(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(input).slice(0, 30)) {
      out[k] = SECRET_KEY_RE.test(k) ? '[REDACTED]' : scrubObject(v, depth + 1);
    }
    return out;
  }
  if (typeof input === 'string') {
    return input.slice(0, 600);
  }
  return input;
}

function deriveRootCauseHint({ httpStatus, errorCode }) {
  const code = String(errorCode || '').toUpperCase();
  if (code.includes('DATABASE_UNAVAILABLE') || httpStatus === 503) {
    return 'Check PostgreSQL availability, connection pool saturation, or active maintenance mode.';
  }
  if (code.includes('NETWORK_TIMEOUT') || code.includes('REQUEST_TIMEOUT') || httpStatus === 408 || httpStatus === 504) {
    return 'Check upstream service latency, query execution time, or client network reachability.';
  }
  if (code.includes('BAD_GATEWAY') || httpStatus === 502) {
    return 'Upstream provider (Paystack/SMTP/SMS/Gemini) returned an invalid or unreachable response.';
  }
  if (code.includes('DUPLICATE_SUBMISSION') || httpStatus === 409) {
    return 'Duplicate entity or idempotency conflict detected cleanly before DB mutation.';
  }
  if (code.includes('METHOD_NOT_ALLOWED') || httpStatus === 405) {
    return 'Client invoked an unsupported HTTP verb for this endpoint; inspect Allow response header.';
  }
  if (httpStatus === 422) {
    return 'Domain business rule or relational foreign-key constraint rejected the payload.';
  }
  if (httpStatus >= 500) {
    return 'Unhandled backend/runtime exception — inspect requestId trace and server logs.';
  }
  return 'Client request validation or authorization boundary rejected the operation safely.';
}

async function recordReliabilityError({
  requestId = null,
  sourceLayer = 'BACKEND',
  httpMethod = null,
  requestPath = null,
  httpStatus = 500,
  errorCode = 'INTERNAL_SERVER_ERROR',
  category = 'SYSTEM_ERROR',
  message = 'Unexpected error',
  rootCauseHint = null,
  tenantId = null,
  userId = null,
  userRole = null,
  clientContext = {}
}) {
  const validLayer = ['BACKEND', 'FRONTEND', 'DATABASE', 'INTEGRATION', 'NETWORK'].includes(sourceLayer)
    ? sourceLayer
    : 'BACKEND';
  const statusNum = Number(httpStatus);
  const safeStatus = Number.isInteger(statusNum) && statusNum >= 100 && statusNum <= 599 ? statusNum : 500;
  const hint = rootCauseHint || deriveRootCauseHint({ httpStatus: safeStatus, errorCode });

  try {
    const pool = getPrimaryPool();
    const res = await pool.query(
      `INSERT INTO public.reliability_error_events
        (request_id, source_layer, http_method, request_path, http_status, error_code, category,
         message, root_cause_hint, tenant_id, user_id, user_role, client_context)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id, request_id, source_layer, http_status, error_code, created_at`,
      [
        requestId ? String(requestId).slice(0, 100) : null,
        validLayer,
        httpMethod ? String(httpMethod).slice(0, 12) : null,
        requestPath ? String(requestPath).split('?')[0].slice(0, 255) : null,
        safeStatus,
        String(errorCode || 'INTERNAL_SERVER_ERROR').slice(0, 80),
        String(category || 'SYSTEM_ERROR').slice(0, 40),
        String(message || 'Error recorded').slice(0, 1000),
        String(hint).slice(0, 600),
        tenantId || null,
        userId || null,
        userRole ? String(userRole).slice(0, 40) : null,
        JSON.stringify(scrubObject(clientContext || {}))
      ]
    );
    return res.rows[0] || null;
  } catch (_) {
    // Non-fatal: never crash request pipeline if error telemetry table cannot be reached (e.g. outage/test)
    return null;
  }
}

async function getReliabilitySummary({ limit = 50, httpStatus = null, sourceLayer = null } = {}) {
  const pool = getPrimaryPool();
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const where = [];
  const params = [];

  if (httpStatus && Number.isInteger(Number(httpStatus))) {
    params.push(Number(httpStatus));
    where.push(`http_status = $${params.length}`);
  }
  if (sourceLayer) {
    params.push(String(sourceLayer).toUpperCase());
    where.push(`source_layer = $${params.length}`);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const listParams = [...params, safeLimit];

  const [eventsRes, statusStatsRes, layerStatsRes, unresolvedRes] = await Promise.all([
    pool.query(
      `SELECT id, request_id, source_layer, http_method, request_path, http_status,
              error_code, category, message, root_cause_hint, tenant_id, user_id,
              user_role, client_context, resolved, resolved_at, created_at
       FROM public.reliability_error_events
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT $${listParams.length}`,
      listParams
    ),
    pool.query(
      `SELECT http_status, COUNT(*)::int AS count
       FROM public.reliability_error_events
       WHERE created_at >= NOW() - INTERVAL '7 days'
       GROUP BY http_status
       ORDER BY count DESC`
    ),
    pool.query(
      `SELECT source_layer, COUNT(*)::int AS count
       FROM public.reliability_error_events
       WHERE created_at >= NOW() - INTERVAL '7 days'
       GROUP BY source_layer
       ORDER BY count DESC`
    ),
    pool.query(
      `SELECT COUNT(*)::int AS unresolved_count
       FROM public.reliability_error_events
       WHERE resolved = FALSE`
    )
  ]);

  return {
    unresolvedCount: Number(unresolvedRes.rows[0]?.unresolved_count || 0),
    httpMetrics: getHttpMetricsSnapshot(),
    statusBreakdown: statusStatsRes.rows,
    layerBreakdown: layerStatsRes.rows,
    events: eventsRes.rows
  };
}

async function resolveReliabilityError(errorId) {
  const pool = getPrimaryPool();
  const res = await pool.query(
    `UPDATE public.reliability_error_events
     SET resolved = TRUE,
         resolved_at = NOW()
     WHERE id = $1
     RETURNING id, error_code, http_status, resolved, resolved_at`,
    [errorId]
  );
  if (res.rows.length === 0) {
    const err = new Error('Reliability error record not found.');
    err.statusCode = 404;
    err.code = 'RECORD_NOT_FOUND';
    throw err;
  }
  return res.rows[0];
}

module.exports = {
  deriveRootCauseHint,
  recordReliabilityError,
  getReliabilitySummary,
  resolveReliabilityError
};
