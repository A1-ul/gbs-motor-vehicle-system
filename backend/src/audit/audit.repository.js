'use strict';

const { query } = require('../config/database');

async function insertAuditLog(entry) {
  const res = await query(
    `INSERT INTO audit_logs
      (tenant_id, actor_type, actor_id, actor_role, action, entity_type, entity_id, ip_address, user_agent, before_state, after_state)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id, created_at`,
    [
      entry.tenantId || null,
      entry.actorType || 'SYSTEM',
      entry.actorId || null,
      entry.actorRole || null,
      entry.action,
      entry.entityType,
      entry.entityId || null,
      entry.ipAddress || null,
      entry.userAgent || null,
      entry.beforeState ? JSON.stringify(entry.beforeState) : null,
      entry.afterState ? JSON.stringify(entry.afterState) : null
    ]
  );
  return res.rows[0];
}

async function insertSecurityEvent(event) {
  const res = await query(
    `INSERT INTO security_events
      (tenant_id, event_type, severity, actor_email, ip_address, details)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, created_at`,
    [
      event.tenantId || null,
      event.eventType,
      event.severity || 'MEDIUM',
      event.actorEmail || null,
      event.ipAddress || null,
      JSON.stringify(event.details || {})
    ]
  );
  return res.rows[0];
}

async function insertActivityLog(entry) {
  const res = await query(
    `INSERT INTO activity_logs
      (tenant_id, user_id, module_name, activity_description, metadata)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, created_at`,
    [
      entry.tenantId || null,
      entry.userId || null,
      entry.moduleName,
      entry.activityDescription,
      JSON.stringify(entry.metadata || {})
    ]
  );
  return res.rows[0];
}

async function listTenantAuditLogs(tenantId, limit = 100) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 250);
  const res = await query(
    `SELECT id, actor_type, actor_id, actor_role, action, entity_type, entity_id, ip_address, before_state, after_state, created_at
     FROM audit_logs
     WHERE tenant_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [tenantId, safeLimit]
  );
  return res.rows;
}

async function listTenantSecurityEvents(tenantId, limit = 100) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 250);
  const res = await query(
    `SELECT id, event_type, severity, actor_email, ip_address, details, created_at
     FROM security_events
     WHERE tenant_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [tenantId, safeLimit]
  );
  return res.rows;
}

module.exports = {
  insertAuditLog,
  insertSecurityEvent,
  insertActivityLog,
  listTenantAuditLogs,
  listTenantSecurityEvents
};
