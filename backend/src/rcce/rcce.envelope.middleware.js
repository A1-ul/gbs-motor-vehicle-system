'use strict';

const crypto = require('crypto');
const { resolveCatalogueEntry } = require('./rcce.catalogue');

function generateRequestId() {
  return `RCCE-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

/**
 * GBS-RCCE Centralized API Response Envelope Middleware:
 * Injects deterministic requestId, timestamp, standardized code, user-facing message,
 * and structured errors[] into every JSON API response while preserving existing payload keys.
 */
function rcceEnvelopeMiddleware(req, res, next) {
  const existingReqId = req.headers['x-request-id'];
  const requestId =
    existingReqId && /^[a-zA-Z0-9._-]{6,80}$/.test(String(existingReqId))
      ? String(existingReqId)
      : generateRequestId();

  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === 'object' && !Array.isArray(body) && !Buffer.isBuffer(body)) {
      const statusCode = res.statusCode || 200;

      // Conditional ETag + 304 Not Modified for cacheable GET 200 responses
      const cacheCtrl = String(res.getHeader('Cache-Control') || '');
      const urlPath = String(req.originalUrl || req.url || '');
      const isHealthOrTelemetry = urlPath.includes('/health') || urlPath.includes('/telemetry');
      if (req.method === 'GET' && statusCode === 200 && !isHealthOrTelemetry && !cacheCtrl.includes('no-store')) {
        try {
          const cloneForHash = { ...body };
          delete cloneForHash.timestamp;
          delete cloneForHash.requestId;
          const etag = `W/"${crypto.createHash('sha256').update(JSON.stringify(cloneForHash)).digest('hex').slice(0, 20)}"`;
          res.setHeader('ETag', etag);
          const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
          if (ifNoneMatch && ifNoneMatch === etag) {
            return res.status(304).end();
          }
        } catch {
          // Non-fatal if payload contains non-serializable structure
        }
      }

      const isOk = typeof body.success === 'boolean' ? body.success : statusCode < 400;
      const rawCode = body.code || (body.error && body.error.code) || null;
      const cat = resolveCatalogueEntry(rawCode, statusCode);
      const resolvedCode = rawCode || cat.code;
      const resolvedMessage =
        body.message ||
        (body.error && body.error.message) ||
        cat.message;

      const resolvedErrors = Array.isArray(body.errors)
        ? body.errors
        : (body.error && Array.isArray(body.error.details)
          ? body.error.details
          : (!isOk && body.error ? [{ code: resolvedCode, message: resolvedMessage }] : []));

      const enriched = {
        ...body,
        success: isOk,
        code: resolvedCode,
        message: resolvedMessage,
        errors: resolvedErrors,
        timestamp: body.timestamp || new Date().toISOString(),
        requestId: body.requestId || requestId
      };
      return originalJson(enriched);
    }
    return originalJson(body);
  };

  return next();
}

function sendRcceResponse(res, { code = 'OPERATION_SUCCESS', statusCode = null, message = null, data = undefined, errors = [] } = {}) {
  const cat = resolveCatalogueEntry(code, statusCode || 200);
  const httpStatus = statusCode || cat.httpStatus;
  const isOk = httpStatus < 400;
  const payload = {
    success: isOk,
    code: cat.code,
    message: message || cat.message,
    ...(data !== undefined ? { data } : {}),
    errors: Array.isArray(errors) ? errors : [],
    timestamp: new Date().toISOString(),
    requestId: (res.req && res.req.requestId) || generateRequestId()
  };
  if (!isOk) {
    payload.error = { code: cat.code, message: payload.message, ...(payload.errors.length ? { details: payload.errors } : {}) };
  }
  return res.status(httpStatus).json(payload);
}

module.exports = {
  generateRequestId,
  rcceEnvelopeMiddleware,
  sendRcceResponse
};
