'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-soc.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralPermission, requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const policySchema = z.object({
  failedLoginAlertThreshold: z.number().int().min(1).max(20).optional(),
  maxFailedAttemptsBeforeLock: z.number().int().min(2).max(50).optional(),
  passwordSprayDistinctAccounts: z.number().int().min(2).max(50).optional(),
  credentialStuffingWindowMinutes: z.number().int().min(1).max(1440).optional(),
  impossibleTravelKmh: z.number().int().min(200).max(5000).optional(),
  autoRevokeSessionRiskScore: z.number().int().min(50).max(100).optional()
});

const ingestSignalSchema = z.object({
  systemId: z.string().min(3).max(80).optional().nullable(),
  tenantId: z.string().min(3).max(120).optional().nullable(),
  accountIdentifier: z.string().min(2).max(180).optional().nullable(),
  protectedAccountRef: z.string().min(2).max(180).optional().nullable(),
  eventCategory: z.string().min(3).max(64),
  trackLoginAttempt: z.boolean().optional(),
  ipAddress: z.string().max(64).optional().nullable(),
  deviceInfo: z.record(z.string(), z.any()).optional(),
  approxNetworkLocation: z.record(z.string(), z.any()).optional(),
  previousLocation: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    timestamp: z.string()
  }).optional(),
  currentLocation: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    timestamp: z.string()
  }).optional(),
  riskScore: z.number().int().min(0).max(100).optional(),
  detectionReason: z.string().max(600).optional(),
  securityAction: z.enum([
    'MONITOR_AND_NOTIFY', 'RATE_LIMITED', 'CHALLENGE_REQUIRED',
    'SESSION_REVOKED', 'ACCOUNT_PROTECTED', 'INTEGRATION_ISOLATED', 'EMERGENCY_LOCKDOWN'
  ]).optional(),
  evidenceSnapshot: z.record(z.string(), z.any()).optional()
}).passthrough();

const investigateSchema = z.object({
  status: z.enum(['OPEN', 'INVESTIGATING', 'CONTAINED', 'RESOLVED', 'FALSE_POSITIVE']),
  assignedTo: z.string().uuid().optional().nullable(),
  resolutionNotes: z.string().max(1000).optional().nullable(),
  securityAction: z.enum([
    'MONITOR_AND_NOTIFY', 'RATE_LIMITED', 'CHALLENGE_REQUIRED',
    'SESSION_REVOKED', 'ACCOUNT_PROTECTED', 'INTEGRATION_ISOLATED', 'EMERGENCY_LOCKDOWN'
  ]).optional().nullable()
});

const preserveEvidenceSchema = z.object({
  note: z.string().max(500).optional()
});

const lockdownSchema = z.object({
  scope: z.enum(['GLOBAL_CONTROL_PLANE', 'REGISTERED_SYSTEM', 'GLOBAL_TENANT']),
  systemId: z.string().min(3).max(80).optional().nullable(),
  tenantId: z.string().min(3).max(120).optional().nullable(),
  reason: z.string().min(5).max(500),
  revokeSessions: z.boolean().optional().default(true),
  isolateCredentials: z.boolean().optional().default(false),
  approvalReference: z.string().uuid().optional().nullable()
});

const liftLockdownSchema = z.object({
  liftNote: z.string().min(5).max(500)
});

router.use(authenticateCentralDeveloper);

router.get('/overview', requireCentralPermission('soc:read'), controller.overview);
router.get('/policy', requireCentralPermission('soc:read'), controller.getPolicy);
router.put('/policy', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN']), validateRequest(policySchema), controller.updatePolicy);

router.get('/incidents', requireCentralPermission('soc:read'), controller.listIncidents);
router.get('/incidents/:incidentId', requireCentralPermission('soc:read'), controller.getIncident);
router.post('/signals/ingest', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN', 'SYSTEM_ADMIN']), validateRequest(ingestSignalSchema), controller.ingestSignal);
router.post('/incidents/:incidentId/investigate', requireCentralPermission('soc:investigate'), validateRequest(investigateSchema), controller.investigate);
router.post('/incidents/:incidentId/preserve-evidence', requireCentralPermission('soc:investigate'), validateRequest(preserveEvidenceSchema), controller.preserveEvidence);

router.get('/emergency/lockdowns', requireCentralPermission('soc:read'), controller.listLockdowns);
router.post('/emergency/lockdown', requireCentralPermission('soc:lockdown'), validateRequest(lockdownSchema), controller.initiateLockdown);
router.post('/emergency/lockdown/:lockdownId/lift', requireCentralPermission('soc:lockdown'), validateRequest(liftLockdownSchema), controller.liftLockdown);

module.exports = router;
