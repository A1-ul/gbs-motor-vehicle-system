'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { query } = require('../../config/database');
const { config } = require('../../config/env');
const { sha256Hex, randomHex } = require('../../security/crypto.service');
const devRepo = require('../../developer/developer.repository');
const { getSocketServer } = require('../../realtime/socket.server');

const ROOM_TOKEN_TTL_SECONDS = 10 * 60; // Short-lived 10-minute WebRTC room token

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function generateRoomUid() {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `CONF-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function getInfrastructureStatus() {
  const sfuUrl = String(process.env.WEBRTC_SFU_URL || '').trim();
  const turnUrl = String(process.env.WEBRTC_TURN_URL || '').trim();
  const turnUser = String(process.env.WEBRTC_TURN_USERNAME || '').trim();
  const turnCred = String(process.env.WEBRTC_TURN_CREDENTIAL || '').trim();
  const stunRaw = String(process.env.WEBRTC_STUN_URLS || 'stun:stun.l.google.com:19302').trim();

  const sfuConfigured = Boolean(sfuUrl);
  const turnConfigured = Boolean(turnUrl && turnUser && turnCred);

  return {
    architecture: sfuConfigured ? 'WEBRTC_SFU' : 'WEBRTC_SIGNALING_READY_AWAITING_SFU',
    sfuConfigured,
    sfuEndpointConfigured: sfuConfigured,
    stunServersCount: stunRaw.split(',').filter(Boolean).length,
    turnRelayConfigured: turnConfigured,
    signalingNamespace: '/consultation',
    recordingDisabledByDefault: true,
    simulatedCallsForbidden: true,
    requiredEnvVars: ['WEBRTC_SFU_URL', 'WEBRTC_TURN_URL', 'WEBRTC_TURN_USERNAME', 'WEBRTC_TURN_CREDENTIAL']
  };
}

function buildScopedIceServers() {
  const stunUrls = String(process.env.WEBRTC_STUN_URLS || 'stun:stun.l.google.com:19302')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const iceServers = [{ urls: stunUrls }];
  if (process.env.WEBRTC_TURN_URL && process.env.WEBRTC_TURN_USERNAME && process.env.WEBRTC_TURN_CREDENTIAL) {
    iceServers.push({
      urls: String(process.env.WEBRTC_TURN_URL).trim(),
      username: String(process.env.WEBRTC_TURN_USERNAME).trim(),
      credential: String(process.env.WEBRTC_TURN_CREDENTIAL).trim()
    });
  }
  return iceServers;
}

function signShortLivedRoomToken({ roomUid, roomId, participantId, participantRole, displayName, admitted }) {
  return jwt.sign(
    {
      scope: 'GBS_CONFERENCE_ROOM',
      roomUid,
      roomId,
      participantId,
      participantRole,
      displayName,
      admitted: Boolean(admitted)
    },
    config.security.developerJwtSecret,
    { expiresIn: ROOM_TOKEN_TTL_SECONDS, issuer: 'gbs-central-conferencing' }
  );
}

async function logConferenceEvent({ roomId, participantId = null, actorDeveloperId = null, eventType, details = {} }) {
  await query(
    `INSERT INTO cde_conference_events (room_id, participant_id, actor_developer_id, event_type, details_json)
     VALUES ($1,$2,$3,$4,$5)`,
    [roomId, participantId, actorDeveloperId, eventType, JSON.stringify(details)]
  );
}

async function findRoomByUidOrId(roomUidOrId) {
  const val = String(roomUidOrId || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const res = await query(
    `SELECT * FROM cde_conference_rooms WHERE ${isUuid ? 'id = $1' : 'room_uid = $1'} LIMIT 1`,
    [val]
  );
  return res.rows[0] || null;
}

async function scheduleOrCreateRoom(actor, payload, { ipAddress = null } = {}) {
  const recordingEnabled = payload.recordingEnabled === true;
  if (recordingEnabled) {
    if (
      payload.recordingAuthorized !== true ||
      payload.recordingDisclosed !== true ||
      payload.recordingLegallyPermitted !== true
    ) {
      throw httpError(
        403,
        'RECORDING_SAFEGUARDS_REQUIRED',
        'Meeting recording is disabled by default and requires explicit authorization, participant disclosure, and legal permission.'
      );
    }
  }

  const roomUid = generateRoomUid();
  const infra = getInfrastructureStatus();
  const ins = await query(
    `INSERT INTO cde_conference_rooms
      (room_uid, title, call_mode, status, host_developer_id, scheduled_for, sfu_topology,
       waiting_room_enabled, recording_enabled, recording_authorized, recording_disclosed, recording_legally_permitted)
     VALUES ($1,$2,$3,'SCHEDULED',$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [
      roomUid,
      payload.title.trim(),
      String(payload.callMode || 'VIDEO_AND_VOICE').toUpperCase(),
      actor.id,
      payload.scheduledFor ? new Date(payload.scheduledFor) : new Date(),
      infra.sfuConfigured ? 'WEBRTC_SFU' : 'WEBRTC_MESH_FALLBACK',
      payload.waitingRoomEnabled !== false,
      recordingEnabled,
      recordingEnabled,
      recordingEnabled,
      recordingEnabled
    ]
  );
  const room = ins.rows[0];

  // Register Developer Host participant automatically
  const hostPart = await query(
    `INSERT INTO cde_conference_participants
      (room_id, participant_role, display_name, email, admission_status, admitted_by, admitted_at)
     VALUES ($1,'DEVELOPER_HOST',$2,$3,'ADMITTED',$4,NOW())
     RETURNING *`,
    [room.id, actor.fullName || 'GBS Developer Host', actor.email, actor.id]
  );

  await logConferenceEvent({
    roomId: room.id,
    participantId: hostPart.rows[0].id,
    actorDeveloperId: actor.id,
    eventType: 'ROOM_SCHEDULED',
    details: { callMode: room.call_mode, recordingEnabled: room.recording_enabled, waitingRoomEnabled: room.waiting_room_enabled }
  });

  let issuedInvitations = [];
  if (Array.isArray(payload.tenantIds) && payload.tenantIds.length > 0) {
    const invRes = await inviteTenantsToRoom(actor, room.room_uid, { tenantIds: payload.tenantIds }, { ipAddress });
    issuedInvitations = invRes.invitations;
  }

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_CONFERENCE_ROOM_CREATED',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, roomUid, callMode: room.call_mode, invitedCount: issuedInvitations.length }
  });

  return {
    room,
    hostParticipant: hostPart.rows[0],
    invitations: issuedInvitations,
    infrastructure: infra
  };
}

