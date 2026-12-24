'use strict';

const crypto = require('crypto');
const { query, getPrimaryPool } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');
const { getSocketServer } = require('../realtime/socket.server');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.status = statusCode;
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function getWhatsappChannelMeta(tenantName = '') {
  const raw = String(process.env.DEVELOPER_WHATSAPP_NUMBER || process.env.SUPPORT_WHATSAPP_NUMBER || '').trim();
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length < 7) {
    return {
      whatsappConfigured: false,
      whatsappUrl: null,
      whatsappNote: 'Configure DEVELOPER_WHATSAPP_NUMBER on the backend server to enable one-click WhatsApp escalation.'
    };
  }
  const prefill = encodeURIComponent(
    `Hello GBS Platform Support, this is ${tenantName || 'an Organization Administrator'} requesting assistance via GBS UIMDES.`
  );
  return {
    whatsappConfigured: true,
    whatsappUrl: `https://wa.me/${digits}?text=${prefill}`,
    whatsappNote: 'Direct WhatsApp escalation channel enabled for Tenant Administrators.'
  };
}

function emitSupportEvent(tenantId, tenantEvent, developerEvent, payload) {
  const io = getSocketServer();
  if (!io) return;
  if (tenantId && tenantEvent) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit(tenantEvent, payload);
  }
  if (developerEvent) {
    io.of('/developer').emit(developerEvent, payload);
  }
}

async function getTenantSupportChannel(tenantId) {
  const [tRes, msgsRes, callsRes] = await Promise.all([
    query(`SELECT id, name, tenant_code FROM tenants WHERE id = $1`, [tenantId]),
    query(
      `SELECT id, tenant_id, sender_type, sender_name, channel, message_text, created_at
       FROM developer_support_messages
       WHERE tenant_id = $1
       ORDER BY created_at ASC
       LIMIT 100`,
      [tenantId]
    ),
    query(
      `SELECT * FROM developer_support_calls
       WHERE tenant_id = $1
       ORDER BY started_at DESC
       LIMIT 20`,
      [tenantId]
    )
  ]);

  const tenant = tRes.rows[0] || { id: tenantId, name: 'Organization' };
  const whatsapp = getWhatsappChannelMeta(tenant.name);

  return {
    supportAuthorityName: 'GBS Platform Support (Developer Authority)',
    ...whatsapp,
    messages: msgsRes.rows,
    calls: callsRes.rows
  };
}

async function sendMessageFromTenantAdmin(tenantId, actor, { messageText, channel = 'IN_SYSTEM' }) {
  const cleanText = String(messageText || '').trim();
  if (!cleanText) {
    throw httpError(400, 'VALIDATION_ERROR', 'Message text cannot be empty.');
  }
  const cleanChannel = channel === 'WHATSAPP' ? 'WHATSAPP' : 'IN_SYSTEM';

  const ins = await query(
    `INSERT INTO developer_support_messages
      (tenant_id, sender_type, sender_user_id, sender_name, channel, message_text)
     VALUES ($1,'TENANT_ADMIN',$2,$3,$4,$5)
     RETURNING *`,
    [tenantId, actor.id, actor.fullName, cleanChannel, cleanText]
  );

  const message = ins.rows[0];
  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'DEVELOPER_SUPPORT_MESSAGE_SENT',
    entityType: 'developer_support_messages',
    entityId: message.id,
    afterState: { channel: cleanChannel }
  });

  emitSupportEvent(tenantId, 'support:message', 'developer:support-message', {
    tenantId,
    message
  });

  return { message };
}

async function sendMessageFromDeveloper(developer, tenantId, { messageText }) {
  const cleanText = String(messageText || '').trim();
  if (!cleanText) {
    throw httpError(400, 'VALIDATION_ERROR', 'Message text cannot be empty.');
  }

  const pool = getPrimaryPool();
  const tCheck = await pool.query(`SELECT id, name FROM tenants WHERE id = $1`, [tenantId]);
  if (tCheck.rows.length === 0) {
    throw httpError(404, 'TENANT_NOT_FOUND', 'Organization not found.');
  }

  const ins = await pool.query(
    `INSERT INTO developer_support_messages
      (tenant_id, sender_type, sender_user_id, sender_name, channel, message_text)
     VALUES ($1,'DEVELOPER',$2,$3,'IN_SYSTEM',$4)
     RETURNING *`,
    [tenantId, developer.id, 'GBS Platform Support (Developer Authority)', cleanText]
  );

  const message = ins.rows[0];
  emitSupportEvent(tenantId, 'support:message', 'developer:support-message', {
    tenantId,
    message
  });

  return { message };
}

