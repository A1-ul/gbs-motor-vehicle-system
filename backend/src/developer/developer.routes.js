'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./developer.controller');
const { authenticateDeveloper } = require('../middleware/developer-auth.middleware');
const { validateRequest } = require('../middleware/validation.middleware');
const { authRateLimiter } = require('../middleware/rate-limit.middleware');

const router = express.Router();

const devLoginSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(1).max(200),
  totpCode: z.string().max(10).optional().default(''),
  deviceFingerprint: z.string().max(160).optional().default('web-console-workstation'),
  deviceLabel: z.string().max(120).optional(),
  trustFirstDevice: z.boolean().optional(),
  gpsLatitude: z.number().min(-90).max(90).optional().nullable(),
  gpsLongitude: z.number().min(-180).max(180).optional().nullable(),
  capturedImageDataUrl: z.string().max(700000).optional().nullable()
});

const verifyDeviceSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(1).max(200),
  totpCode: z.string().min(6).max(10),
  deviceFingerprint: z.string().min(4).max(160),
  deviceLabel: z.string().max(120).optional()
});

const approveTenantSchema = z.object({
  trialDays: z.number().int().min(1).max(365).optional()
});

const rejectTenantSchema = z.object({
  reason: z.string().min(3).max(400)
});

const verifyContactsSchema = z.object({
  emailVerified: z.boolean(),
  phoneVerified: z.boolean()
});

const lifecycleCommandSchema = z.object({
  reason: z.string().max(400).optional(),
  days: z.number().int().min(1).max(1825).optional(),
  newPassword: z.string().min(8).max(128).optional()
});

const geofenceSchema = z.object({
  tenantId: z.string().uuid(),
  name: z.string().min(2).max(120),
  centerLatitude: z.number().min(-90).max(90),
  centerLongitude: z.number().min(-180).max(180),
  radiusMeters: z.number().positive().max(2000000),
  alertOnExit: z.boolean().optional()
});

const emergencySchema = z.object({
  supportTeam: z.string().max(160).optional(),
  notes: z.string().max(400).optional()
});

const maintenanceSchema = z.object({
  enabled: z.boolean(),
  message: z.string().max(300).optional()
});

const remoteActionSchema = z.object({
  action: z.enum(['CLEAR_CACHE', 'RESTART_SCHEDULER', 'OPTIMIZE_DB', 'ROTATE_LOGS', 'RUN_HEALTH_CHECK'])
});

const backupSchema = z.object({
  backupType: z.enum(['DATABASE', 'MEDIA', 'DOCUMENTS', 'CONFIG', 'FULL']).optional(),
  triggerMode: z.enum(['AUTOMATIC', 'MANUAL', 'PRE_RESTORE', 'PRE_MIGRATION']).optional()
});

const restoreBackupSchema = z.object({
  totpCode: z.string().max(16).optional().default(''),
  confirmationPhrase: z.string().max(100).optional().default(''),
  reason: z.string().max(500).optional().default('')
});

const authorizedCleanupSchema = z.object({
  tenantIds: z.array(z.string().uuid()).min(1).max(100),
  totpCode: z.string().min(6).max(16),
  confirmationPhrase: z.string().min(10).max(120),
  reason: z.string().min(10).max(500)
});

const upsertAiKnowledgeSchema = z.object({
  articleCode: z.string().min(3).max(80),
  systemId: z.string().min(3).max(80).optional(),
  category: z.enum(['COMPANY', 'PRODUCT', 'MODULE', 'OPERATIONAL', 'USER_GUIDE', 'TECHNICAL', 'SECURITY']),
  moduleKey: z.string().max(64).optional().nullable(),
  title: z.string().min(3).max(220),
  summaryText: z.string().min(5).max(2000),
  detailedText: z.string().min(5).max(8000),
  keywords: z.array(z.string().max(64)).optional(),
  allowedRoles: z.array(z.string().max(40)).optional(),
  isActive: z.boolean().optional()
});

const devSupportMessageSchema = z.object({
  messageText: z.string().min(1).max(2000)
});

const devSupportCallSchema = z.object({
  callMode: z.enum(['VIDEO', 'VOICE']).optional().default('VIDEO')
});

const sourceUnlockSchema = z.object({
  password: z.string().min(1).max(200),
  deviceFingerprint: z.string().max(160).optional()
});

const reEnableSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(1).max(200),
  deviceFingerprint: z.string().max(160).optional().default('web-console-workstation'),
  deviceLabel: z.string().max(120).optional()
});

const privacyInspectSchema = z.object({
  userId: z.string().uuid(),
  reason: z.string().min(5).max(400)
});

// Hidden Developer Auth (never exposed in tenant navigation)
router.get('/auth/lockout-status', controller.lockoutStatus);
router.post('/auth/login', authRateLimiter, validateRequest(devLoginSchema), controller.login);
router.post('/security/re-enable', authRateLimiter, validateRequest(reEnableSchema), controller.reEnableLogin);
router.post('/auth/verify-device', authRateLimiter, validateRequest(verifyDeviceSchema), controller.verifyDevice);

router.use(authenticateDeveloper);

router.post('/auth/logout', controller.logout);
router.get('/auth/me', controller.me);
router.get('/devices', controller.listDevices);
router.patch('/devices/:deviceId/approve', controller.approveDevice);

// Tenant Registration Console & Lifecycle Command Center
router.get('/tenants/summary', controller.consoleSummary);
router.get('/tenants', controller.listTenants);
router.get('/tenants/:tenantId', controller.getTenantDetail);
router.patch('/tenants/:tenantId/verify-contacts', validateRequest(verifyContactsSchema), controller.verifyContacts);
router.post('/tenants/:tenantId/approve', validateRequest(approveTenantSchema), controller.approveTenant);
router.post('/tenants/:tenantId/reject', validateRequest(rejectTenantSchema), controller.rejectTenant);
router.post('/tenants/:tenantId/commands/:command', validateRequest(lifecycleCommandSchema), controller.commandTenant);