async function inviteTenantsToRoom(actor, roomUidOrId, { tenantIds = [], customInvitees = [] }, { ipAddress = null } = {}) {
  const room = await findRoomByUidOrId(roomUidOrId);
  if (!room) throw httpError(404, 'CONFERENCE_ROOM_NOT_FOUND', 'Conference room not found.');
  if (room.status === 'ENDED' || room.status === 'CANCELLED') {
    throw httpError(409, 'CONFERENCE_ROOM_CLOSED', `Cannot invite participants to a ${room.status} room.`);
  }

  const invitations = [];

  if (Array.isArray(tenantIds) && tenantIds.length > 0) {
    const tRes = await query('SELECT * FROM cde_global_tenants WHERE id = ANY($1::uuid[])', [tenantIds]);
    for (const t of tRes.rows) {
      const rawInviteCode = `gbsm_${randomHex(16)}`;
      const ins = await query(
        `INSERT INTO cde_conference_participants
          (room_id, global_tenant_id, registered_system_id, participant_role, display_name, email, invite_code_hash, admission_status)
         VALUES ($1,$2,$3,'TENANT_INVITEE',$4,$5,$6,'INVITED')
         RETURNING id, room_id, global_tenant_id, display_name, email, admission_status, created_at`,
        [room.id, t.id, t.registered_system_id, `${t.admin_full_name} (${t.organization_name})`, t.admin_email, sha256Hex(rawInviteCode)]
      );
      invitations.push({ participant: ins.rows[0], inviteCodeOnce: rawInviteCode, tenantCode: t.tenant_code });
      await logConferenceEvent({
        roomId: room.id,
        participantId: ins.rows[0].id,
        actorDeveloperId: actor.id,
        eventType: 'INVITE_ISSUED',
        details: { tenantCode: t.tenant_code, email: t.admin_email }
      });
    }
  }

  for (const inv of customInvitees || []) {
    const rawInviteCode = `gbsm_${randomHex(16)}`;
    const ins = await query(
      `INSERT INTO cde_conference_participants
        (room_id, participant_role, display_name, email, invite_code_hash, admission_status)
       VALUES ($1,'TENANT_INVITEE',$2,$3,$4,'INVITED')
       RETURNING id, room_id, display_name, email, admission_status, created_at`,
      [room.id, inv.displayName.trim(), inv.email.trim().toLowerCase(), sha256Hex(rawInviteCode)]
    );
    invitations.push({ participant: ins.rows[0], inviteCodeOnce: rawInviteCode });
  }

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_CONFERENCE_INVITATIONS_ISSUED',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, roomUid: room.room_uid, count: invitations.length }
  });

  return { roomUid: room.room_uid, invitations };
}

