'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-registry.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralRole, requireCentralPermission } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const registerSystemSchema = z.object({
  systemId: z.string().min(3).max(80),
  systemName: z.string().min(3).max(160),
  productCategory: z.string().min(2).max(64),
  repositoryUrl: z.string().url().optional().nullable(),
  liveBaseUrl: z.string().url().optional().nullable(),
  healthEndpointPath: z.string().max(160).optional(),
  apiVersion: z.string().max(24).optional(),
  supportedCommands: z.array(z.string().min(2).max(48)).optional(),
  capabilities: z.record(z.any()).optional()
});

const issueCredSchema = z.object({
  serviceIdentity: z.string().min(3).max(120).optional(),
  expiresDays: z.number().int().min(7).max(730).optional()
});

const verifyChecksSchema = z.object({
  checks: z.record(z.any()).optional()
});

const registerAiConnectorSchema = z.object({
  systemId: z.string().min(3).max(80),
  systemName: z.string().min(3).max(180),
  productCategory: z.string().min(2).max(64),
  description: z.string().max(1000).optional(),
  apiBasePath: z.string().max(180).optional(),
  supportedModules: z.array(z.string()).optional(),
  supportedOperations: z.array(z.string()).optional(),
  roleRouteMap: z.record(z.any()).optional(),
  versionTag: z.string().max(32).optional()
});

router.use(authenticateCentralDeveloper);

router.get('/systems', controller.listSystems);
router.get('/integration-plan', controller.integrationPlan);
router.post('/systems', requireCentralPermission('systems:manage'), validateRequest(registerSystemSchema), controller.registerSystem);
router.get('/systems/:systemId', controller.getSystem);
router.get('/systems/:systemId/sdk-manifest', controller.sdkManifest);
router.post('/systems/:systemId/verify-handshake', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'SECURITY_ADMIN']), controller.verifyHandshake);
router.post('/ai-connectors', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(registerAiConnectorSchema), controller.registerAiConnector);

router.post('/systems/:systemId/credentials', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(issueCredSchema), controller.issueCredential);
router.post('/systems/:systemId/credentials/rotate', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), controller.rotateCredential);
router.delete('/credentials/:credentialId', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN']), controller.revokeCredential);

router.post('/systems/:systemId/verify-technical', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(verifyChecksSchema), controller.verifyTechnical);
router.post('/systems/:systemId/verify-security', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN']), validateRequest(verifyChecksSchema), controller.verifySecurity);
router.post('/systems/:systemId/approve-production', requireCentralRole('DEVELOPER_OWNER'), controller.approveProduction);

module.exports = router;
