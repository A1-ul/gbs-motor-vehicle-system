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

function emitConferenceEvent(tenantId, eventName, payload) {
  const io = getSocketServer();
  if (!io) return;
  io.of('/telemetry').to(`tenant:${tenantId}`).emit(eventName, payload);
}

async function createConferenceRoom(tenantId, actor, { title, callMode = 'VIDEO' }) {
  const roomCode = `CONF-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const mode = callMode === 'VOICE' ? 'VOICE' : 'VIDEO';
  const participants = [
    {
      userId: actor.id,
      fullName: actor.fullName,
      roleCode: actor.roleCode,
      joinedAt: new Date().toISOString()
    }
  ];

  const ins = await query(
    `INSERT INTO organization_conference_rooms
      (room_code, tenant_id, title, call_mode, host_user_id, host_name, status, participants_json)
     VALUES ($1,$2,$3,$4,$5,$6,'RINGING',$7)
     RETURNING *`,
    [roomCode, tenantId, String(title || 'Engineering Team Conference').trim(), mode, actor.id, actor.fullName, JSON.stringify(participants)]
  );

  const room = ins.rows[0];
  const spokenAnnouncement = `You have an incoming ${mode.toLowerCase()} conference call from ${actor.fullName}`;

  emitConferenceEvent(tenantId, 'conference:incoming', {
    roomCode: room.room_code,
    title: room.title,
    callMode: room.call_mode,
    hostUserId: actor.id,
    hostName: actor.fullName,
    spokenAnnouncement,
    participants
  });

  return {
    conference: room,
    spokenAnnouncement,
    participants
  };
}

async function listConferenceRooms(tenantId) {
  const res = await query(
    `SELECT * FROM organization_conference_rooms
     WHERE tenant_id = $1
     ORDER BY created_at DESC
     LIMIT 30`,
    [tenantId]
  );
  return res.rows;
}

async function getConferenceRoom(tenantId, roomCode) {
  const res = await query(
    `SELECT * FROM organization_conference_rooms WHERE tenant_id = $1 AND room_code = $2`,
    [tenantId, roomCode]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'CONFERENCE_NOT_FOUND', 'Conference room not found in your organization.');
  }
  return res.rows[0];
}

async function joinConferenceRoom(tenantId, actor, roomCode) {
  const room = await getConferenceRoom(tenantId, roomCode);
  if (room.status === 'ENDED') {
    throw httpError(422, 'CONFERENCE_ENDED', 'This conference call has already ended.');
  }

  const participants = Array.isArray(room.participants_json) ? [...room.participants_json] : [];
  if (!participants.some((p) => String(p.userId) === String(actor.id))) {
    participants.push({
      userId: actor.id,
      fullName: actor.fullName,
      roleCode: actor.roleCode,
      joinedAt: new Date().toISOString()
    });
  }

  const upd = await query(
    `UPDATE organization_conference_rooms
     SET status = 'ACTIVE',
         participants_json = $3
     WHERE tenant_id = $1 AND room_code = $2
     RETURNING *`,
    [tenantId, roomCode, JSON.stringify(participants)]
  );

  emitConferenceEvent(tenantId, 'conference:participants-updated', {
    roomCode,
    status: 'ACTIVE',
    participants
  });

  return { conference: upd.rows[0], participants };
}

async function leaveConferenceRoom(tenantId, actor, roomCode) {
  const room = await getConferenceRoom(tenantId, roomCode);
  const current = Array.isArray(room.participants_json) ? room.participants_json : [];
  const remaining = current.filter((p) => String(p.userId) !== String(actor.id));

  const upd = await query(
    `UPDATE organization_conference_rooms
     SET participants_json = $3
     WHERE tenant_id = $1 AND room_code = $2
     RETURNING *`,
    [tenantId, roomCode, JSON.stringify(remaining)]
  );

  emitConferenceEvent(tenantId, 'conference:participants-updated', {
    roomCode,
    status: upd.rows[0].status,
    participants: remaining
  });

  return { conference: upd.rows[0], participants: remaining };
}

async function endConferenceRoom(tenantId, actor, roomCode) {
  const room = await getConferenceRoom(tenantId, roomCode);
  const upd = await query(
    `UPDATE organization_conference_rooms
     SET status = 'ENDED',
         ended_at = NOW()
     WHERE tenant_id = $1 AND room_code = $2
     RETURNING *`,
    [tenantId, roomCode]
  );

  emitConferenceEvent(tenantId, 'conference:participants-updated', {
    roomCode: room.room_code,
    status: 'ENDED',
    endedBy: actor.fullName,
    participants: []
  });

  return { conference: upd.rows[0] };
}

module.exports = {
  createConferenceRoom,
  listConferenceRooms,
  getConferenceRoom,
  joinConferenceRoom,
  leaveConferenceRoom,
  endConferenceRoom
};
