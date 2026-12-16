'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getPool, query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');
const { createNotification } = require('../notifications/notification.service');
const { getSocketServer } = require('../realtime/socket.server');
const { UPLOAD_POLICY } = require('../../../storage/uploads/upload-policy');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function buildIceConfiguration() {
  const turnConfigured = Boolean(process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL);
  const iceServers = [
    { urls: process.env.STUN_URL || 'stun:stun.l.google.com:19302' }
  ];
  if (turnConfigured) {
    iceServers.push({
      urls: process.env.TURN_URL,
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL
    });
  }
  return {
    iceServers,
    turnRelayStatus: turnConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
    turnRelayNote: turnConfigured
      ? 'TURN relay configured for restrictive NAT traversal.'
      : 'No external TURN relay configured; WebRTC uses STUN peer-to-peer mesh.',
    signalingNamespace: '/consultation',
    topology: 'WEBRTC_MESH'
  };
}

function generateRoomCode() {
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `GBS-ROOM-${ymd}-${token}`;
}

async function ensureConsultationAccess(tenantId, consultationId) {
  const res = await query(
    `SELECT c.*, rm.vin_or_serial, mm.model_name, mfr.name AS manufacturer_name,
            req_u.full_name AS requester_name, host_u.full_name AS host_engineer_name
     FROM consultations c
     JOIN registered_machines rm ON rm.id = c.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN users req_u ON req_u.id = c.requested_by_user_id
     LEFT JOIN users host_u ON host_u.id = c.host_engineer_id
     WHERE c.id = $1 AND c.tenant_id = $2`,
    [consultationId, tenantId]
  );
  return res.rows[0] || null;
}

