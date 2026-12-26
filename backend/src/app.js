'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { config } = require('./config/env');
const { createCorsMiddleware } = require('./config/cors');
const { apiRateLimiter } = require('./middleware/rate-limit.middleware');
const { demoContextMiddleware } = require('./middleware/demo-context.middleware');
const { demoTrialLimitMiddleware } = require('./demo/demo-trial-limit.service');
const { httpMetricsMiddleware } = require('./monitoring/http-metrics.middleware');
const { notFoundHandler, errorHandler } = require('./middleware/error-handler.middleware');
const { securityHardeningMiddleware, blockConfidentialSourceMiddleware } = require('./middleware/security-hardening.middleware');
const { rcceEnvelopeMiddleware } = require('./rcce/rcce.envelope.middleware');
const { rcceIdempotencyMiddleware } = require('./rcce/rcce.idempotency.middleware');
const { createMethodGuardMiddleware, createMethodAwareNotFoundHandler, requestTimeoutGuard } = require('./middleware/http-reliability.middleware');
const { query } = require('./config/database');
const v1Router = require('./api/v1.router');

const MAINTENANCE_CACHE_TTL_MS = 5000;
let maintenanceCache = { fetchedAt: 0, enabled: false, message: '' };

function invalidateMaintenanceCache() {
  maintenanceCache = { fetchedAt: 0, enabled: false, message: '' };
}

async function maintenanceGuard(req, res, next) {
  const relPath = req.path || '';
  if (
    relPath === '/' ||
    relPath.startsWith('/health') ||
    relPath.startsWith('/dev-control') ||
    relPath.startsWith('/central-control') ||
    relPath.startsWith('/integration-adapter') ||
    relPath.startsWith('/payments/webhooks')
  ) {
    return next();
  }
  try {
    const now = Date.now();
    if (now - maintenanceCache.fetchedAt > MAINTENANCE_CACHE_TTL_MS) {
      const ctrl = await query("SELECT control_value FROM system_controls WHERE control_key = 'MAINTENANCE_MODE' LIMIT 1");
      const val = ctrl.rows[0]?.control_value || {};
      maintenanceCache = {
        fetchedAt: now,
        enabled: Boolean(val.enabled),
        message: val.message || 'System is temporarily in maintenance mode.'
      };
    }
    if (maintenanceCache.enabled) {
      return res.status(503).json({
        success: false,
        error: {
          code: 'MAINTENANCE_MODE_ACTIVE',
          message: maintenanceCache.message || 'System is temporarily in maintenance mode.'
        }
      });
    }
  } catch (_) {
    // Allow boot/migration checks before system_controls table exists
  }
  return next();
}

function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://unpkg.com'],
          fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org', 'https://*.openstreetmap.org'],
          connectSrc: ["'self'", 'ws:', 'wss:', 'https:', 'http://127.0.0.1:47891', 'http://localhost:47891'],
          mediaSrc: ["'self'", 'blob:', 'data:'],
          workerSrc: ["'self'", 'blob:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"]
        }
      },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      hsts: config.isProduction ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );
  app.use(createCorsMiddleware());
  app.use(rcceEnvelopeMiddleware);
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      }
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(blockConfidentialSourceMiddleware);
  app.use(securityHardeningMiddleware);

  app.use(
    config.apiPrefix,
    httpMetricsMiddleware,
    requestTimeoutGuard(),
    apiRateLimiter,
    maintenanceGuard,
    demoContextMiddleware,
    demoTrialLimitMiddleware,
    rcceIdempotencyMiddleware,
    createMethodGuardMiddleware(v1Router),
    v1Router
  );

  const frontendDistPath = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(path.join(frontendDistPath, 'index.html'))) {
    app.use(express.static(frontendDistPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith(config.apiPrefix)) {
        return next();
      }
      return res.sendFile(path.join(frontendDistPath, 'index.html'));
    });
  }

  app.use(createMethodAwareNotFoundHandler(v1Router, config.apiPrefix, notFoundHandler));
  app.use(errorHandler);

  return app;
}

module.exports = {
  createApp,
  invalidateMaintenanceCache
};
