'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { config } = require('./config/env');
const { createCorsMiddleware } = require('./config/cors');
const { apiRateLimiter } = require('./middleware/rate-limit.middleware');
const { notFoundHandler, errorHandler } = require('./middleware/error-handler.middleware');
const v1Router = require('./api/v1.router');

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
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  app.use(config.apiPrefix, apiRateLimiter, v1Router);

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
