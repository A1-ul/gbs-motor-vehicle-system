'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-dr.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralPermission, requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const policySchema = z.object({
  rpoTargetMinutes: z.number().int().min(1).max(1440).optional(),
  rtoTargetMinutes: z.number().int().min(1).max(1440).optional(),
  fullBackupCadenceHours: z.number().int().min(1).max(168).optional(),
  incrementalCadenceMinutes: z.number().int().min(5).max(1440).optional(),
  retentionDays: z.number().int().min(7).max(3650).optional()
});

const registerBackupSchema = z.object({
  systemId: z.string().min(3).max(80),
  backupType: z.enum(['FULL', 'INCREMENTAL']),
  baseBackupUid: z.string().max(64).optional().nullable(),
  storageLocation: z.string().min(3).max(120),
  offsiteReplicaLocation: z.string().max(160).optional().nullable(),
  usesIndependentCredentials: z.boolean().optional(),
  singleCopyOnProdOnly: z.boolean().optional(),
  sizeBytes: z.number().min(0).optional(),
  sha256Checksum: z.string().length(64)
}).passthrough();

const verifyBackupSchema = z.object({
  verifiedChecksum: z.string().length(64),
  verificationNotes: z.string().max(500).optional()
});

const drillSchema = z.object({
  backupIdOrUid: z.string().min(4).max(64),
  drillType: z.enum(['SCRATCH_SCHEMA_DRILL', 'STAGING_RESTORE_DRILL', 'PRODUCTION_RECOVERY_AUTHORIZED']).optional().default('SCRATCH_SCHEMA_DRILL'),
  checksumVerified: z.boolean().optional().default(true),
  tablesVerifiedCount: z.number().int().min(0).optional().default(1),
  measuredRtoMinutes: z.number().min(0),
  measuredRpoMinutes: z.number().min(0),
  approvalReference: z.string().uuid().optional().nullable(),
  notes: z.string().max(500).optional()
});

const releaseSchema = z.object({
  systemId: z.string().min(3).max(80).optional(),
  targetAllSystems: z.boolean().optional(),
  versionTag: z.string().min(2).max(48),
  gitCommitSha: z.string().min(6).max(64),
  targetEnvironment: z.enum(['DEVELOPMENT', 'STAGING', 'PRODUCTION']),
  testsPassed: z.boolean().optional().default(false),
  migrationValidated: z.boolean().optional().default(false),
  rollbackPlanVerified: z.boolean().optional().default(false),
  releaseNotes: z.string().max(1000).optional()
}).passthrough();

const deployedSchema = z.object({
  healthCheckPassed: z.boolean()
});

const rollbackSchema = z.object({
  rollbackReason: z.string().min(5).max(500)
});

router.use(authenticateCentralDeveloper);

router.get('/vault-status', controller.vaultStatus);
router.get('/policies/:systemId', controller.getPolicy);
router.put('/policies/:systemId', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(policySchema), controller.updatePolicy);

router.get('/backups', controller.listBackups);
router.post('/backups', requireCentralPermission('backups:manage'), validateRequest(registerBackupSchema), controller.registerBackup);
router.post('/backups/:backupId/verify', requireCentralPermission('backups:manage'), validateRequest(verifyBackupSchema), controller.verifyBackup);

router.get('/restore-drills', controller.listDrills);
router.post('/restore-drills', requireCentralPermission('backups:manage'), validateRequest(drillSchema), controller.runDrill);

router.get('/deployments', controller.listReleases);
router.post('/deployments', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(releaseSchema), controller.createRelease);
router.post('/deployments/:releaseId/approve', requireCentralRole('DEVELOPER_OWNER'), controller.approveRelease);
router.post('/deployments/:releaseId/mark-deployed', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(deployedSchema), controller.markDeployed);
router.post('/deployments/:releaseId/rollback', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(rollbackSchema), controller.rollbackRelease);

module.exports = router;