async function initiateSupportCall({ tenantId, initiatedBy, callerName, callerUserId, callMode = 'VIDEO', usePrimary = false }) {
  const dbQuery = usePrimary ? (...args) => getPrimaryPool().query(...args) : query;

  const tRes = await dbQuery(`SELECT id, name FROM tenants WHERE id = $1`, [tenantId]);
  if (tRes.rows.length === 0) {
    throw httpError(404, 'TENANT_NOT_FOUND', 'Target organization not found.');
  }
  const tenant = tRes.rows[0];

  const callUid = `SUPCALL-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const roomCode = `GBS-SUP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const mode = callMode === 'VOICE' ? 'VOICE' : 'VIDEO';
  const participants = [
    {
      actorType: initiatedBy,
      userId: callerUserId,
      fullName: callerName,
      joinedAt: new Date().toISOString()
    }
  ];

  const ins = await dbQuery(
    `INSERT INTO developer_support_calls
      (call_uid, tenant_id, tenant_name, initiated_by, caller_name, call_mode, room_code, call_status, participants_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'RINGING',$8)
     RETURNING *`,
    [callUid, tenantId, tenant.name, initiatedBy, callerName, mode, roomCode, JSON.stringify(participants)]
  );

  const callSession = ins.rows[0];
  const spokenAnnouncement = initiatedBy === 'DEVELOPER'
    ? `You have an incoming ${mode.toLowerCase()} call from GBS Platform Support`
    : `You have an incoming ${mode.toLowerCase()} call from ${callerName} (${tenant.name})`;

  if (initiatedBy === 'DEVELOPER') {
    emitSupportEvent(tenantId, 'support:call-incoming', 'developer:support-call-outgoing', {
      callUid: callSession.call_uid,
      tenantId,
      tenantName: tenant.name,
      initiatedBy,
      callerName: 'GBS Platform Support',
      callMode: mode,
      roomCode,
      spokenAnnouncement,
      participants
    });
  } else {
    emitSupportEvent(tenantId, 'support:call-outgoing', 'developer:support-call-incoming', {
      callUid: callSession.call_uid,
      tenantId,
      tenantName: tenant.name,
      initiatedBy,
      callerName,
      callMode: mode,
      roomCode,
      spokenAnnouncement,
      participants
    });
  }

  return {
    callSession,
    spokenAnnouncement,
    outgoingRingActive: true
  };
}

async function answerSupportCall({ callUid, actorType, actorId, actorName, tenantId = null, usePrimary = false }) {
  const dbQuery = usePrimary ? (...args) => getPrimaryPool().query(...args) : query;
  const where = tenantId ? 'WHERE call_uid = $1 AND tenant_id = $2' : 'WHERE call_uid = $1';
  const params = tenantId ? [callUid, tenantId] : [callUid];

  const existing = await dbQuery(`SELECT * FROM developer_support_calls ${where}`, params);
  if (existing.rows.length === 0) {
    throw httpError(404, 'CALL_SESSION_NOT_FOUND', 'Support call session not found.');
  }

  const row = existing.rows[0];
  const participants = Array.isArray(row.participants_json) ? [...row.participants_json] : [];
  if (!participants.some((p) => p.actorType === actorType && String(p.userId) === String(actorId))) {
    participants.push({
      actorType,
      userId: actorId,
      fullName: actorName,
      joinedAt: new Date().toISOString()
    });
  }

  const upd = await dbQuery(
    `UPDATE developer_support_calls
     SET call_status = 'ANSWERED',
         answered_at = COALESCE(answered_at, NOW()),
         participants_json = $2
     WHERE call_uid = $1
     RETURNING *`,
    [callUid, JSON.stringify(participants)]
  );

  const updated = upd.rows[0];
  emitSupportEvent(updated.tenant_id, 'support:call-answered', 'developer:support-call-answered', {
    callUid: updated.call_uid,
    tenantId: updated.tenant_id,
    roomCode: updated.room_code,
    participants
  });

  return { callSession: updated, participants };
}

async function endSupportCall({ callUid, tenantId = null, status = 'ENDED', usePrimary = false }) {
  const dbQuery = usePrimary ? (...args) => getPrimaryPool().query(...args) : query;
  const nextStatus = status === 'DECLINED' ? 'DECLINED' : 'ENDED';
  const where = tenantId ? 'WHERE call_uid = $1 AND tenant_id = $2' : 'WHERE call_uid = $1';
  const params = tenantId ? [callUid, tenantId, nextStatus] : [callUid, nextStatus];
  const statusParam = tenantId ? '$3' : '$2';

  const upd = await dbQuery(
    `UPDATE developer_support_calls
     SET call_status = ${statusParam},
         ended_at = NOW()
     ${where}
     RETURNING *`,
    params
  );

  if (upd.rows.length === 0) {
    throw httpError(404, 'CALL_SESSION_NOT_FOUND', 'Support call session not found.');
  }

  const updated = upd.rows[0];
  emitSupportEvent(updated.tenant_id, 'support:call-ended', 'developer:support-call-ended', {
    callUid: updated.call_uid,
    tenantId: updated.tenant_id,
    status: nextStatus
  });

  return { callSession: updated };
}

async function listDeveloperSupportOverview() {
  const pool = getPrimaryPool();
  const [msgsRes, callsRes, adminsRes] = await Promise.all([
    pool.query(
      `SELECT m.*, t.name AS tenant_name, t.tenant_code
       FROM developer_support_messages m
       JOIN tenants t ON t.id = m.tenant_id
       ORDER BY m.created_at DESC
       LIMIT 100`
    ),
    pool.query(
      `SELECT * FROM developer_support_calls
       ORDER BY started_at DESC
       LIMIT 50`
    ),
    pool.query(
      `SELECT t.id AS tenant_id, t.name AS tenant_name, t.tenant_code, t.status,
              u.id AS admin_user_id, u.full_name AS admin_name, u.email AS admin_email
       FROM tenants t
       LEFT JOIN users u ON u.tenant_id = t.id AND u.role_code = 'TENANT_ADMIN' AND u.account_status = 'ACTIVE'
       WHERE t.is_demo_sandbox = FALSE
       ORDER BY t.created_at DESC
       LIMIT 100`
    )
  ]);

  return {
    messages: msgsRes.rows,
    calls: callsRes.rows,
    tenantAdmins: adminsRes.rows
  };
}

module.exports = {
  getTenantSupportChannel,
  sendMessageFromTenantAdmin,
  sendMessageFromDeveloper,
  initiateSupportCall,
  answerSupportCall,
  endSupportCall,
  listDeveloperSupportOverview
};