/**
 * Issues a short-lived signed WebRTC meeting room token strictly to authorized developers or invited tenants.
 * Unauthorized callers and removed participants are rejected with 403 and logged.
 */
async function issueRoomJoinToken(roomUidOrId, { inviteCode = null, developerActor = null } = {}, { ipAddress = null } = {}) {
  const room = await findRoomByUidOrId(roomUidOrId);
  if (!room) throw httpError(404, 'CONFERENCE_ROOM_NOT_FOUND', 'Conference room not found.');
  if (room.status === 'ENDED' || room.status === 'CANCELLED') {
    throw httpError(410, 'CONFERENCE_ROOM_CLOSED', `Meeting room ${room.room_uid} has already ended.`);
  }

  let participant = null;

  if (developerActor) {
    const pRes = await query(
      'SELECT * FROM cde_conference_participants WHERE room_id = $1 AND LOWER(email) = LOWER($2) LIMIT 1',
      [room.id, developerActor.email]
    );
    if (pRes.rows.length > 0) {
      participant = pRes.rows[0];
    } else {
      const ins = await query(
        `INSERT INTO cde_conference_participants
          (room_id, participant_role, display_name, email, admission_status, admitted_by, admitted_at)
         VALUES ($1,'DEVELOPER_COHOST',$2,$3,'ADMITTED',$4,NOW())
         RETURNING *`,
        [room.id, developerActor.fullName || developerActor.email, developerActor.email, developerActor.id]
      );
      participant = ins.rows[0];
    }
  } else {
    const code = String(inviteCode || '').trim();
    if (!code) {
      await logConferenceEvent({ roomId: room.id, eventType: 'UNAUTHORIZED_JOIN_BLOCKED', details: { ipAddress, reason: 'MISSING_INVITE_CODE' } });
      throw httpError(403, 'UNAUTHORIZED_CONFERENCE_PARTICIPANT', 'Valid meeting invitation code or developer authentication is required.');
    }
    const pRes = await query(
      'SELECT * FROM cde_conference_participants WHERE room_id = $1 AND invite_code_hash = $2 LIMIT 1',
      [room.id, sha256Hex(code)]
    );
    if (pRes.rows.length === 0) {
      await logConferenceEvent({ roomId: room.id, eventType: 'UNAUTHORIZED_JOIN_BLOCKED', details: { ipAddress, reason: 'INVALID_INVITE_CODE' } });
      throw httpError(403, 'UNAUTHORIZED_CONFERENCE_PARTICIPANT', 'Invalid meeting invitation code — unauthorized participant blocked.');
    }
    participant = pRes.rows[0];
  }

  if (participant.admission_status === 'REMOVED' || participant.admission_status === 'REVOKED') {
    await logConferenceEvent({
      roomId: room.id,
      participantId: participant.id,
      eventType: 'UNAUTHORIZED_JOIN_BLOCKED',
      details: { ipAddress, reason: `STATUS_${participant.admission_status}` }
    });
    throw httpError(403, 'PARTICIPANT_REMOVED', 'Access denied: this participant has been removed or revoked from this meeting.');
  }

  let nextStatus = participant.admission_status;
  if (participant.admission_status === 'INVITED') {
    nextStatus = room.waiting_room_enabled ? 'WAITING_ROOM' : 'ADMITTED';
  }

  const updPart = await query(
    `UPDATE cde_conference_participants
     SET admission_status = $2, last_joined_at = NOW(), updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [participant.id, nextStatus]
  );
  participant = updPart.rows[0];

  if (room.status === 'SCHEDULED' && (developerActor || nextStatus === 'ADMITTED')) {
    await query("UPDATE cde_conference_rooms SET status = 'ACTIVE', started_at = COALESCE(started_at, NOW()), updated_at = NOW() WHERE id = $1", [room.id]);
  }

  await logConferenceEvent({
    roomId: room.id,
    participantId: participant.id,
    actorDeveloperId: developerActor?.id || null,
    eventType: 'PARTICIPANT_JOINED',
    details: { admissionStatus: participant.admission_status, ipAddress }
  });

  const roomToken = signShortLivedRoomToken({
    roomUid: room.room_uid,
    roomId: room.id,
    participantId: participant.id,
    participantRole: participant.participant_role,
    displayName: participant.display_name,
    admitted: participant.admission_status === 'ADMITTED'
  });

  return {
    roomUid: room.room_uid,
    callMode: room.call_mode,
    recordingEnabled: room.recording_enabled,
    participant: {
      id: participant.id,
      displayName: participant.display_name,
      role: participant.participant_role,
      admissionStatus: participant.admission_status
    },
    roomToken,
    tokenExpiresInSeconds: ROOM_TOKEN_TTL_SECONDS,
    iceServers: buildScopedIceServers(),
    sfuUrl: process.env.WEBRTC_SFU_URL ? String(process.env.WEBRTC_SFU_URL).trim() : null,
    signalingNamespace: '/consultation'
  };
}

async function admitParticipant(actor, roomUidOrId, participantId, { ipAddress = null } = {}) {
  const room = await findRoomByUidOrId(roomUidOrId);
  if (!room) throw httpError(404, 'CONFERENCE_ROOM_NOT_FOUND', 'Conference room not found.');

  const upd = await query(
    `UPDATE cde_conference_participants
     SET admission_status = 'ADMITTED', admitted_by = $3, admitted_at = NOW(), updated_at = NOW()
     WHERE id = $1 AND room_id = $2 AND admission_status IN ('INVITED', 'WAITING_ROOM')
     RETURNING *`,
    [participantId, room.id, actor.id]
  );
  if (upd.rowCount === 0) {
    throw httpError(404, 'PARTICIPANT_NOT_WAITING', 'Participant not found or cannot be admitted from current status.');
  }

  await query("UPDATE cde_conference_rooms SET status = 'ACTIVE', started_at = COALESCE(started_at, NOW()), updated_at = NOW() WHERE id = $1 AND status = 'SCHEDULED'", [room.id]);

  await logConferenceEvent({
    roomId: room.id,
    participantId,
    actorDeveloperId: actor.id,
    eventType: 'PARTICIPANT_ADMITTED',
    details: { ipAddress }
  });

  return { participant: upd.rows[0] };
}

async function updateMediaControls(actor, roomUidOrId, participantId, { cameraEnabled, micEnabled, screenShareEnabled }) {
  const room = await findRoomByUidOrId(roomUidOrId);
  if (!room) throw httpError(404, 'CONFERENCE_ROOM_NOT_FOUND', 'Conference room not found.');

  if (room.call_mode === 'VOICE_ONLY' && (cameraEnabled === true || screenShareEnabled === true)) {
    throw httpError(400, 'VIDEO_DISABLED_IN_VOICE_ROOM', 'Camera and screen sharing are disabled in VOICE_ONLY rooms.');
  }

  const upd = await query(
    `UPDATE cde_conference_participants
     SET camera_enabled = COALESCE($3, camera_enabled),
         mic_enabled = COALESCE($4, mic_enabled),
         screen_share_enabled = COALESCE($5, screen_share_enabled),
         updated_at = NOW()
     WHERE id = $1 AND room_id = $2
     RETURNING *`,
    [participantId, room.id, cameraEnabled ?? null, micEnabled ?? null, screenShareEnabled ?? null]
  );
  if (upd.rowCount === 0) {
    throw httpError(404, 'PARTICIPANT_NOT_FOUND', 'Participant not found in this room.');
  }

  await logConferenceEvent({
    roomId: room.id,
    participantId,
    actorDeveloperId: actor.id,
    eventType: 'MEDIA_CONTROLS_UPDATED',
    details: {
      cameraEnabled: upd.rows[0].camera_enabled,
      micEnabled: upd.rows[0].mic_enabled,
      screenShareEnabled: upd.rows[0].screen_share_enabled
    }
  });

  return { participant: upd.rows[0] };
}

async function recordConnectionQuality(roomUidOrId, participantId, quality) {
  const room = await findRoomByUidOrId(roomUidOrId);
  if (!room) throw httpError(404, 'CONFERENCE_ROOM_NOT_FOUND', 'Conference room not found.');

  const snapshot = {
    rttMs: Number(quality.rttMs ?? 0),
    packetLossPercent: Number(quality.packetLossPercent ?? 0),
    bitrateKbps: Number(quality.bitrateKbps ?? 0),
    qualityTier: quality.qualityTier || (Number(quality.rttMs || 0) < 120 && Number(quality.packetLossPercent || 0) < 2 ? 'EXCELLENT' : 'FAIR'),
    measuredAt: new Date().toISOString()
  };

  const upd = await query(
    `UPDATE cde_conference_participants
     SET connection_quality_json = $3, updated_at = NOW()
     WHERE id = $1 AND room_id = $2
     RETURNING id, display_name, connection_quality_json`,
    [participantId, room.id, JSON.stringify(snapshot)]
  );
  if (upd.rowCount === 0) throw httpError(404, 'PARTICIPANT_NOT_FOUND', 'Participant not found.');

  return { participant: upd.rows[0] };
}

async function removeParticipant(actor, roomUidOrId, participantId, { reason = 'Removed by Developer Host' }, { ipAddress = null } = {}) {
  const room = await findRoomByUidOrId(roomUidOrId);
  if (!room) throw httpError(404, 'CONFERENCE_ROOM_NOT_FOUND', 'Conference room not found.');

  const upd = await query(
    `UPDATE cde_conference_participants
     SET admission_status = 'REMOVED',
         camera_enabled = FALSE,
         mic_enabled = FALSE,
         screen_share_enabled = FALSE,
         removed_by = $3,
         removed_at = NOW(),
         removal_reason = $4,
         updated_at = NOW()
     WHERE id = $1 AND room_id = $2
     RETURNING *`,
    [participantId, room.id, actor.id, reason]
  );
  if (upd.rowCount === 0) throw httpError(404, 'PARTICIPANT_NOT_FOUND', 'Participant not found.');

  await logConferenceEvent({
    roomId: room.id,
    participantId,
    actorDeveloperId: actor.id,
    eventType: 'PARTICIPANT_REMOVED',
    details: { reason, ipAddress }
  });

  const io = getSocketServer();
  if (io) {
    io.of('/developer').emit('developer:conference-participant-removed', {
      roomUid: room.room_uid,
      participantId,
      reason
    });
  }

  return { participant: upd.rows[0] };
}

async function terminateMeeting(actor, roomUidOrId, { reason = 'Meeting concluded by Developer Host' } = {}, { ipAddress = null } = {}) {
  const room = await findRoomByUidOrId(roomUidOrId);
  if (!room) throw httpError(404, 'CONFERENCE_ROOM_NOT_FOUND', 'Conference room not found.');

  const upd = await query(
    `UPDATE cde_conference_rooms
     SET status = 'ENDED', ended_at = NOW(), termination_reason = $2, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [room.id, reason]
  );

  await query(
    `UPDATE cde_conference_participants
     SET camera_enabled = FALSE, mic_enabled = FALSE, screen_share_enabled = FALSE,
         admission_status = CASE WHEN admission_status IN ('INVITED', 'WAITING_ROOM') THEN 'REVOKED' ELSE admission_status END,
         updated_at = NOW()
     WHERE room_id = $1`,
    [room.id]
  );

  await logConferenceEvent({
    roomId: room.id,
    actorDeveloperId: actor.id,
    eventType: 'MEETING_TERMINATED',
    details: { reason, ipAddress }
  });

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_CONFERENCE_MEETING_TERMINATED',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, roomUid: room.room_uid, reason }
  });

  return { room: upd.rows[0] };
}

