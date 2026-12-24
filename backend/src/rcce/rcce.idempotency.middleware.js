'use strict';

const crypto = require('crypto');
const { query } = require('../config/database');

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function computeRequestDigest(req) {
  const raw = req.rawBody || JSON.stringify(req.body || {});
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function computeScopeHash({ idempotencyKey, tenantId, actorId, method, path }) {
  return crypto
    .createHash('sha256')
    .update(`${idempotencyKey}::${tenantId || 'PUBLIC'}::${actorId || 'ANON'}::${method}::${path}`, 'utf8')
    .digest('hex');
}

/**
 * GBS-RCCE Global Duplicate-Submission Protection Middleware:
 * When a client sends `Idempotency-Key` (or `X-Idempotency-Key`) on mutating requests,
 * prevents duplicate execution across payments, registrations, admissions & workflows.
 */
async function rcceIdempotencyMiddleware(req, res, next) {
  if (!MUTATING_METHODS.has(req.method)) {
    return next();
  }
  const rawKey = req.headers['idempotency-key'] || req.headers['x-idempotency-key'];
  if (!rawKey) {
    return next();
  }
  const idempotencyKey = String(rawKey).trim();
  if (idempotencyKey.length < 6 || idempotencyKey.length > 160) {
    return res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Idempotency-Key must be between 6 and 160 characters.'
      }
    });
  }

  const tenantId = req.tenantId || (req.user && req.user.tenantId) || null;
  const actorId = (req.user && req.user.id) || (req.developer && req.developer.id) || null;
  const scopeHash = computeScopeHash({
    idempotencyKey,
    tenantId,
    actorId,
    method: req.method,
    path: req.originalUrl.split('?')[0]
  });
  const requestSha256 = computeRequestDigest(req);

  try {
    const existingRes = await query(
      `SELECT response_status, response_body, request_sha256
       FROM rcce_idempotency_records
       WHERE scope_hash = $1 AND expires_at > NOW()
       LIMIT 1`,
      [scopeHash]
    );
    if (existingRes.rows.length > 0) {
      const existing = existingRes.rows[0];
      if (existing.request_sha256 !== requestSha256) {
        return res.status(409).json({
          success: false,
          code: 'DUPLICATE_SUBMISSION',
          error: {
            code: 'DUPLICATE_SUBMISSION',
            message: 'Idempotency-Key was already used with a different request payload.'
          }
        });
      }
      res.setHeader('X-GBS-Idempotent-Replay', 'true');
      return res.status(existing.response_status).json({
        ...(existing.response_body || {}),
        idempotentReplay: true
      });
    }
  } catch (err) {
    // Allow boot/pre-migration requests cleanly if table does not yet exist
    if (err.code !== '42P01') {
      return next(err);
    }
  }

  // Intercept final response to persist successful / deterministic outcome
  const origJson = res.json.bind(res);
  let capturedBody = null;
  res.json = (body) => {
    capturedBody = body;
    return origJson(body);
  };

  res.on('finish', () => {
    if (!capturedBody || res.statusCode >= 500) return;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    query(
      `INSERT INTO rcce_idempotency_records
        (idempotency_key, scope_hash, tenant_id, actor_id, http_method, request_path, request_sha256, response_status, response_body, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)
       ON CONFLICT (scope_hash) DO NOTHING`,
      [
        idempotencyKey,
        scopeHash,
        tenantId,
        actorId,
        req.method,
        req.originalUrl.split('?')[0].slice(0, 255),
        requestSha256,
        res.statusCode,
        JSON.stringify(capturedBody),
        expiresAt
      ]
    ).catch(() => {});
  });

  return next();
}

module.exports = {
  rcceIdempotencyMiddleware
};
