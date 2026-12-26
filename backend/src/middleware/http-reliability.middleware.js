'use strict';

const { resolveCatalogueEntry } = require('../rcce/rcce.catalogue');
const { recordReliabilityError } = require('../monitoring/error-telemetry.service');

const SKIP_PREFIX_RE = /^(?:\\\/)?(?:\^)?/;

function extractMountPrefix(regexp) {
  if (!regexp) return '';
  const src = regexp.source || '';
  if (src === '^\\/?(?=\\/|$)' || src === '^\\/?$') return '';
  // Match literal leading Express path segments such as ^\/tenants\/?(?=\/|$)
  const cleaned = src
    .replace(SKIP_PREFIX_RE, '')
    .replace(/\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\/\?$/, '')
    .replace(/\\\//g, '/');
  if (/[()[\]*+?\\^$]/.test(cleaned)) {
    return null;
  }
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

function collectAllowedMethods(stack, subPath, allowedSet) {
  if (!Array.isArray(stack)) return;
  for (const layer of stack) {
    if (layer.route && layer.regexp) {
      if (layer.regexp.test(subPath)) {
        const methods = layer.route.methods || {};
        for (const [m, enabled] of Object.entries(methods)) {
          if (!enabled || m === '_all') continue;
          const upper = m.toUpperCase();
          allowedSet.add(upper);
          if (upper === 'GET') allowedSet.add('HEAD');
        }
      }
    } else if (layer.name === 'router' && layer.handle && Array.isArray(layer.handle.stack)) {
      const prefix = extractMountPrefix(layer.regexp);
      if (prefix === '') {
        collectAllowedMethods(layer.handle.stack, subPath, allowedSet);
      } else if (prefix && (subPath === prefix || subPath.startsWith(`${prefix}/`))) {
        const nextSub = subPath.slice(prefix.length) || '/';
        collectAllowedMethods(layer.handle.stack, nextSub, allowedSet);
      } else if (prefix === null && layer.regexp && layer.regexp.test(subPath)) {
        const m = layer.regexp.exec(subPath);
        const consumed = m && m[0] ? m[0].length : 0;
        const nextSub = subPath.slice(consumed) || '/';
        collectAllowedMethods(layer.handle.stack, nextSub, allowedSet);
      }
    }
  }
}

function detectAllowedMethodsForApiPath(v1Router, apiRelativePath) {
  const allowedSet = new Set();
  const cleanPath = String(apiRelativePath || '/').split('?')[0] || '/';
  collectAllowedMethods(v1Router && v1Router.stack, cleanPath, allowedSet);
  return Array.from(allowedSet).sort();
}

function createMethodGuardMiddleware(v1Router) {
  return function methodGuardMiddleware(req, res, next) {
    const method = String(req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') return next();
    const subPath = String(req.path || '/');
    const allowed = detectAllowedMethodsForApiPath(v1Router, subPath);
    if (allowed.length > 0 && !allowed.includes(method)) {
      const cat = resolveCatalogueEntry('METHOD_NOT_ALLOWED', 405);
      res.setHeader('Allow', allowed.join(', '));
      const isInternalProbe = Boolean(req.headers && req.headers['x-gbs-http-matrix-probe'] === '1');
      if (!isInternalProbe) {
        recordReliabilityError({
          requestId: req.requestId || null,
          sourceLayer: 'BACKEND',
          httpMethod: method,
          requestPath: req.originalUrl || req.path,
          httpStatus: 405,
          errorCode: cat.code,
          category: cat.category,
          message: `HTTP method ${method} is not allowed. Allowed: ${allowed.join(', ')}`,
          clientContext: { allowedMethods: allowed }
        }).catch(() => {});
      }
      return res.status(405).json({
        success: false,
        code: cat.code,
        message: `HTTP method ${method} is not allowed for ${req.originalUrl.split('?')[0]}. Allowed methods: ${allowed.join(', ')}`,
        errors: [
          {
            code: cat.code,
            allowedMethods: allowed,
            message: `Method ${method} not allowed on ${req.originalUrl.split('?')[0]}.`
          }
        ],
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: {
          code: cat.code,
          message: `Method ${method} not allowed. Use: ${allowed.join(', ')}`,
          details: { allowedMethods: allowed }
        }
      });
    }
    return next();
  };
}

function createMethodAwareNotFoundHandler(v1Router, apiPrefix, fallbackNotFoundHandler) {
  return function methodAwareNotFoundHandler(req, res, next) {
    const reqPath = String(req.path || '/');
    if (reqPath.startsWith(apiPrefix)) {
      const subPath = reqPath.slice(apiPrefix.length) || '/';
      const allowed = detectAllowedMethodsForApiPath(v1Router, subPath);
      if (allowed.length > 0 && !allowed.includes(req.method.toUpperCase())) {
        const cat = resolveCatalogueEntry('METHOD_NOT_ALLOWED', 405);
        res.setHeader('Allow', allowed.join(', '));
        return res.status(405).json({
          success: false,
          code: cat.code,
          message: `HTTP method ${req.method} is not allowed for ${reqPath}. Allowed methods: ${allowed.join(', ')}`,
          errors: [
            {
              code: cat.code,
              allowedMethods: allowed,
              message: `Method ${req.method} not allowed on ${reqPath}.`
            }
          ],
          timestamp: new Date().toISOString(),
          requestId: req.requestId || null,
          error: {
            code: cat.code,
            message: `Method ${req.method} not allowed. Use: ${allowed.join(', ')}`,
            details: { allowedMethods: allowed }
          }
        });
      }
    }
    return fallbackNotFoundHandler(req, res, next);
  };
}

function requestTimeoutGuard({ defaultTimeoutMs = 28000 } = {}) {
  return function timeoutMiddleware(req, res, next) {
    const pathLower = String(req.path || '').toLowerCase();
    // Skip streaming downloads, restores, or migrations that legitimately transfer larger payloads
    if (pathLower.includes('/download') || pathLower.includes('/restore') || pathLower.includes('/migrations/')) {
      return next();
    }

    let timeoutMs = defaultTimeoutMs;
    const requestedBudget = Number(req.headers['x-gbs-timeout-ms']);
    if (Number.isFinite(requestedBudget) && requestedBudget >= 100 && requestedBudget <= defaultTimeoutMs) {
      timeoutMs = requestedBudget;
    }

    const timer = setTimeout(() => {
      if (res.headersSent) return;
      const cat = resolveCatalogueEntry('REQUEST_TIMEOUT', 408);
      recordReliabilityError({
        requestId: req.requestId || null,
        sourceLayer: 'NETWORK',
        httpMethod: req.method,
        requestPath: req.originalUrl || req.path,
        httpStatus: 408,
        errorCode: cat.code,
        category: cat.category,
        message: cat.message,
        clientContext: { timeoutMs }
      }).catch(() => {});
      res.status(408).json({
        success: false,
        code: cat.code,
        message: cat.message,
        errors: [{ code: cat.code, timeoutMs, message: cat.message }],
        timestamp: new Date().toISOString(),
        requestId: req.requestId || null,
        error: {
          code: cat.code,
          message: cat.message,
          details: { timeoutMs }
        }
      });
    }, timeoutMs);

    const cancelTimer = () => clearTimeout(timer);
    res.once('finish', cancelTimer);
    res.once('close', cancelTimer);
    return next();
  };
}

module.exports = {
  detectAllowedMethodsForApiPath,
  createMethodGuardMiddleware,
  createMethodAwareNotFoundHandler,
  requestTimeoutGuard
};
