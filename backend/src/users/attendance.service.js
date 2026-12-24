'use strict';

const { query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');

const EARTH_RADIUS_METERS = 6371000;

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.status = statusCode;
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

function calculateHaversineMeters(lat1, lon1, lat2, lon2) {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c * 100) / 100;
}

function parseMinutesFromHHMM(hhmm, fallbackMinutes) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').trim());
  if (!match) return fallbackMinutes;
  return Number(match[1]) * 60 + Number(match[2]);
}

function evaluateTimeStatus({ actionType, policy, now = new Date() }) {
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const reportMinutes = parseMinutesFromHHMM(policy.reporting_time, 8 * 60);
  const closeMinutes = parseMinutesFromHHMM(policy.closing_time, 17 * 60);
  const grace = Number(policy.grace_minutes ?? 15);

  if (actionType === 'CLOCK_IN') {
    return nowMinutes <= reportMinutes + grace ? 'ON_TIME' : 'LATE';
  }
  return nowMinutes < closeMinutes ? 'EARLY_DEPARTURE' : 'REGULAR_OUT';
}

function sanitizePhotoDataUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return null;
  }
  return trimmed.length <= 1200000 ? trimmed : null;
}

async function getAttendancePolicy(tenantId) {
  const res = await query(
    `SELECT tenant_id, reporting_time, closing_time, grace_minutes,
            site_name, site_latitude, site_longitude, allowed_radius_meters,
            require_camera_photo, updated_at
     FROM staff_attendance_policies
     WHERE tenant_id = $1`,
    [tenantId]
  );

  if (res.rows.length > 0) {
    const p = res.rows[0];
    return {
      ...p,
      policyConfigured: p.site_latitude !== null && p.site_longitude !== null
    };
  }

  // Fallback to tenant's registered coordinates if set in tenant_locations
  const [tRes, locRes] = await Promise.all([
    query(`SELECT COALESCE(custom_brand_name, name) AS name FROM tenants WHERE id = $1`, [tenantId]),
    query(
      `SELECT latitude, longitude
       FROM tenant_locations
       WHERE tenant_id = $1 AND latitude IS NOT NULL AND longitude IS NOT NULL
       ORDER BY last_ping_at DESC NULLS LAST
       LIMIT 1`,
      [tenantId]
    ).catch(() => ({ rows: [] }))
  ]);
  const t = tRes.rows[0] || {};
  const loc = locRes.rows[0] || {};
  const hasTenantCoords = loc.latitude !== null && loc.longitude !== null &&
    loc.latitude !== undefined && loc.longitude !== undefined;

  return {
    tenant_id: tenantId,
    reporting_time: '08:00',
    closing_time: '17:00',
    grace_minutes: 15,
    site_name: t.name || 'Organization Headquarters',
    site_latitude: hasTenantCoords ? Number(loc.latitude) : null,
    site_longitude: hasTenantCoords ? Number(loc.longitude) : null,
    allowed_radius_meters: 150,
    require_camera_photo: true,
    policyConfigured: hasTenantCoords,
    updated_at: null
  };
}

async function upsertAttendancePolicy(tenantId, actor, payload, { ipAddress = null } = {}) {
  const res = await query(
    `INSERT INTO staff_attendance_policies
      (tenant_id, reporting_time, closing_time, grace_minutes, site_name,
       site_latitude, site_longitude, allowed_radius_meters, require_camera_photo, updated_by_user_id, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
     ON CONFLICT (tenant_id) DO UPDATE SET
       reporting_time = EXCLUDED.reporting_time,
       closing_time = EXCLUDED.closing_time,
       grace_minutes = EXCLUDED.grace_minutes,
       site_name = EXCLUDED.site_name,
       site_latitude = EXCLUDED.site_latitude,
       site_longitude = EXCLUDED.site_longitude,
       allowed_radius_meters = EXCLUDED.allowed_radius_meters,
       require_camera_photo = EXCLUDED.require_camera_photo,
       updated_by_user_id = EXCLUDED.updated_by_user_id,
       updated_at = NOW()
     RETURNING *`,
    [
      tenantId,
      payload.reportingTime,
      payload.closingTime,
      payload.graceMinutes ?? 15,
      payload.siteName,
      payload.siteLatitude,
      payload.siteLongitude,
      payload.allowedRadiusMeters ?? 150,
      payload.requireCameraPhoto !== false,
      actor.id
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'ATTENDANCE_POLICY_UPDATED',
    entityType: 'staff_attendance_policies',
    entityId: res.rows[0].id,
    ipAddress,
    afterState: {
      reportingTime: payload.reportingTime,
      closingTime: payload.closingTime,
      siteLatitude: payload.siteLatitude,
      siteLongitude: payload.siteLongitude,
      allowedRadiusMeters: payload.allowedRadiusMeters ?? 150
    }
  });

  return {
    ...res.rows[0],
    policyConfigured: res.rows[0].site_latitude !== null && res.rows[0].site_longitude !== null
  };
}

