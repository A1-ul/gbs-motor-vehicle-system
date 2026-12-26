'use strict';

const express = require('express');
const { z } = require('zod');
const { getHealth, getStartupReport, getCentralEngineHealth } = require('./health.controller');
const { recordReliabilityError } = require('./error-telemetry.service');
const { buildIntegrationInventory } = require('./integration-honesty.service');
const { evaluateWorkingSystemStatus } = require('./working-system.service');
const { runLiveHttpMatrixProbe } = require('./http-matrix.service');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const clientErrorSchema = z.object({
  sourceLayer: z.enum(['FRONTEND', 'NETWORK']).optional().default('FRONTEND'),
  httpMethod: z.string().max(12).optional().nullable(),
  requestPath: z.string().max(255).optional().nullable(),
  httpStatus: z.number().int().min(0).max(599).optional().default(500),
  errorCode: z.string().min(2).max(80),
  message: z.string().min(2).max(1000),
  clientContext: z.record(z.string(), z.any()).optional()
});

router.get('/', getHealth);
router.get('/startup', getStartupReport);
router.get('/central-engine', getCentralEngineHealth);
router.get('/integrations', (_req, res) => {
  res.status(200).json({
    success: true,
    ...buildIntegrationInventory()
  });
});
router.get('/working-system', async (_req, res, next) => {
  try {
    const workingSystem = await evaluateWorkingSystemStatus();
    res.status(200).json({ success: true, ...workingSystem });
  } catch (err) {
    next(err);
  }
});
router.get('/http-matrix', async (req, res, next) => {
  try {
    const report = await runLiveHttpMatrixProbe({ useCache: req.query.refresh !== 'true' });
    res.status(report.allPassed ? 200 : 503).json({ success: report.allPassed, ...report });
  } catch (err) {
    next(err);
  }
});

router.post('/client-errors', validateRequest(clientErrorSchema), async (req, res, next) => {
  try {
    const recorded = await recordReliabilityError({
      requestId: req.requestId || null,
      sourceLayer: req.body.sourceLayer,
      httpMethod: req.body.httpMethod,
      requestPath: req.body.requestPath,
      httpStatus: req.body.httpStatus === 0 ? 503 : req.body.httpStatus,
      errorCode: req.body.errorCode,
      category: 'CLIENT_UI',
      message: req.body.message,
      clientContext: req.body.clientContext || {}
    });
    res.status(202).json({
      success: true,
      code: 'ACCEPTED_ASYNC',
      message: 'Client diagnostic event recorded.',
      recordedId: recorded?.id || null
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
