'use strict';

const crypto = require('crypto');
const { query } = require('../config/database');
const { getSocketServer } = require('../realtime/socket.server');

const MAX_FOOTAGE_DATA_URL_LENGTH = 6 * 1024 * 1024;
const MAX_SNAPSHOT_DATA_URL_LENGTH = 900 * 1024;

function sanitizeMediaDataUrl(raw, { allowVideo = true } = {}) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const pattern = allowVideo
    ? /^data:(video\/(webm|mp4|quicktime|x-matroska)|image\/(jpeg|jpg|png|webp))(;[a-z0-9=.,+-]+)*;base64,[A-Za-z0-9+/=]+$/i
    : /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
  if (!pattern.test(trimmed)) {
    return null;
  }
  const limit = allowVideo ? MAX_FOOTAGE_DATA_URL_LENGTH : MAX_SNAPSHOT_DATA_URL_LENGTH;
  return trimmed.length <= limit ? trimmed : null;
}

function estimateBase64Bytes(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return 0;
  const idx = dataUrl.indexOf('base64,');
  if (idx === -1) return 0;
  const b64 = dataUrl.slice(idx + 7);
  return Math.max(0, Math.floor((b64.length * 3) / 4));
}

function extractMimeType(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const m = dataUrl.match(/^data:([^;]+)/i);
  return m ? m[1].toLowerCase() : null;
}

function emitTenantCctvEvent(tenantId, eventName, payload) {
  try {
    const io = getSocketServer();
    if (!io) return;
    io.of('/telemetry').to(`tenant:${tenantId}`).emit(eventName, {
      ...payload,
      tenantId,
      emittedAt: new Date().toISOString()
    });
  } catch (_) {}
}

