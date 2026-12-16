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
  let statusCode = err.statusCode || err.status || 500;
  let code = err.code || (statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR');
  let message = err.message || 'Request failed';

  if (err.code === '22P02' && !err.statusCode) {
    statusCode = 400;
    code = 'INVALID_IDENTIFIER';
    message = 'Invalid identifier format in request.';
  }

  logger.error(message, {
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
        : message,
      ...(err.details ? { details: err.details } : {})
    }
  });
}

module.exports = {
  notFoundHandler,
  errorHandler
};
