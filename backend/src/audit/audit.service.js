'use strict';

const repo = require('./audit.repository');

async function recordAuditLog(entry) {
  return repo.insertAuditLog(entry);
}

async function recordSecurityEvent(event) {
  return repo.insertSecurityEvent(event);
}

async function recordActivity(entry) {
  return repo.insertActivityLog(entry);
}

async function getTenantAuditTrail(tenantId, limit) {
  const [auditLogs, securityEvents] = await Promise.all([
    repo.listTenantAuditLogs(tenantId, limit),
    repo.listTenantSecurityEvents(tenantId, limit)
  ]);
  return { auditLogs, securityEvents };
}

module.exports = {
  recordAuditLog,
  recordSecurityEvent,
  recordActivity,
  getTenantAuditTrail
};
