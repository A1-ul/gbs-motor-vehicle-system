'use strict';

const { logger } = require('../monitoring/logger');
const { config } = require('../config/env');
const { resolveCatalogueEntry } = require('../rcce/rcce.catalogue');
const { recordReliabilityError } = require('../monitoring/error-telemetry.service');

function notFoundHandler(req, res) {
  const cat = resolveCatalogueEntry('RECORD_NOT_FOUND', 404);
  res.status(404).json({
    success: false,
    code: cat.code,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    errors: [{ code: cat.code, message: `Route not found: ${req.method} ${req.originalUrl}` }],
    timestamp: new Date().toISOString(),
    requestId: req.requestId || null,
    error: {
      code: 'RESOURCE_NOT_FOUND',
      message: `Route not found: ${req.method} ${req.originalUrl}`
    }
  });
}

function errorHandler(err, req, res, _next) {
  let statusCode = Number(err.statusCode || err.status || 500);
  if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) {
    statusCode = 500;
  }
  let code = err.code || (statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR');
  let message = err.message || 'Request failed';

  if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && statusCode === 400)) {
    statusCode = 400;
    code = 'MALFORMED_JSON_PAYLOAD';
    message = 'Request body contains malformed JSON syntax.';
  } else if (err.type === 'entity.too.large') {
    statusCode = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request payload exceeds the maximum permitted size.';
  } else if (err.code === '22P02' && !err.statusCode) {
    statusCode = 400;
    code = 'INVALID_IDENTIFIER';
    message = 'Invalid identifier format in request.';
  } else if (err.code === '23505' && !err.statusCode) {
    statusCode = 409;
    code = 'DUPLICATE_SUBMISSION';
    message = resolveCatalogueEntry('DUPLICATE_SUBMISSION', 409).message;
  } else if ((err.code === '23503' || err.code === '23514' || err.code === '23502') && !err.statusCode) {
    statusCode = 422;
    code = 'BUSINESS_RULE_VIOLATION';
    message = err.code === '23503'
      ? 'Referenced entity does not exist or is still referenced by active records.'
      : resolveCatalogueEntry('BUSINESS_RULE_VIOLATION', 422).message;
  } else if (['ECONNREFUSED', '57P01', '57P02', '57P03', '08001', '08006'].includes(err.code) && !err.statusCode) {
    statusCode = 503;
    code = 'DATABASE_UNAVAILABLE';
    message = resolveCatalogueEntry('DATABASE_UNAVAILABLE', 503).message;
  } else if ((err.isBadGateway || ['EHOSTUNREACH', 'ENOTFOUND', 'ECONNRESET'].includes(err.code)) && !err.statusCode) {
    statusCode = 502;
    code = 'BAD_GATEWAY';
    message = resolveCatalogueEntry('BAD_GATEWAY', 502).message;
  } else if (['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNABORTED'].includes(err.code) && !err.statusCode) {
    statusCode = 504;
    code = 'NETWORK_TIMEOUT';
    message = resolveCatalogueEntry('NETWORK_TIMEOUT', 504).message;
  }

  const isInternalHttpMatrixProbe = Boolean(req.headers && req.headers['x-gbs-http-matrix-probe'] === '1');

  if (!isInternalHttpMatrixProbe) {
    logger.error(message, {
      statusCode,
      code,
      requestId: req.requestId || null,
      method: req.method,
      path: req.originalUrl
    });

    if (statusCode >= 500 || ['405', '408', '409', '422'].includes(String(statusCode))) {
      const sourceLayer = ['22P02', '23505', '23503', '23514', '23502'].includes(err.code)
        ? 'DATABASE'
        : (statusCode === 502 || statusCode === 503 || statusCode === 504 ? 'INTEGRATION' : 'BACKEND');
      recordReliabilityError({
        requestId: req.requestId || null,
        sourceLayer,
        httpMethod: req.method,
        requestPath: req.originalUrl || req.path,
        httpStatus: statusCode,
        errorCode: code,
        category: resolveCatalogueEntry(code, statusCode).category,
        message,
        tenantId: req.user?.tenantId || req.tenantId || null,
        userId: req.user?.id || null,
        userRole: req.user?.roleCode || null
      }).catch(() => {});
    }
  }

  const safeMessage = statusCode >= 500 && config.isProduction
    ? resolveCatalogueEntry(code, statusCode).message
    : message;

  res.status(statusCode).json({
    success: false,
    code,
    message: safeMessage,
    errors: Array.isArray(err.details) ? err.details : [{ code, message: safeMessage }],
    timestamp: new Date().toISOString(),
    requestId: req.requestId || null,
    error: {
      code,
      message: safeMessage,
      ...(err.details ? { details: err.details } : {})
    }
  });
}

module.exports = {
  notFoundHandler,
  errorHandler
};