async function registerOrHeartbeatFeed(tenantId, userId, payload) {
  const cleanLabel = String(payload.cameraLabel || 'Workshop Camera').trim().slice(0, 160);
  const cleanZone = String(payload.locationZone || 'Main Workshop Bay').trim().slice(0, 160);
  const facingMode = String(payload.facingMode || 'environment').trim().slice(0, 32);
  const rawDeviceId = String(payload.deviceId || `${userId}:${cleanLabel}`).trim();
  const deviceIdHash = crypto.createHash('sha256').update(rawDeviceId).digest('hex').slice(0, 48);
  const cleanSnap = sanitizeMediaDataUrl(payload.latestSnapshotDataUrl, { allowVideo: false });

  const existing = await query(
    `SELECT id FROM cctv_camera_feeds
     WHERE tenant_id = $1 AND device_id_hash = $2
     LIMIT 1`,
    [tenantId, deviceIdHash]
  );

  let row;
  if (existing.rows.length > 0) {
    const upd = await query(
      `UPDATE cctv_camera_feeds
       SET registered_by = $3,
           machine_id = COALESCE($4, machine_id),
           camera_label = $5,
           device_type = $6,
           location_zone = $7,
           facing_mode = $8,
           stream_status = $9,
           latest_snapshot_data_url = COALESCE($10, latest_snapshot_data_url),
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [
        tenantId,
        existing.rows[0].id,
        userId,
        payload.machineId || null,
        cleanLabel,
        payload.deviceType || 'DESKTOP_WEBCAM',
        cleanZone,
        facingMode,
        payload.streamStatus || 'ONLINE',
        cleanSnap
      ]
    );
    row = upd.rows[0];
  } else {
    const ins = await query(
      `INSERT INTO cctv_camera_feeds
        (tenant_id, registered_by, machine_id, camera_label, device_type, location_zone,
         facing_mode, device_id_hash, stream_status, latest_snapshot_data_url, last_heartbeat_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
       RETURNING *`,
      [
        tenantId,
        userId,
        payload.machineId || null,
        cleanLabel,
        payload.deviceType || 'DESKTOP_WEBCAM',
        cleanZone,
        facingMode,
        deviceIdHash,
        payload.streamStatus || 'ONLINE',
        cleanSnap
      ]
    );
    row = ins.rows[0];
  }

  emitTenantCctvEvent(tenantId, 'cctv:feed-updated', { feed: row });
  return row;
}

async function listFeeds(tenantId) {
  const res = await query(
    `SELECT f.*, u.full_name AS registered_by_name, u.role_code AS registered_by_role,
            m.vin_or_serial AS machine_serial, m.registration_plate AS machine_plate
     FROM cctv_camera_feeds f
     LEFT JOIN users u ON u.id = f.registered_by
     LEFT JOIN registered_machines m ON m.id = f.machine_id
     WHERE f.tenant_id = $1
     ORDER BY f.last_heartbeat_at DESC, f.created_at DESC
     LIMIT 60`,
    [tenantId]
  );
  return res.rows;
}

async function recordFootageDecision(tenantId, userId, payload) {
  const decision = payload.saveDecision;
  const captureMode = payload.captureMode || 'VIDEO_CLIP';

  if (payload.cameraFeedId) {
    const feedCheck = await query(
      `SELECT id FROM cctv_camera_feeds WHERE id = $1 AND tenant_id = $2`,
      [payload.cameraFeedId, tenantId]
    );
    if (feedCheck.rows.length === 0) {
      const err = new Error('Camera feed not found in your organization.');
      err.statusCode = 404;
      err.code = 'CCTV_FEED_NOT_FOUND';
      throw err;
    }
  }

  let cleanMedia = null;
  let cleanThumb = null;
  let fileSizeBytes = 0;
  let mimeType = null;

  if (decision === 'SAVED') {
    cleanMedia = sanitizeMediaDataUrl(payload.mediaDataUrl, { allowVideo: true });
    if (!cleanMedia) {
      const err = new Error('Valid video or snapshot data URL is required to save CCTV footage (max 6 MB).');
      err.statusCode = 400;
      err.code = 'INVALID_CCTV_MEDIA_PAYLOAD';
      throw err;
    }
    cleanThumb = sanitizeMediaDataUrl(payload.thumbnailDataUrl, { allowVideo: false });
    fileSizeBytes = estimateBase64Bytes(cleanMedia);
    mimeType = extractMimeType(cleanMedia);
  }

  const ins = await query(
    `INSERT INTO cctv_footage_clips
      (tenant_id, camera_feed_id, recorded_by, capture_mode, save_decision, mime_type,
       duration_seconds, file_size_bytes, media_data_url, thumbnail_data_url,
       bay_location, gps_latitude, gps_longitude, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING *`,
    [
      tenantId,
      payload.cameraFeedId || null,
      userId,
      captureMode,
      decision,
      mimeType,
      Number(payload.durationSeconds || 0),
      fileSizeBytes,
      cleanMedia,
      cleanThumb,
      payload.bayLocation ? String(payload.bayLocation).trim().slice(0, 160) : null,
      Number.isFinite(Number(payload.gpsLatitude)) ? Number(payload.gpsLatitude) : null,
      Number.isFinite(Number(payload.gpsLongitude)) ? Number(payload.gpsLongitude) : null,
      payload.notes ? String(payload.notes).trim().slice(0, 500) : null
    ]
  );

  const clip = ins.rows[0];
  emitTenantCctvEvent(tenantId, decision === 'SAVED' ? 'cctv:footage-saved' : 'cctv:footage-ignored', {
    clipId: clip.id,
    clipUid: clip.clip_uid,
    saveDecision: clip.save_decision
  });
  return clip;
}

async function listFootageClips(tenantId, { decision = 'ALL', cameraFeedId = null, limit = 30 } = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
  const params = [tenantId];
  const conditions = ['c.tenant_id = $1'];

  if (decision && decision !== 'ALL') {
    params.push(decision);
    conditions.push(`c.save_decision = $${params.length}`);
  }
  if (cameraFeedId) {
    params.push(cameraFeedId);
    conditions.push(`c.camera_feed_id = $${params.length}`);
  }
  params.push(safeLimit);

  const res = await query(
    `SELECT c.*, u.full_name AS recorded_by_name, u.role_code AS recorded_by_role,
            f.camera_label, f.device_type, f.location_zone
     FROM cctv_footage_clips c
     LEFT JOIN users u ON u.id = c.recorded_by
     LEFT JOIN cctv_camera_feeds f ON f.id = c.camera_feed_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY c.created_at DESC
     LIMIT $${params.length}`,
    params
  );
  return res.rows;
}

async function deleteFootageClip(tenantId, actorUser, clipId) {
  const existing = await query(
    `SELECT id, recorded_by FROM cctv_footage_clips WHERE id = $1 AND tenant_id = $2`,
    [clipId, tenantId]
  );
  if (existing.rows.length === 0) {
    const err = new Error('CCTV footage clip not found.');
    err.statusCode = 404;
    err.code = 'CCTV_CLIP_NOT_FOUND';
    throw err;
  }
  const row = existing.rows[0];
  if (actorUser.roleCode !== 'TENANT_ADMIN' && row.recorded_by !== actorUser.id) {
    const err = new Error('Only a Tenant Admin or the original operator may delete saved CCTV footage.');
    err.statusCode = 403;
    err.code = 'CCTV_DELETE_FORBIDDEN';
    throw err;
  }
  await query(`DELETE FROM cctv_footage_clips WHERE id = $1 AND tenant_id = $2`, [clipId, tenantId]);
  return { deletedId: clipId };
}

module.exports = {
  registerOrHeartbeatFeed,
  listFeeds,
  recordFootageDecision,
  listFootageClips,
  deleteFootageClip
};
