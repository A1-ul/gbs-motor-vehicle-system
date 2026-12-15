'use strict';

const path = require('path');
const winston = require('winston');
const { config } = require('../config/env');

const logDir = path.resolve(__dirname, '../../../storage/logs');

const secretKeys = ['password', 'secret', 'token', 'authorization', 'encryptionkey', 'database_url'];

const redactSecrets = winston.format((info) => {
  const sanitized = { ...info };
  for (const key of Object.keys(sanitized)) {
    if (secretKeys.some((s) => key.toLowerCase().includes(s))) {
      sanitized[key] = '[REDACTED]';
    }
  }
  return sanitized;
});

const logger = winston.createLogger({
  level: config.isTest ? 'error' : 'info',
  format: winston.format.combine(
    redactSecrets(),
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  defaultMeta: {
    service: 'gbs-uimdes-backend',
    env: config.nodeEnv
  },
  transports: [
    new winston.transports.File({
      filename: path.join(logDir, 'error.log'),
      level: 'error',
      maxsize: 10 * 1024 * 1024,
      maxFiles: 7
    }),
    new winston.transports.File({
      filename: path.join(logDir, 'combined.log'),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 14
    })
  ]
});

if (!config.isTest) {
  logger.add(
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.printf(({ timestamp, level, message, ...meta }) => {
          const extras = Object.keys(meta).filter((k) => !['service', 'env'].includes(k));
          const metaStr = extras.length > 0 ? ` ${JSON.stringify(Object.fromEntries(extras.map((k) => [k, meta[k]])))}` : '';
          return `[${timestamp}] ${level}: ${message}${metaStr}`;
        })
      )
    })
  );
}

module.exports = { logger };
