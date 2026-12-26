'use strict';

const devService = require('./developer.service');

async function login(req, res, next) {
  try {
    const data = await devService.loginDeveloper({
      ...req.body,
      ipAddress: req.ip,
      userAgent: req.get('user-agent')
    });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function lockoutStatus(req, res, next) {
  try {
    const lockoutSvc = require('./developer-security-lockout.service');
    const status = await lockoutSvc.getLockoutStatus({
      ipAddress: req.ip,
      deviceFingerprint: req.query.deviceFingerprint || 'web-console-workstation'
    });
    res.status(200).json({ success: true, ...status });
  } catch (err) {
    next(err);
  }
}

async function listOnlineUsers(_req, res, next) {
  try {
    const presenceService = require('../users/presence.service');
    const data = await presenceService.getDeveloperGlobalOnlineDirectory();
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listIntrusionAttempts(req, res, next) {
  try {
    const lockoutSvc = require('./developer-security-lockout.service');
    const attempts = await lockoutSvc.listIntrusionAttempts(req.query.limit || 50);
    res.status(200).json({ success: true, count: attempts.length, attempts });
  } catch (err) {
    next(err);
  }
}

async function getSupportOverview(_req, res, next) {
  try {
    const supportSvc = require('./developer-support-channel.service');
    const data = await supportSvc.listDeveloperSupportOverview();
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function sendSupportMessageToTenant(req, res, next) {
  try {
    const supportSvc = require('./developer-support-channel.service');
    const out = await supportSvc.sendMessageFromDeveloper(req.developer, req.params.tenantId, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function initiateSupportCallToTenant(req, res, next) {
  try {
    const supportSvc = require('./developer-support-channel.service');
    const out = await supportSvc.initiateSupportCall({
      tenantId: req.params.tenantId,
      initiatedBy: 'DEVELOPER',
      callerName: 'GBS Platform Support (Developer Authority)',
      callerUserId: req.developer.id,
      callMode: req.body.callMode || 'VIDEO',
      usePrimary: true
    });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function answerSupportCallAsDeveloper(req, res, next) {
  try {
    const supportSvc = require('./developer-support-channel.service');
    const out = await supportSvc.answerSupportCall({
      callUid: req.params.callUid,
      actorType: 'DEVELOPER',
      actorId: req.developer.id,
      actorName: 'GBS Platform Support (Developer Authority)',
      usePrimary: true
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function endSupportCallAsDeveloper(req, res, next) {
  try {
    const supportSvc = require('./developer-support-channel.service');
    const out = await supportSvc.endSupportCall({
      callUid: req.params.callUid,
      status: req.body?.status === 'DECLINED' ? 'DECLINED' : 'ENDED',
      usePrimary: true
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function verifyDevice(req, res, next) {
  try {
    const data = await devService.verifyDeviceWithMfa({
      ...req.body,
      ipAddress: req.ip,
      userAgent: req.get('user-agent')
    });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function logout(req, res, next) {
  try {
    const data = await devService.logoutDeveloper(req.developer, req.ip);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function me(req, res) {
  res.status(200).json({ success: true, developer: req.developer });
}

async function listDevices(req, res, next) {
  try {
    const devices = await devService.listDeveloperDevices(req.developer.id);
    res.status(200).json({ success: true, count: devices.length, devices });
  } catch (err) {
    next(err);
  }
}

async function approveDevice(req, res, next) {
  try {
    const device = await devService.approveDeviceBySession(req.developer, req.params.deviceId, req.ip);
    res.status(200).json({ success: true, device });
  } catch (err) {
    next(err);
  }
}

async function consoleSummary(req, res, next) {
  try {
    const summary = await devService.getTenantConsoleSummary();
    res.status(200).json({ success: true, sourceOfTruth: 'POSTGRESQL_LIVE_QUERY', summary });
  } catch (err) {
    next(err);
  }
}

async function listTenants(req, res, next) {
  try {
    const tenants = await devService.listTenantsWithCountdowns({
      status: req.query.status,
      search: req.query.search
    });
    res.status(200).json({ success: true, count: tenants.length, tenants });
  } catch (err) {
    next(err);
  }
}

async function getTenantDetail(req, res, next) {
  try {
    const detail = await devService.getTenantDetailedProfile(req.params.tenantId);
    res.status(200).json({ success: true, ...detail });
  } catch (err) {
    next(err);
  }
}

async function verifyContacts(req, res, next) {
  try {
    const tenant = await devService.verifyTenantContacts(req.params.tenantId, req.developer, req.body, req.ip);
    res.status(200).json({ success: true, tenant });
  } catch (err) {
    next(err);
  }
}

async function approveTenant(req, res, next) {
  try {
    const provisioned = await devService.approveAndProvision(req.params.tenantId, req.developer, req.body, req.ip);
    res.status(200).json({ success: true, provisioned });
  } catch (err) {
    next(err);
  }
}

async function rejectTenant(req, res, next) {
  try {
    const result = await devService.rejectTenantRegistration(req.params.tenantId, req.developer, req.body.reason, req.ip);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

async function commandTenant(req, res, next) {
  try {
    const command = String(req.params.command || '').toUpperCase();
    const tenant = await devService.executeTenantLifecycleCommand(req.params.tenantId, req.developer, command, req.body, req.ip);
    res.status(200).json({ success: true, command, tenant });
  } catch (err) {
    next(err);
  }
}

async function analytics(req, res, next) {
  try {
    const data = await devService.getTenantAnalyticsData();
    res.status(200).json({ success: true, analytics: data });
  } catch (err) {
    next(err);
  }
}

async function countdowns(req, res, next) {
  try {
    const items = await devService.getCountdownsDashboard();
    res.status(200).json({ success: true, serverTime: new Date().toISOString(), count: items.length, tenants: items });
  } catch (err) {
    next(err);
  }
}

async function sweepCountdowns(req, res, next) {
  try {
    const sweep = await devService.triggerCountdownSweep(req.developer, req.ip);
    res.status(200).json({ success: true, ...sweep });
  } catch (err) {
    next(err);
  }
}

async function liveLocations(req, res, next) {
  try {
    const data = await devService.getLiveGpsMapData({
      country: req.query.country,
      region: req.query.region,
      status: req.query.status
    });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function locationHistory(req, res, next) {
  try {
    const history = await devService.getTenantRouteHistory(req.params.tenantId, req.query.limit);
    res.status(200).json({ success: true, count: history.length, history });
  } catch (err) {
    next(err);
  }
}

async function nearestSupport(req, res, next) {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_COORDINATES', message: 'Valid lat and lng query parameters are required.' }
      });
    }
    const teams = await devService.findNearestSupportTeams(lat, lng);
    return res.status(200).json({ success: true, teams });
  } catch (err) {
    return next(err);
  }
}

async function createGeofence(req, res, next) {
  try {
    const geofence = await devService.createGeofence(req.developer, req.body, req.ip);
    res.status(201).json({ success: true, geofence });
  } catch (err) {
    next(err);
  }
}

async function deleteGeofence(req, res, next) {
  try {
    const out = await devService.deleteGeofence(req.developer, req.params.geofenceId, req.ip);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function dispatchEmergency(req, res, next) {
  try {
    const location = await devService.dispatchEmergencyResponse(req.developer, req.params.tenantId, req.body, req.ip);
    res.status(200).json({ success: true, location });
  } catch (err) {
    next(err);
  }
}

async function telemetry(req, res, next) {
  try {
    const data = await devService.captureAndListTelemetry(req.developer);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function diagnostics(req, res, next) {
  try {
    const report = await devService.runEnterpriseDiagnostics(req.developer, req.ip);
    res.status(200).json({ success: true, report });
  } catch (err) {
    next(err);
  }
}

async function crashReports(req, res, next) {
  try {
    const reports = await devService.listCrashReports();
    res.status(200).json({ success: true, count: reports.length, crashReports: reports });
  } catch (err) {
    next(err);
  }
}

async function getCrashReportDetail(req, res, next) {
  try {
    const crashReport = await devService.getCrashReportDetail(req.params.crashId);
    res.status(200).json({ success: true, crashReport });
  } catch (err) {
    next(err);
  }
}

async function resolveCrash(req, res, next) {
  try {
    const crash = await devService.resolveCrashReport(req.developer, req.params.crashId, req.ip);
    res.status(200).json({ success: true, crashReport: crash });
  } catch (err) {
    next(err);
  }
}

async function getMaintenanceMode(req, res, next) {
  try {
    const maintenanceMode = await devService.getMaintenanceModeState();
    res.status(200).json({ success: true, maintenanceMode });
  } catch (err) {
    next(err);
  }
}

async function maintenanceMode(req, res, next) {
  try {
    const control = await devService.setMaintenanceMode(req.developer, req.body, req.ip);
    res.status(200).json({ success: true, maintenanceMode: control });
  } catch (err) {
    next(err);
  }
}

async function remoteAction(req, res, next) {
  try {
    const out = await devService.executeRemoteControlAction(req.developer, req.body.action, req.ip);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function listBackups(req, res, next) {
  try {
    const backups = await devService.listBackupsWithValidations();
    res.status(200).json({ success: true, count: backups.length, backups });
  } catch (err) {
    next(err);
  }
}

async function getBackupDetail(req, res, next) {
  try {
    const { query } = require('../config/database');
    const bRes = await query('SELECT * FROM public.backup_records WHERE id = $1', [req.params.backupId]);
    if (bRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: { code: 'BACKUP_NOT_FOUND', message: 'Backup record not found.' } });
    }
    const [valRes, opRes] = await Promise.all([
      query('SELECT * FROM public.recovery_validations WHERE backup_id = $1 ORDER BY validated_at DESC', [req.params.backupId]),
      query('SELECT * FROM public.restore_operations WHERE backup_id = $1 ORDER BY created_at DESC', [req.params.backupId])
    ]);
    return res.status(200).json({
      success: true,
      backup: bRes.rows[0],
      validations: valRes.rows,
      restoreOperations: opRes.rows
    });
  } catch (err) {
    return next(err);
  }
}

async function createBackup(req, res, next) {
  try {
    const backup = await devService.triggerEncryptedBackup(req.developer, req.body, req.ip);
    res.status(201).json({ success: true, backup });
  } catch (err) {
    next(err);
  }
}

async function verifyRestoreBackup(req, res, next) {
  try {
    const verification = await devService.verifyRestoreBackup(req.developer, req.params.backupId, req.ip);
    res.status(200).json({ success: true, ...verification });
  } catch (err) {
    next(err);
  }
}

async function downloadBackup(req, res, next) {
  try {
    const { filename, encryptedBytes, sha256Checksum } = await devService.downloadEncryptedBackup(
      req.developer,
      req.params.backupId,
      req.ip
    );
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Backup-SHA256', sha256Checksum);
    res.status(200).send(encryptedBytes);
  } catch (err) {
    next(err);
  }
}

async function restoreBackup(req, res, next) {
  try {
    const result = await devService.restoreBackupToDatabase(
      req.developer,
      req.params.backupId,
      req.body,
      req.ip
    );
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

async function getEnvironment(req, res, next) {
  try {
    const environment = await devService.getDeveloperEnvironmentInfo(req.developer, req.ip);
    res.status(200).json({ success: true, environment });
  } catch (err) {
    next(err);
  }
}

async function getDataAudit(req, res, next) {
  try {
    const audit = await devService.getDeveloperDataAudit(req.developer, req.ip);
    res.status(200).json({ success: true, audit });
  } catch (err) {
    next(err);
  }
}

async function authorizedDataCleanup(req, res, next) {
  try {
    const result = await devService.executeAuthorizedTestDataCleanup(req.developer, req.body, req.ip);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

async function getDeployments(req, res, next) {
  try {
    const data = await devService.getDeveloperDeploymentsOverview(req.developer, req.ip);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function logs(req, res, next) {
  try {
    const entries = await devService.listDeveloperAuditLogs({
      channel: req.query.channel,
      limit: req.query.limit
    });
    res.status(200).json({ success: true, count: entries.length, logs: entries });
  } catch (err) {
    next(err);
  }
}

async function getLogDetail(req, res, next) {
  try {
    const log = await devService.getDeveloperAuditLogDetail(req.params.logId);
    res.status(200).json({ success: true, log });
  } catch (err) {
    next(err);
  }
}

async function listSystemUsers(req, res, next) {
  try {
    const users = await devService.listSystemUsers({
      search: req.query.search,
      role: req.query.role,
      status: req.query.status,
      tenantId: req.query.tenantId,
      limit: req.query.limit
    });
    res.status(200).json({ success: true, count: users.length, users });
  } catch (err) {
    next(err);
  }
}

async function getSystemUserDetail(req, res, next) {
  try {
    const detail = await devService.getSystemUserDetail(req.params.userId);
    res.status(200).json({ success: true, ...detail });
  } catch (err) {
    next(err);
  }
}

async function getSubscriptionDetail(req, res, next) {
  try {
    const detail = await devService.getDeveloperSubscriptionDetail(req.params.tenantId);
    res.status(200).json({ success: true, ...detail });
  } catch (err) {
    next(err);
  }
}

async function getAiVoiceMonitoring(req, res, next) {
  try {
    const aiVoiceRepo = require('../ai_voice/ai-voice.repository');
    const summary = await aiVoiceRepo.getAiVoiceMonitoringSummary();
    res.status(200).json({ success: true, aiVoiceMonitoring: summary });
  } catch (err) {
    next(err);
  }
}

async function listAiKnowledgeArticles(req, res, next) {
  try {
    const aiVoiceRepo = require('../ai_voice/ai-voice.repository');
    const articles = await aiVoiceRepo.listKnowledgeArticles({
      systemId: req.query.systemId || null,
      category: req.query.category || null
    });
    res.status(200).json({ success: true, count: articles.length, articles });
  } catch (err) {
    next(err);
  }
}

async function upsertAiKnowledgeArticle(req, res, next) {
  try {
    const aiVoiceRepo = require('../ai_voice/ai-voice.repository');
    const article = await aiVoiceRepo.upsertKnowledgeArticle(req.body || {});
    await aiVoiceRepo.recordVoiceAuditEvent({
      roleCode: 'DEVELOPER',
      activeSystemId: article.system_id,
      eventType: 'KNOWLEDGE_ARTICLE_UPSERTED',
      actionName: 'upsert_knowledge_article',
      authorizationDecision: 'ALLOWED',
      executionStatus: 'SUCCESS',
      transactionRef: article.article_code
    });
    res.status(200).json({ success: true, article });
  } catch (err) {
    next(err);
  }
}

async function listReliabilityErrors(req, res, next) {
  try {
    const errTelemetry = require('../monitoring/error-telemetry.service');
    const summary = await errTelemetry.getReliabilitySummary({
      limit: req.query.limit || 50,
      httpStatus: req.query.httpStatus || null,
      sourceLayer: req.query.sourceLayer || null
    });
    res.status(200).json({ success: true, ...summary });
  } catch (err) {
    next(err);
  }
}

async function resolveReliabilityError(req, res, next) {
  try {
    const errTelemetry = require('../monitoring/error-telemetry.service');
    const errorEvent = await errTelemetry.resolveReliabilityError(req.params.errorId);
    res.status(200).json({ success: true, errorEvent });
  } catch (err) {
    next(err);
  }
}

async function listPortfolio(req, res, next) {
  try {
    const portfolioSvc = require('../monitoring/portfolio.service');
    const data = await portfolioSvc.listPortfolioProjects();
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function updatePortfolioProject(req, res, next) {
  try {
    const portfolioSvc = require('../monitoring/portfolio.service');
    const project = await portfolioSvc.updatePortfolioProject(req.params.projectCode, req.body || {});
    res.status(200).json({ success: true, project });
  } catch (err) {
    next(err);
  }
}

async function getSourceConfidentialityPosture(_req, res, next) {
  try {
    const sourceSvc = require('./source-confidentiality.service');
    res.status(200).json({ success: true, posture: sourceSvc.getConfidentialityPostureSummary() });
  } catch (err) {
    next(err);
  }
}

async function unlockSourceCodeVault(req, res, next) {
  try {
    const sourceSvc = require('./source-confidentiality.service');
    const out = await sourceSvc.unlockDeveloperSourceVault({
      developer: req.developer,
      password: req.body?.password,
      ipAddress: req.ip,
      deviceFingerprint: req.body?.deviceFingerprint || req.headers['x-device-fingerprint'] || 'web-console-workstation',
      userAgent: req.headers['user-agent'] || null
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getSourceCodeManifest(req, res, next) {
  try {
    const sourceSvc = require('./source-confidentiality.service');
    const unlockToken = req.headers['x-gbs-source-unlock-token'] || req.query.unlockToken || '';
    const data = sourceSvc.getProtectedSourceManifest({
      developer: req.developer,
      unlockToken,
      filePath: req.query.file || null
    });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function reEnableLogin(req, res, next) {
  try {
    const out = await devService.reEnableLockedDeveloperLogin({
      ...req.body,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function resetLockout(req, res, next) {
  try {
    const out = await devService.resetDeveloperLockouts(req.developer, req.body || {}, req.ip);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function forwardIntrusionToTenant(req, res, next) {
  try {
    const out = await devService.forwardIntrusionEvidenceToTenant(
      req.developer,
      req.params.eventId,
      req.body || {},
      req.ip
    );
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function privacyInspect(req, res, next) {
  try {
    const out = await devService.privacyInspectUserRecord(req.developer, req.body || {}, req.ip);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  login,
  lockoutStatus,
  reEnableLogin,
  resetLockout,
  forwardIntrusionToTenant,
  privacyInspect,
  listOnlineUsers,
  listIntrusionAttempts,
  getSupportOverview,
  sendSupportMessageToTenant,
  initiateSupportCallToTenant,
  answerSupportCallAsDeveloper,
  endSupportCallAsDeveloper,
  verifyDevice,
  logout,
  me,
  listDevices,
  approveDevice,
  consoleSummary,
  listTenants,
  getTenantDetail,
  verifyContacts,
  approveTenant,
  rejectTenant,
  commandTenant,
  analytics,
  countdowns,
  sweepCountdowns,
  liveLocations,
  locationHistory,
  nearestSupport,
  createGeofence,
  deleteGeofence,
  dispatchEmergency,
  telemetry,
  diagnostics,
  crashReports,
  getCrashReportDetail,
  resolveCrash,
  getMaintenanceMode,
  maintenanceMode,
  remoteAction,
  listBackups,
  getBackupDetail,
  createBackup,
  verifyRestoreBackup,
  downloadBackup,
  restoreBackup,
  getEnvironment,
  getDataAudit,
  authorizedDataCleanup,
  getDeployments,
  logs,
  getLogDetail,
  listSystemUsers,
  getSystemUserDetail,
  getSubscriptionDetail,
  getAiVoiceMonitoring,
  listAiKnowledgeArticles,
  upsertAiKnowledgeArticle,
  listReliabilityErrors,
  resolveReliabilityError,
  listPortfolio,
  updatePortfolioProject,
  getSourceConfidentialityPosture,
  unlockSourceCodeVault,
  getSourceCodeManifest
};
