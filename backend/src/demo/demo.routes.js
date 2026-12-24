'use strict';

const express = require('express');
const controller = require('./demo.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { demoSessionRateLimiter } = require('../middleware/rate-limit.middleware');

const router = express.Router();

// Isolated Demo Sandbox routes (strictly routed to separate Demo DB when configured, zero production leakage)
router.get('/status', controller.getStatus);
router.post('/sessions', demoSessionRateLimiter, controller.createSession);
router.get('/trial-quota', authenticate, controller.getTrialQuota);
router.get('/sessions/:tenantId', controller.getSession);
router.delete('/sessions/:tenantId', controller.deleteSession);

module.exports = router;
