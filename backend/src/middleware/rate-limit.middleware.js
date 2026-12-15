'use strict';

const rateLimit = require('express-rate-limit');
const { config } = require('../config/env');

const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: config.isTest ? 5000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests from this IP. Please retry shortly.'
    }
  }
});

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: config.isTest ? 1000 : 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'AUTH_RATE_LIMIT_EXCEEDED',
      message: 'Too many authentication attempts. Please wait before retrying.'
    }
  }
});

module.exports = {
  apiRateLimiter,
  authRateLimiter
};
