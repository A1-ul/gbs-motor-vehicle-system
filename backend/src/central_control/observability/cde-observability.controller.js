'use strict';

const auditService = require('./cde-audit.service');
const monitoringService = require('./cde-monitoring.service');

async function listAudit(req, res, next) {
  try {
    const entries = await auditService.listAuditEntries({
      systemId: req.query.systemId || null,
      tenantId: req.query.tenantId || null,
      operation: req.query.operation || null,
      result: req.query.result || null,
      limit: req.query.limit || 100
    });
    res.json({ success: true, total: entries.length, entries });
  } catch (err) {
    next(err);
  }
}

async function appendAudit(req, res, next) {
  try {
    const data = await auditService.appendImmutableAuditEntry({
      ...req.body,
      actorType: 'DEVELOPER',
      actorIdentityRef: req.centralDev.email,
      securityContext: { ...(req.body.securityContext || {}), ipAddress: req.ip, roleCode: req.centralDev.roleCode }
    });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function verifyIntegrity(req, res, next) {
  try {
    const integrity = await auditService.verifyAuditChainIntegrity();
    res.json({ success: true, integrity });
  } catch (err) {
    next(err);
  }
}

async function exportAudit(req, res, next) {
  try {
    const report = await auditService.exportAuthorizedAuditReport(
      req.centralDev,
      {
        systemId: req.query.systemId || null,
        tenantId: req.query.tenantId || null,
        countryRegulation: req.query.regulation || 'GHANA_DATA_PROTECTION_ACT_843'
      },
      { ipAddress: req.ip }
    );
    res.json({ success: true, report });
  } catch (err) {
    next(err);
  }
}

async function monitoringDashboard(req, res, next) {
  try {
    const dashboard = await monitoringService.getCentralMonitoringDashboard();
    res.json({ success: true, dashboard });
  } catch (err) {
    next(err);
  }
}

async function ingestHealth(req, res, next) {
  try {
    const data = await monitoringService.ingestSystemHealthSnapshot(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function probeHost(req, res, next) {
  try {
    const data = await monitoringService.probeLocalHostSystem(req.centralDev, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function updateAlert(req, res, next) {
  try {
    const data = await monitoringService.updateMonitoringAlert(req.centralDev, req.params.alertId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listAudit,
  appendAudit,
  verifyIntegrity,
  exportAudit,
  monitoringDashboard,
  ingestHealth,
  probeHost,
  updateAlert
};
