'use strict';

const crypto = require('crypto');
const { query } = require('../config/database');
const { getSocketServer } = require('../realtime/socket.server');
const { createNotification } = require('../notifications/notification.service');

/**
 * GBS-RCCE Deterministic Event & Notification Bus:
 * Persists domain events into rcce_domain_events, broadcasts Socket.IO updates,
 * and dispatches in-app/email/SMS notifications when configured.
 */
async function emitDomainEvent({
  eventType,
  sourceModule,
  tenantId = null,
  actorId = null,
  actorRole = null,
  entityType = null,
  entityId = null,
  requestId = null,
  outcome = 'SUCCESS',
  responseCode = 'OPERATION_SUCCESS',
  payload = {},
  notify = null
}) {
  const eventUid = `EVT-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  let notificationDispatched = false;

  if (notify && tenantId && notify.title && notify.message) {
    try {
      await createNotification({
        tenantId,
        recipientUserId: notify.recipientUserId || null,
        category: notify.category || 'SYSTEM_NOTICE',
        severity: notify.severity || 'INFO',
        title: notify.title,
        message: notify.message,
        actionUrl: notify.actionUrl || null,
        dispatchEmailTo: notify.dispatchEmailTo || null,
        dispatchSmsTo: notify.dispatchSmsTo || null
      });
      notificationDispatched = true;
    } catch (_) {
      notificationDispatched = false;
    }
  }

  const res = await query(
    `INSERT INTO rcce_domain_events
      (event_uid, event_type, source_module, tenant_id, actor_id, actor_role, entity_type, entity_id,
       request_id, outcome, response_code, payload, notification_dispatched)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)
     RETURNING *`,
    [
      eventUid,
      eventType,
      sourceModule,
      tenantId,
      actorId,
      actorRole,
      entityType,
      entityId ? String(entityId) : null,
      requestId,
      outcome,
      responseCode,
      JSON.stringify(payload || {}),
      notificationDispatched
    ]
  );

  const eventRow = res.rows[0];
  const io = getSocketServer();
  if (io && tenantId) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('rcce:domain-event', {
      eventUid: eventRow.event_uid,
      eventType: eventRow.event_type,
      sourceModule: eventRow.source_module,
      outcome: eventRow.outcome,
      responseCode: eventRow.response_code,
      createdAt: eventRow.created_at
    });
  }

  return eventRow;
}

async function listDomainEvents({ tenantId = null, eventType = null, limit = 50 } = {}) {
  const conditions = [];
  const params = [];
  if (tenantId) {
    params.push(tenantId);
    conditions.push(`tenant_id = $${params.length}`);
  }
  if (eventType) {
    params.push(eventType);
    conditions.push(`event_type = $${params.length}`);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(Math.min(200, Math.max(1, Number(limit) || 50)));
  const res = await query(
    `SELECT * FROM rcce_domain_events ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
    params
  );
  return res.rows;
}

module.exports = {
  emitDomainEvent,
  listDomainEvents
};
