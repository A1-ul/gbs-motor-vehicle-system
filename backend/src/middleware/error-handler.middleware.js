'use strict';

const { logger } = require('../monitoring/logger');
const { config } = require('../config/env');

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: {
      code: 'RESOURCE_NOT_FOUND',
      message: `Route not found: ${req.method} ${req.originalUrl}`
    }
  });
}

function errorHandler(err, req, res, _next) {
  const statusCode = err.statusCode || err.status || 500;
  const code = err.code || (statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR');

  logger.error(err.message || 'Unhandled server error', {
    statusCode,
    code,
    method: req.method,
    path: req.originalUrl
  });

  res.status(statusCode).json({
    success: false,
    error: {
      code,
      message: statusCode >= 500 && config.isProduction
        ? 'An internal server error occurred. Please contact GBS engineering support.'
        : (err.message || 'Request failed'),
      ...(err.details ? { details: err.details } : {})
    }
  });
}

module.exports = {
  notFoundHandler,
  errorHandler
};
