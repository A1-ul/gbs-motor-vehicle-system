'use strict';

const cors = require('cors');
const { config } = require('./env');

function createCorsMiddleware() {
  return cors({
    origin(origin, callback) {
      // Allow same-origin requests, server-to-server health checks, and curl/test clients without Origin
      if (!origin) {
        return callback(null, true);
      }
      if (config.corsOrigins.includes(origin)) {
        return callback(null, true);
      }
      const err = new Error(`CORS policy blocked unauthorized origin: ${origin}`);
      err.statusCode = 403;
      return callback(err, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-Id', 'X-Device-Fingerprint', 'X-Request-Id']
  });
}

module.exports = {
  createCorsMiddleware
};
