'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-observability.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralPermission, requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const appendAuditSchema = z.object({
  systemId: z.string().max(80).optional().nullable(),
  tenantId: z.string().uuid().optional().nullable(),
  operation: z.string().min(3).max(100),
  previousState: z.record(z.string(), z.any()).optional(),
  newState: z.record(z.string(), z.any()).optional(),
  commandUid: z.string().max(80).optional().nullable(),
  approvalReference: z.string().uuid().optional().nullable(),
  result: z.enum(['SUCCESS', 'DENIED', 'FAILED']).optional().default('SUCCESS'),
  securityContext: z.record(z.string(), z.any()).optional()
});

const healthSnapshotSchema = z.object({
  systemId: z.string().min(3).max(80),
  apiHealth: z.enum(['HEALTHY', 'DEGRADED', 'DOWN', 'UNVERIFIED']),
  serverHealth: z.enum(['HEALTHY', 'DEGRADED', 'DOWN', 'UNVERIFIED']),
  databaseAvailable: z.boolean(),
  responseTimeMs: z.number().min(0),
  errorRatePercent: z.number().min(0).max(100).optional().default(0),
  cpuPercent: z.number().min(0).max(100).optional().default(0),
  memoryPercent: z.number().min(0).max(100).optional().default(0),
  storagePercent: z.number().min(0).max(100).optional().default(0),
  queueStatus: z.string().max(32).optional(),
  queueBacklog: z.number().int().min(0).optional(),
  backgroundJobsFailed: z.number().int().min(0).optional(),
  sslValid: z.boolean().optional(),
  sslExpiresInDays: z.number().int().optional().nullable(),
  backupStatus: z.string().max(32).optional(),
  deploymentStatus: z.string().max(32).optional(),
  deployedCommit: z.string().max(64).optional().nullable(),
  integrationStatus: z.string().max(32).optional(),
  rawMetrics: z.record(z.string(), z.any()).optional()
});

const updateAlertSchema = z.object({
  status: z.enum(['ACKNOWLEDGED', 'RESOLVED'])
});

router.use(authenticateCentralDeveloper);

// Tamper-Evident Hash-Chained Append-Only Audit & Compliance Centre
router.get('/audit', requireCentralPermission('audit:read'), controller.listAudit);
router.post('/audit', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN', 'SYSTEM_ADMIN', 'BILLING_ADMIN']), validateRequest(appendAuditSchema), controller.appendAudit);
router.get('/audit/verify-integrity', requireCentralPermission('audit:read'), controller.verifyIntegrity);
router.get('/audit/export', requireCentralPermission('audit:export'), controller.exportAudit);

// Central Live Multi-System Health Monitoring Service
router.get('/monitoring/dashboard', requireCentralPermission('monitoring:read'), controller.monitoringDashboard);
router.post('/monitoring/probe-host', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'SECURITY_ADMIN']), controller.probeHost);
router.post('/monitoring/snapshots', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'SECURITY_ADMIN']), validateRequest(healthSnapshotSchema), controller.ingestHealth);
router.post('/monitoring/alerts/:alertId', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'SECURITY_ADMIN']), validateRequest(updateAlertSchema), controller.updateAlert);

module.exports = router;
