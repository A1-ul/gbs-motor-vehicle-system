'use strict';

const cors = require('cors');
const { config } = require('./env');

function isSameOriginHost(req, origin) {
  try {
    const parsed = new URL(origin);
    const requestHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
    return Boolean(requestHost && parsed.host.toLowerCase() === requestHost);
  } catch (_) {
    return false;
  }
}

function isPrivateLanOrigin(origin) {
  if (config.isProduction) return false;
  try {
    const parsed = new URL(origin);
    const h = parsed.hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)
    );
  } catch (_) {
    return false;
  }
}

function isOriginAllowed(req, origin) {
  if (!origin) return true;
  if (isSameOriginHost(req, origin)) return true;
  if (isPrivateLanOrigin(origin)) return true;
  if (config.corsOrigins.includes(origin)) return true;
  if (process.env.RENDER_EXTERNAL_URL && origin === process.env.RENDER_EXTERNAL_URL) return true;
  return false;
}

function createCorsMiddleware() {
  return cors((req, callback) => {
    const origin = req.header('Origin');
    if (isOriginAllowed(req, origin)) {
      return callback(null, {
        origin: true,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-Id', 'X-Device-Fingerprint', 'X-Request-Id', 'X-GBS-Mode', 'X-System-Mode', 'X-Offline-Sync-Id']
      });
    }
    const err = new Error(`CORS policy blocked unauthorized origin: ${origin}`);
    err.statusCode = 403;
    return callback(err, { origin: false });
  });
}

module.exports = {
  isSameOriginHost,
  isOriginAllowed,
  createCorsMiddleware
};