async function listMeetings({ status = null } = {}) {
  const params = [];
  const where = status ? (params.push(String(status).toUpperCase()), 'WHERE r.status = $1') : '';
  const res = await query(
    `SELECT r.*,
            d.email AS host_email,
            (SELECT COUNT(*)::int FROM cde_conference_participants p WHERE p.room_id = r.id) AS participant_count
     FROM cde_conference_rooms r
     JOIN cde_developer_identities d ON d.id = r.host_developer_id
     ${where}
     ORDER BY r.scheduled_for DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function getMeetingDetail(roomUidOrId) {
  const room = await findRoomByUidOrId(roomUidOrId);
  if (!room) throw httpError(404, 'CONFERENCE_ROOM_NOT_FOUND', 'Conference room not found.');

  const [partsRes, eventsRes] = await Promise.all([
    query(
      `SELECT id, room_id, global_tenant_id, registered_system_id, participant_role, display_name, email,
              admission_status, camera_enabled, mic_enabled, screen_share_enabled, connection_quality_json,
              admitted_at, removed_at, removal_reason, last_joined_at, created_at
       FROM cde_conference_participants
       WHERE room_id = $1
       ORDER BY created_at ASC`,
      [room.id]
    ),
    query('SELECT * FROM cde_conference_events WHERE room_id = $1 ORDER BY occurred_at DESC LIMIT 200', [room.id])
  ]);

  return {
    room,
    participants: partsRes.rows,
    events: eventsRes.rows
  };
}

module.exports = {
  getInfrastructureStatus,
  scheduleOrCreateRoom,
  inviteTenantsToRoom,
  issueRoomJoinToken,
  admitParticipant,
  updateMediaControls,
  recordConnectionQuality,
  removeParticipant,
  terminateMeeting,
  listMeetings,
  getMeetingDetail
};