async function requestConsultation(tenantId, actor, payload) {
  const mRes = await query(
    `SELECT rm.*, mm.model_name, mfr.name AS manufacturer_name, mg.generation_code
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [payload.machineId, tenantId]
  );
  if (mRes.rows.length === 0) {
    throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found in your organization.');
  }
  const machine = mRes.rows[0];

  const planRes = await query(
    `SELECT sp.live_video_enabled, sp.plan_name
     FROM subscriptions s
     JOIN subscription_plans sp ON sp.id = s.plan_id
     WHERE s.tenant_id = $1`,
    [tenantId]
  );
  if (planRes.rows.length > 0 && !planRes.rows[0].live_video_enabled) {
    throw httpError(403, 'PLAN_FEATURE_UNAVAILABLE', `Plan ${planRes.rows[0].plan_name} does not include live video consultation.`);
  }

  let faultCase = null;
  if (payload.caseId) {
    const fcRes = await query('SELECT * FROM fault_response_cases WHERE id = $1 AND tenant_id = $2', [payload.caseId, tenantId]);
    if (fcRes.rows.length === 0) {
      throw httpError(404, 'CASE_NOT_FOUND', 'Referenced fault response case not found.');
    }
    faultCase = fcRes.rows[0];
  }

  const [latestScanRes, faultsRes, readingsRes] = await Promise.all([
    query('SELECT * FROM diagnostic_scans WHERE tenant_id = $1 AND machine_id = $2 ORDER BY started_at DESC LIMIT 1', [tenantId, machine.id]),
    query(
      `SELECT id, fault_code, subsystem, title, severity, confirmation_status, status, detected_at
       FROM detected_faults WHERE tenant_id = $1 AND machine_id = $2 AND status <> 'RESOLVED_VERIFIED'
       ORDER BY detected_at DESC LIMIT 10`,
      [tenantId, machine.id]
    ),
    query(
      `SELECT sensor_name, sensor_category, measured_value, unit, is_abnormal, cross_sensor_inconsistency, recorded_at
       FROM sensor_readings WHERE tenant_id = $1 AND machine_id = $2
       ORDER BY recorded_at DESC LIMIT 10`,
      [tenantId, machine.id]
    )
  ]);

  const snapshot = {
    capturedAt: new Date().toISOString(),
    machine: {
      id: machine.id,
      manufacturerName: machine.manufacturer_name,
      modelName: machine.model_name,
      generationCode: machine.generation_code,
      vinOrSerial: machine.vin_or_serial,
      diagnosticStatus: machine.diagnostic_status,
      healthScore: machine.health_score
    },
    latestScan: latestScanRes.rows[0] || null,
    activeFaults: faultsRes.rows,
    recentSensorReadings: readingsRes.rows,
    faultCaseId: faultCase ? faultCase.id : null
  };

  const roomCode = generateRoomCode();
  const pool = getPool();
  const client = await pool.connect();
  let consultation;

  try {
    await client.query('BEGIN');
    const cRes = await client.query(
      `INSERT INTO consultations
        (tenant_id, machine_id, case_id, room_code, consultation_mode, requested_by_user_id,
         status, shared_diagnostic_snapshot, guidance_notes)
       VALUES ($1,$2,$3,$4,$5,$6,'REQUESTED',$7,$8)
       RETURNING *`,
      [
        tenantId,
        machine.id,
        payload.caseId || null,
        roomCode,
        payload.consultationMode || 'VIDEO_VOICE_MESH',
        actor.id,
        JSON.stringify(snapshot),
        payload.guidanceNotes || null
      ]
    );
    consultation = cRes.rows[0];

    await client.query(
      `INSERT INTO consultation_participants (consultation_id, user_id, role_in_call, joined_at)
       VALUES ($1, $2, 'REQUESTER', NOW())`,
      [consultation.id, actor.id]
    );

    if (faultCase) {
      await client.query(
        'UPDATE fault_response_cases SET attendance_stage = GREATEST(attendance_stage, 5), updated_at = NOW() WHERE id = $1',
        [faultCase.id]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // Notify qualified tenant engineers / manufacturer techs / admins
  const hostsRes = await query(
    `SELECT id FROM users
     WHERE tenant_id = $1 AND role_code IN ('ENGINEER', 'MANUFACTURER_TECH', 'TENANT_ADMIN')
       AND account_status = 'ACTIVE' AND approval_status = 'APPROVED' AND id <> $2`,
    [tenantId, actor.id]
  );

  for (const h of hostsRes.rows) {
    await createNotification({
      tenantId,
      recipientUserId: h.id,
      category: 'CONSULTATION_INVITE',
      severity: 'HIGH',
      title: `Live Engineering Consultation Requested: ${machine.model_name}`,
      message: `${actor.fullName} requested ${consultation.consultation_mode} support for ${machine.vin_or_serial} (Room ${roomCode}).`,
      actionUrl: `/consultations/${consultation.id}`
    }).catch(() => {});
  }

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('consultation:requested', {
      consultationId: consultation.id,
      roomCode,
      machineId: machine.id,
      mode: consultation.consultation_mode
    });
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'CONSULTATION_REQUESTED',
    entityType: 'consultations',
    entityId: consultation.id,
    afterState: { roomCode, mode: consultation.consultation_mode, machineId: machine.id }
  });

  return {
    consultation,
    webrtcConfig: buildIceConfiguration()
  };
}

async function listConsultations(tenantId, filters = {}) {
  const params = [tenantId];
  const where = ['c.tenant_id = $1'];
  if (filters.status) {
    params.push(filters.status);
    where.push(`c.status = $${params.length}`);
  }
  if (filters.machineId) {
    params.push(filters.machineId);
    where.push(`c.machine_id = $${params.length}`);
  }

  const res = await query(
    `SELECT c.*, rm.vin_or_serial, mm.model_name, mfr.name AS manufacturer_name,
            req_u.full_name AS requester_name, host_u.full_name AS host_engineer_name,
            (SELECT COUNT(*)::int FROM consultation_participants cp WHERE cp.consultation_id = c.id) AS participant_count,
            (SELECT COUNT(*)::int FROM consultation_artifacts ca WHERE ca.consultation_id = c.id) AS artifact_count
     FROM consultations c
     JOIN registered_machines rm ON rm.id = c.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN users req_u ON req_u.id = c.requested_by_user_id
     LEFT JOIN users host_u ON host_u.id = c.host_engineer_id
     WHERE ${where.join(' AND ')}
     ORDER BY c.created_at DESC LIMIT 100`,
    params
  );
  return res.rows;
}

async function getConsultationDetails(tenantId, consultationId) {
  const consultation = await ensureConsultationAccess(tenantId, consultationId);
  if (!consultation) {
    throw httpError(404, 'CONSULTATION_NOT_FOUND', 'Consultation session not found in your organization.');
  }

  const [participantsRes, artifactsRes] = await Promise.all([
    query(
      `SELECT cp.*, u.full_name, u.email, u.role_code
       FROM consultation_participants cp
       JOIN users u ON u.id = cp.user_id
       WHERE cp.consultation_id = $1
       ORDER BY cp.joined_at ASC NULLS LAST`,
      [consultationId]
    ),
    query(
      `SELECT ca.*, u.full_name AS uploaded_by_name, u.role_code AS uploaded_by_role
       FROM consultation_artifacts ca
       JOIN users u ON u.id = ca.uploaded_by_user_id
       WHERE ca.consultation_id = $1
       ORDER BY ca.created_at DESC`,
      [consultationId]
    )
  ]);

  return {
    consultation,
    participants: participantsRes.rows,
    artifacts: artifactsRes.rows,
    webrtcConfig: buildIceConfiguration()
  };
}

async function startConsultationSession(tenantId, actor, consultationId) {
  const consultation = await ensureConsultationAccess(tenantId, consultationId);
  if (!consultation) {
    throw httpError(404, 'CONSULTATION_NOT_FOUND', 'Consultation session not found.');
  }
  if (consultation.status === 'COMPLETED' || consultation.status === 'CANCELLED') {
    throw httpError(422, 'CONSULTATION_CLOSED', `Cannot start a consultation already in ${consultation.status} status.`);
  }

  const updated = await query(
    `UPDATE consultations
     SET status = 'ACTIVE',
         host_engineer_id = COALESCE(host_engineer_id, $3),
         started_at = COALESCE(started_at, NOW())
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [consultationId, tenantId, actor.id]
  );

  await query(
    `INSERT INTO consultation_participants (consultation_id, user_id, role_in_call, joined_at)
     VALUES ($1, $2, 'HOST_ENGINEER', NOW())
     ON CONFLICT (consultation_id, user_id) DO UPDATE SET
       role_in_call = CASE WHEN consultation_participants.role_in_call = 'REQUESTER' THEN 'REQUESTER' ELSE 'HOST_ENGINEER' END,
       joined_at = COALESCE(consultation_participants.joined_at, NOW()),
       left_at = NULL`,
    [consultationId, actor.id]
  );

  const io = getSocketServer();
  if (io) {
    io.of('/consultation').to(`consultation:${consultation.room_code}`).emit('consultation:started', {
      consultationId,
      roomCode: consultation.room_code,
      hostEngineerId: actor.id,
      hostEngineerName: actor.fullName
    });
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'CONSULTATION_STARTED',
    entityType: 'consultations',
    entityId: consultationId
  });

  return {
    consultation: updated.rows[0],
    webrtcConfig: buildIceConfiguration()
  };
}

