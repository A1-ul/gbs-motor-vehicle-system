'use strict';

const express = require('express');
const controller = require('./demo.controller');

const router = express.Router();

// Isolated Demo Sandbox routes (strictly flagged is_demo_sandbox = TRUE, zero production leakage)
router.post('/sessions', controller.createSession);
router.get('/sessions/:tenantId', controller.getSession);
router.delete('/sessions/:tenantId', controller.deleteSession);

module.exports = router;
