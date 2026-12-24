'use strict';

const crypto = require('crypto');
const { query } = require('../config/database');
const { getSocketServer } = require('../realtime/socket.server');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.status = statusCode;
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function emitTenantCallEvent(tenantId, eventName, payload) {
  const io = getSocketServer();
  if (!io) return;
  io.of('/telemetry').to(`tenant:${tenantId}`).emit(eventName, payload);
}

async function initiateCall({ tenantId, callerUser, calleeUserId = null, callMode = 'VIDEO', roomCode = null }) {
  let calleeName = 'Organization Conference';
  if (calleeUserId) {
    const uRes = await query(
      `SELECT id, full_name, role_code FROM users WHERE id = $1 AND tenant_id = $2`,
      [calleeUserId, tenantId]
    );
    if (uRes.rows.length === 0) {
      throw httpError(404, 'USER_NOT_FOUND', 'Target colleague not found in your organization.');
    }
    calleeName = uRes.rows[0].full_name;
  }

  const callUid = `CALL-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const finalRoomCode = roomCode || `GBS-CALL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const initialParticipants = [
    {
      userId: callerUser.id,
      fullName: callerUser.fullName,
      roleCode: callerUser.roleCode,
      joinedAt: new Date().toISOString()
    }
  ];

  const ins = await query(
    `INSERT INTO system_call_sessions
      (call_uid, tenant_id, caller_user_id, caller_name, caller_role,
       callee_user_id, callee_name, call_mode, room_code, call_status, participants_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'RINGING',$10)
     RETURNING *`,
    [
      callUid,
      tenantId,
      callerUser.id,
      callerUser.fullName,
      callerUser.roleCode,
      calleeUserId,
      calleeName,
      callMode,
      finalRoomCode,
      JSON.stringify(initialParticipants)
    ]
  );

  const session = ins.rows[0];
  const spokenAnnouncement = `You have an incoming ${callMode === 'VOICE' ? 'voice' : 'video'} call from ${callerUser.fullName}`;

  emitTenantCallEvent(tenantId, 'call:incoming', {
    callUid: session.call_uid,
    tenantId,
    callerUserId: callerUser.id,
    callerName: callerUser.fullName,
    callerRole: callerUser.roleCode,
    calleeUserId,
    calleeName,
    callMode: session.call_mode,
    roomCode: session.room_code,
    spokenAnnouncement,
    participants: initialParticipants
  });

  return {
    callSession: session,
    spokenAnnouncement,
    outgoingRingActive: true
  };
}

async function answerCall({ tenantId, actor, callUid }) {
  const existing = await query(
    `SELECT * FROM system_call_sessions WHERE call_uid = $1 AND tenant_id = $2`,
    [callUid, tenantId]
  );
  if (existing.rows.length === 0) {
    throw httpError(404, 'CALL_SESSION_NOT_FOUND', 'Call session not found in your organization.');
  }

  const row = existing.rows[0];
  const list = Array.isArray(row.participants_json) ? [...row.participants_json] : [];
  if (!list.some((p) => String(p.userId) === String(actor.id))) {
    list.push({
      userId: actor.id,
      fullName: actor.fullName,
      roleCode: actor.roleCode,
      joinedAt: new Date().toISOString()
    });
  }

  const upd = await query(
    `UPDATE system_call_sessions
     SET call_status = 'ANSWERED',
         answered_at = COALESCE(answered_at, NOW()),
         participants_json = $3
     WHERE call_uid = $1 AND tenant_id = $2
     RETURNING *`,
    [callUid, tenantId, JSON.stringify(list)]
  );

  const updated = upd.rows[0];
  emitTenantCallEvent(tenantId, 'call:answered', {
    callUid: updated.call_uid,
    roomCode: updated.room_code,
    answeredBy: { userId: actor.id, fullName: actor.fullName, roleCode: actor.roleCode },
    participants: list
  });

  return {
    callSession: updated,
    participants: list
  };
}

async function endCall({ tenantId, actor, callUid, status = 'ENDED' }) {
  const nextStatus = status === 'DECLINED' ? 'DECLINED' : 'ENDED';
  const upd = await query(
    `UPDATE system_call_sessions
     SET call_status = $3,
         ended_at = NOW()
     WHERE call_uid = $1 AND tenant_id = $2
     RETURNING *`,
    [callUid, tenantId, nextStatus]
  );

  if (upd.rows.length === 0) {
    throw httpError(404, 'CALL_SESSION_NOT_FOUND', 'Call session not found.');
  }

  emitTenantCallEvent(tenantId, 'call:ended', {
    callUid,
    status: nextStatus,
    endedBy: { userId: actor.id, fullName: actor.fullName }
  });

  return { callSession: upd.rows[0] };
}

async function getCallSession({ tenantId, callUid }) {
  const res = await query(
    `SELECT * FROM system_call_sessions WHERE call_uid = $1 AND tenant_id = $2`,
    [callUid, tenantId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'CALL_SESSION_NOT_FOUND', 'Call session not found.');
  }
  return res.rows[0];
}

async function listActiveCalls(tenantId) {
  const res = await query(
    `SELECT * FROM system_call_sessions
     WHERE tenant_id = $1
       AND call_status IN ('RINGING', 'ANSWERED')
       AND started_at >= NOW() - INTERVAL '4 hours'
     ORDER BY started_at DESC
     LIMIT 25`,
    [tenantId]
  );
  return res.rows;
}

module.exports = {
  initiateCall,
  answerCall,
  endCall,
  getCallSession,
  listActiveCalls
};
