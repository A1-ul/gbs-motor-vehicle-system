'use strict';

const express = require('express');
const monitoringRoutes = require('../monitoring/monitoring.routes');
const { MODULE_REGISTRY } = require('../config/constants');
const { config } = require('../config/env');

const router = express.Router();

router.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    system: config.appName,
    company: config.companyName,
    apiVersion: 'v1',
    moduleSystem: 'CommonJS',
    activeModules: MODULE_REGISTRY.filter((m) => m.status === 'ACTIVE'),
    totalRegisteredModules: MODULE_REGISTRY.length,
    healthEndpoint: `${config.apiPrefix}/health`
  });
});

router.use('/health', monitoringRoutes);

module.exports = router;