// Analytics, Subscriptions & Countdown Monitor
router.get('/analytics', controller.analytics);
router.get('/countdowns', controller.countdowns);
router.post('/countdowns/sweep', controller.sweepCountdowns);
router.get('/subscriptions/:tenantId', controller.getSubscriptionDetail);

// Platform-Wide System Users Directory, Live Online Users & Profile Details
router.get('/users', controller.listSystemUsers);
router.get('/users/online', controller.listOnlineUsers);
router.get('/users/:userId', controller.getSystemUserDetail);
router.get('/security/intrusion-attempts', controller.listIntrusionAttempts);
router.post('/security/reset-lockout', controller.resetLockout);
router.post('/security/intrusions/:eventId/send-to-tenant-admin', controller.forwardIntrusionToTenant);
router.post('/privacy-inspect', validateRequest(privacyInspectSchema), controller.privacyInspect);
router.get('/security/source-code/posture', controller.getSourceConfidentialityPosture);
router.post('/security/source-code/unlock', validateRequest(sourceUnlockSchema), controller.unlockSourceCodeVault);
router.get('/security/source-code/manifest', controller.getSourceCodeManifest);

// Developer-Only Live Tenant GPS Map & Geofencing
router.get('/locations', controller.liveLocations);
router.get('/locations/nearest-support', controller.nearestSupport);
router.get('/locations/:tenantId/history', controller.locationHistory);
router.post('/geofences', validateRequest(geofenceSchema), controller.createGeofence);
router.delete('/geofences/:geofenceId', controller.deleteGeofence);
router.post('/locations/:tenantId/emergency-dispatch', validateRequest(emergencySchema), controller.dispatchEmergency);

// Telemetry, Enterprise Diagnostics & Remote System Management
router.get('/telemetry', controller.telemetry);
router.get('/reliability/errors', controller.listReliabilityErrors);
router.patch('/reliability/errors/:errorId/resolve', controller.resolveReliabilityError);
router.get('/portfolio', controller.listPortfolio);
router.patch('/portfolio/:projectCode', controller.updatePortfolioProject);
router.get('/diagnostics', controller.diagnostics);
router.get('/crash-reports', controller.crashReports);
router.get('/crash-reports/:crashId', controller.getCrashReportDetail);
router.patch('/crash-reports/:crashId/resolve', controller.resolveCrash);
router.get('/remote/maintenance-mode', controller.getMaintenanceMode);
router.post('/remote/maintenance-mode', validateRequest(maintenanceSchema), controller.maintenanceMode);
router.post('/remote/action', validateRequest(remoteActionSchema), controller.remoteAction);
router.get('/deployments', controller.getDeployments);

// Encrypted Backup, Download & Protected Restore
router.get('/backups', controller.listBackups);
router.get('/backups/:backupId', controller.getBackupDetail);
router.post('/backups', validateRequest(backupSchema), controller.createBackup);
router.post('/backups/:backupId/verify-restore', controller.verifyRestoreBackup);
router.get('/backups/:backupId/download', controller.downloadBackup);
router.post('/backups/:backupId/restore', validateRequest(restoreBackupSchema), controller.restoreBackup);

// Environment Identity & Read-Only Production Data Audit (+ Owner-Authorized Non-Production Cleanup)
router.get('/environment', controller.getEnvironment);
router.get('/data-audit', controller.getDataAudit);
router.post('/data-audit/authorized-cleanup', validateRequest(authorizedCleanupSchema), controller.authorizedDataCleanup);

const developerOnboardingRoutes = require('../onboarding/developer-onboarding.routes');
const developerMigrationRoutes = require('../migration/developer-migration.routes');

// Five-Channel Developer Audit Trail
router.get('/logs', controller.logs);
router.get('/logs/:logId', controller.getLogDetail);

// Universal Institutional Onboarding Engine (UIOE) Developer Control Center
router.use('/onboarding', developerOnboardingRoutes);

// Enterprise Institutional Data Migration & Continuity Oversight (Command 4)
router.use('/migrations', developerMigrationRoutes);

// Universal AI Voice Assistant Monitoring & Versioned Knowledge Centre (Developer-only)
router.get('/ai-voice/monitoring', controller.getAiVoiceMonitoring);
router.get('/ai-voice/knowledge', controller.listAiKnowledgeArticles);
router.post('/ai-voice/knowledge', validateRequest(upsertAiKnowledgeSchema), controller.upsertAiKnowledgeArticle);

// Direct Developer <-> Tenant-Admin Messaging & Bidirectional Voice/Video Support Calls
router.get('/support/overview', controller.getSupportOverview);
router.post('/support/:tenantId/messages', validateRequest(devSupportMessageSchema), controller.sendSupportMessageToTenant);
router.post('/support/:tenantId/calls', validateRequest(devSupportCallSchema), controller.initiateSupportCallToTenant);
router.post('/support/calls/:callUid/answer', controller.answerSupportCallAsDeveloper);
router.post('/support/calls/:callUid/end', controller.endSupportCallAsDeveloper);

// Dynamic Personalised Login Background System Monitoring (Command 11)
router.get('/login-background/health', async (_req, res, next) => {
  try {
    const loginBgSvc = require('../login_background/login-background.service');
    const health = await loginBgSvc.getDeveloperLoginBgHealth();
    return res.status(200).json({ success: true, health });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