async function checkGeofenceAccess(tenantId, { latitude, longitude }) {
  const policy = await getAttendancePolicy(tenantId);
  if (!policy.policyConfigured) {
    return {
      policyConfigured: false,
      withinGeofence: false,
      cameraAllowed: false,
      distanceMeters: null,
      allowedRadiusMeters: Number(policy.allowed_radius_meters || 150),
      message: 'Organization Administrator must first set the exact institution location on the map before staff camera clock-in is enabled.',
      policy
    };
  }

  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw httpError(400, 'INVALID_COORDINATES', 'Valid latitude and longitude coordinates are required.');
  }

  const distanceMeters = calculateHaversineMeters(
    lat,
    lng,
    Number(policy.site_latitude),
    Number(policy.site_longitude)
  );
  const allowedRadiusMeters = Number(policy.allowed_radius_meters || 150);
  const withinGeofence = distanceMeters <= allowedRadiusMeters;

  return {
    policyConfigured: true,
    withinGeofence,
    cameraAllowed: withinGeofence,
    distanceMeters,
    allowedRadiusMeters,
    message: withinGeofence
      ? `Location verified (${distanceMeters}m from ${policy.site_name || 'site'}). Camera clock-in enabled.`
      : `Camera access denied: You are ${distanceMeters}m away from ${policy.site_name || 'organization site'} (allowed radius: ${allowedRadiusMeters}m).`,
    policy
  };
}

async function recordAttendanceClock(tenantId, actor, payload, { ipAddress = null, deviceFingerprint = null } = {}) {
  const check = await checkGeofenceAccess(tenantId, {
    latitude: payload.latitude,
    longitude: payload.longitude
  });

  if (!check.policyConfigured) {
    throw httpError(403, 'GEOFENCE_CAMERA_BLOCKED', check.message, check);
  }

  if (!check.withinGeofence) {
    await query(
      `INSERT INTO staff_attendance_logs
        (tenant_id, user_id, action_type, attendance_status, captured_latitude, captured_longitude,
         distance_meters, within_geofence, photo_data_url, ip_address, device_fingerprint)
       VALUES ($1,$2,$3,'GEOFENCE_DENIED',$4,$5,$6,FALSE,NULL,$7,$8)`,
      [
        tenantId,
        actor.id,
        payload.actionType,
        Number(payload.latitude),
        Number(payload.longitude),
        check.distanceMeters,
        ipAddress,
        deviceFingerprint
      ]
    );

    throw httpError(403, 'GEOFENCE_CAMERA_BLOCKED', check.message, {
      withinGeofence: false,
      cameraAllowed: false,
      distanceMeters: check.distanceMeters,
      allowedRadiusMeters: check.allowedRadiusMeters
    });
  }

  const cleanPhoto = sanitizePhotoDataUrl(payload.photoDataUrl);
  const requirePhoto = Boolean(check.policy.require_camera_photo);
  if (payload.actionType === 'CLOCK_IN' && requirePhoto && !cleanPhoto) {
    throw httpError(400, 'PHOTO_PROOF_REQUIRED', 'A live camera picture proof taken inside the verified organization location is required to clock in.');
  }

  const attendanceStatus = evaluateTimeStatus({
    actionType: payload.actionType,
    policy: check.policy
  });

  const ins = await query(
    `INSERT INTO staff_attendance_logs
      (tenant_id, user_id, action_type, attendance_status, captured_latitude, captured_longitude,
       distance_meters, within_geofence, photo_data_url, ip_address, device_fingerprint)
     VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,$9,$10)
     RETURNING id, tenant_id, user_id, action_type, attendance_status, captured_latitude,
               captured_longitude, distance_meters, within_geofence,
               (photo_data_url IS NOT NULL) AS has_photo_proof, recorded_at`,
    [
      tenantId,
      actor.id,
      payload.actionType,
      attendanceStatus,
      Number(payload.latitude),
      Number(payload.longitude),
      check.distanceMeters,
      cleanPhoto,
      ipAddress,
      deviceFingerprint
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: `STAFF_${payload.actionType}`,
    entityType: 'staff_attendance_logs',
    entityId: ins.rows[0].id,
    ipAddress,
    afterState: {
      actionType: payload.actionType,
      attendanceStatus,
      distanceMeters: check.distanceMeters,
      hasPhotoProof: Boolean(cleanPhoto)
    }
  });

  return {
    log: ins.rows[0],
    policy: check.policy
  };
}

async function listAttendanceLogs(tenantId, actor, { limit = 50 } = {}) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const isAdmin = actor.roleCode === 'TENANT_ADMIN';
  const params = isAdmin ? [tenantId, safeLimit] : [tenantId, actor.id, safeLimit];
  const userClause = isAdmin ? '' : 'AND l.user_id = $2';
  const limitParam = isAdmin ? '$2' : '$3';

  const res = await query(
    `SELECT l.id, l.tenant_id, l.user_id, u.full_name, u.role_code,
            l.action_type, l.attendance_status, l.captured_latitude, l.captured_longitude,
            l.distance_meters, l.within_geofence, l.photo_data_url, l.recorded_at
     FROM staff_attendance_logs l
     JOIN users u ON u.id = l.user_id
     WHERE l.tenant_id = $1 ${userClause}
     ORDER BY l.recorded_at DESC
     LIMIT ${limitParam}`,
    params
  );

  return res.rows;
}

module.exports = {
  calculateHaversineMeters,
  getAttendancePolicy,
  upsertAttendancePolicy,
  checkGeofenceAccess,
  recordAttendanceClock,
  listAttendanceLogs
};