async function inviteParticipant(tenantId, actor, consultationId, { userId, roleInCall = 'INVITED_TECHNICIAN' }) {
  const consultation = await ensureConsultationAccess(tenantId, consultationId);
  if (!consultation) {
    throw httpError(404, 'CONSULTATION_NOT_FOUND', 'Consultation session not found.');
  }

  const userRes = await query(
    `SELECT id, full_name, email, role_code FROM users WHERE id = $1 AND tenant_id = $2 AND account_status = 'ACTIVE'`,
    [userId, tenantId]
  );
  if (userRes.rows.length === 0) {
    throw httpError(404, 'INVITEE_NOT_FOUND', 'Invited technician/specialist must be an active user within the same tenant.');
  }

  const pRes = await query(
    `INSERT INTO consultation_participants (consultation_id, user_id, role_in_call, invited_by_user_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (consultation_id, user_id) DO UPDATE SET
       role_in_call = EXCLUDED.role_in_call,
       invited_by_user_id = EXCLUDED.invited_by_user_id
     RETURNING *`,
    [consultationId, userId, roleInCall, actor.id]
  );

  await createNotification({
    tenantId,
    recipientUserId: userId,
    category: 'CONSULTATION_INVITE',
    severity: 'HIGH',
    title: `Invited to Live Engineering Mesh: Room ${consultation.room_code}`,
    message: `${actor.fullName} invited you as ${roleInCall} on ${consultation.model_name} (${consultation.vin_or_serial}).`,
    actionUrl: `/consultations/${consultationId}`
  }).catch(() => {});

  return {
    participant: pRes.rows[0],
    invitedUser: userRes.rows[0]
  };
}

