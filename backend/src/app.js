'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { config } = require('./config/env');
const { createCorsMiddleware } = require('./config/cors');
const { apiRateLimiter } = require('./middleware/rate-limit.middleware');
const { demoContextMiddleware } = require('./middleware/demo-context.middleware');
const { notFoundHandler, errorHandler } = require('./middleware/error-handler.middleware');
const { query } = require('./config/database');
const v1Router = require('./api/v1.router');

async function maintenanceGuard(req, res, next) {
  const relPath = req.path || '';
  if (
    relPath === '/' ||
    relPath.startsWith('/health') ||
    relPath.startsWith('/dev-control')
  ) {
    return next();
  }
  try {
    const ctrl = await query("SELECT control_value FROM system_controls WHERE control_key = 'MAINTENANCE_MODE' LIMIT 1");
    if (ctrl.rows.length > 0 && ctrl.rows[0].control_value && ctrl.rows[0].control_value.enabled) {
      return res.status(503).json({
        success: false,
        error: {
          code: 'MAINTENANCE_MODE_ACTIVE',
          message: ctrl.rows[0].control_value.message || 'System is temporarily in maintenance mode.'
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
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );
  app.use(createCorsMiddleware());
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      }
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  app.use(config.apiPrefix, apiRateLimiter, maintenanceGuard, demoContextMiddleware, v1Router);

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

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = {
  createApp
};
