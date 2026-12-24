'use strict';

const { logger } = require('../monitoring/logger');
const { config } = require('../config/env');
const { resolveCatalogueEntry } = require('../rcce/rcce.catalogue');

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
  let statusCode = err.statusCode || err.status || 500;
  let code = err.code || (statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR');
  let message = err.message || 'Request failed';

  if (err.code === '22P02' && !err.statusCode) {
    statusCode = 400;
    code = 'INVALID_IDENTIFIER';
    message = 'Invalid identifier format in request.';
  } else if (['ECONNREFUSED', '57P01', '57P02', '57P03'].includes(err.code) && !err.statusCode) {
    statusCode = 503;
    code = 'DATABASE_UNAVAILABLE';
    message = resolveCatalogueEntry('DATABASE_UNAVAILABLE', 503).message;
  } else if (['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNABORTED'].includes(err.code) && !err.statusCode) {
    statusCode = 504;
    code = 'NETWORK_TIMEOUT';
    message = resolveCatalogueEntry('NETWORK_TIMEOUT', 504).message;
  }

  logger.error(message, {
    statusCode,
    code,
    requestId: req.requestId || null,
    method: req.method,
    path: req.originalUrl
  });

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