async function joinOrLeaveConsultation(tenantId, actor, consultationId, action) {
  const consultation = await ensureConsultationAccess(tenantId, consultationId);
  if (!consultation) {
    throw httpError(404, 'CONSULTATION_NOT_FOUND', 'Consultation session not found.');
  }

  if (action === 'JOIN') {
    const res = await query(
      `INSERT INTO consultation_participants (consultation_id, user_id, role_in_call, joined_at)
       VALUES ($1, $2, 'INVITED_TECHNICIAN', NOW())
       ON CONFLICT (consultation_id, user_id) DO UPDATE SET
         joined_at = COALESCE(consultation_participants.joined_at, NOW()),
         left_at = NULL
       RETURNING *`,
      [consultationId, actor.id]
    );
    return res.rows[0];
  }

  const res = await query(
    `UPDATE consultation_participants
     SET left_at = NOW()
     WHERE consultation_id = $1 AND user_id = $2
     RETURNING *`,
    [consultationId, actor.id]
  );
  return res.rows[0] || { consultationId, userId: actor.id, leftAt: new Date().toISOString() };
}

async function addArtifact(tenantId, actor, consultationId, payload, uploadedFile = null) {
  const consultation = await ensureConsultationAccess(tenantId, consultationId);
  if (!consultation) {
    throw httpError(404, 'CONSULTATION_NOT_FOUND', 'Consultation session not found.');
  }

  let storedUrl = payload.fileUrl || null;
  const meta = { ...(payload.metadata || {}) };

  if (uploadedFile) {
    const targetDir = path.join(UPLOAD_POLICY.directory, 'consultations', String(tenantId));
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    const safeName = `${Date.now()}-${uploadedFile.originalname.replace(/[^A-Za-z0-9._-]/g, '_')}`;
    const destPath = path.join(targetDir, safeName);
    fs.writeFileSync(destPath, uploadedFile.buffer);
    storedUrl = `/storage/uploads/consultations/${tenantId}/${safeName}`;
    meta.originalFilename = uploadedFile.originalname;
    meta.mimeType = uploadedFile.mimetype;
    meta.sizeBytes = uploadedFile.size;
  }

  const res = await query(
    `INSERT INTO consultation_artifacts (consultation_id, uploaded_by_user_id, artifact_type, file_url, caption, metadata)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [consultationId, actor.id, payload.artifactType, storedUrl, payload.caption || null, JSON.stringify(meta)]
  );

  const io = getSocketServer();
  if (io) {
    io.of('/consultation').to(`consultation:${consultation.room_code}`).emit('consultation:artifact-shared', {
      consultationId,
      artifact: res.rows[0]
    });
  }

  return res.rows[0];
}

async function completeConsultationSession(tenantId, actor, consultationId, { guidanceNotes }) {
  const consultation = await ensureConsultationAccess(tenantId, consultationId);
  if (!consultation) {
    throw httpError(404, 'CONSULTATION_NOT_FOUND', 'Consultation session not found.');
  }

  const res = await query(
    `UPDATE consultations
     SET status = 'COMPLETED',
         ended_at = NOW(),
         guidance_notes = COALESCE($3, guidance_notes)
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [consultationId, tenantId, guidanceNotes || null]
  );

  const io = getSocketServer();
  if (io) {
    io.of('/consultation').to(`consultation:${consultation.room_code}`).emit('consultation:ended', {
      consultationId,
      roomCode: consultation.room_code,
      endedBy: actor.fullName
    });
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'CONSULTATION_COMPLETED',
    entityType: 'consultations',
    entityId: consultationId,
    afterState: { status: 'COMPLETED' }
  });

  return res.rows[0];
}

module.exports = {
  requestConsultation,
  listConsultations,
  getConsultationDetails,
  startConsultationSession,
  inviteParticipant,
  joinOrLeaveConsultation,
  addArtifact,
  completeConsultationSession
};
