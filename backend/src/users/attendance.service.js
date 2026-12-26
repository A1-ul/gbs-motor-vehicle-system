'use strict';

const { getPool, query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');
const { notifyTenantAdmins } = require('../notifications/notification.service');
const { randomHex, sha256Hex } = require('../security/crypto.service');

const EARTH_RADIUS_METERS = 6371000;
const CAPTURE_TOKEN_TTL_SECONDS = 90;

const STANDARD_MESSAGES = Object.freeze({
  OUTSIDE_LOCATION: "You are outside your organization's approved attendance location. Camera attendance capture is unavailable.",
  GPS_ACCURACY_FAILURE: 'Your current location cannot be verified accurately. Please move to an area with a clearer location signal and try again.',
  STALE_LOCATION: 'Your device location reading is too old. Please refresh your live GPS location and try again.',
  SUSPICIOUS_LOCATION: 'Your location verification requires additional security review. Attendance capture is temporarily unavailable.',
  EXPIRED_AUTHORIZATION: 'Your attendance camera authorization has expired. Please verify your location again.',
  DUPLICATE_ATTENDANCE: 'An attendance record already exists for this action.',
  DUPLICATE_PHOTO_REUSE: 'A fresh live camera photograph is required. Reusing a previously submitted photograph is not permitted.',
  CAMERA_AUTH_REQUIRED: 'A verified backend camera capture authorization token is required before submitting official attendance.'
});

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

async function logSecurityEvent({
  tenantId,
  userId = null,
  locationId = null,
  eventType,
  severity = 'WARNING',
  actionType = null,
  latitude = null,
  longitude = null,
  gpsAccuracyMeters = null,
  distanceMeters = null,
  details = {},
  ipAddress = null,
  deviceFingerprint = null
}) {
  try {
    await query(
      `INSERT INTO attendance_security_events
        (tenant_id, user_id, location_id, event_type, severity, action_type,
         reported_latitude, reported_longitude, gps_accuracy_meters, distance_meters,
         details, ip_address, device_fingerprint)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)`,
      [
        tenantId,
        userId,
        locationId,
        eventType,
        severity,
        actionType,
        latitude !== null && latitude !== undefined ? Number(latitude) : null,
        longitude !== null && longitude !== undefined ? Number(longitude) : null,
        gpsAccuracyMeters !== null && gpsAccuracyMeters !== undefined ? Number(gpsAccuracyMeters) : null,
        distanceMeters !== null && distanceMeters !== undefined ? Number(distanceMeters) : null,
        JSON.stringify(details || {}),
        ipAddress,
        deviceFingerprint
      ]
    );
  } catch (_) {
    // Non-blocking telemetry safeguard
  }
}

async function getAttendancePolicy(tenantId) {
  const res = await query(
    `SELECT tenant_id, reporting_time, closing_time, grace_minutes,
            site_name, site_latitude, site_longitude, allowed_radius_meters,
            require_camera_photo, max_gps_accuracy_meters, max_location_age_seconds,
            enforce_geofence, require_clock_out_photo, detect_mock_locations,
            allow_manual_override, allow_offline_exception_queue, updated_at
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
  const hasTenantCoords = loc.latitude !== null && loc.latitude !== undefined &&
    loc.longitude !== null && loc.longitude !== undefined;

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
    max_gps_accuracy_meters: 100,
    max_location_age_seconds: 90,
    enforce_geofence: true,
    require_clock_out_photo: true,
    detect_mock_locations: true,
    allow_manual_override: true,
    allow_offline_exception_queue: true,
    policyConfigured: hasTenantCoords,
    updated_at: null
  };
}

async function upsertAttendancePolicy(tenantId, actor, payload, { ipAddress = null } = {}) {
  const res = await query(
    `INSERT INTO staff_attendance_policies
      (tenant_id, reporting_time, closing_time, grace_minutes, site_name,
       site_latitude, site_longitude, allowed_radius_meters, require_camera_photo,
       max_gps_accuracy_meters, max_location_age_seconds, enforce_geofence,
       require_clock_out_photo, detect_mock_locations, allow_manual_override,
       allow_offline_exception_queue, updated_by_user_id, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NOW())
     ON CONFLICT (tenant_id) DO UPDATE SET
       reporting_time = EXCLUDED.reporting_time,
       closing_time = EXCLUDED.closing_time,
       grace_minutes = EXCLUDED.grace_minutes,
       site_name = EXCLUDED.site_name,
       site_latitude = EXCLUDED.site_latitude,
       site_longitude = EXCLUDED.site_longitude,
       allowed_radius_meters = EXCLUDED.allowed_radius_meters,
       require_camera_photo = EXCLUDED.require_camera_photo,
       max_gps_accuracy_meters = EXCLUDED.max_gps_accuracy_meters,
       max_location_age_seconds = EXCLUDED.max_location_age_seconds,
       enforce_geofence = EXCLUDED.enforce_geofence,
       require_clock_out_photo = EXCLUDED.require_clock_out_photo,
       detect_mock_locations = EXCLUDED.detect_mock_locations,
       allow_manual_override = EXCLUDED.allow_manual_override,
       allow_offline_exception_queue = EXCLUDED.allow_offline_exception_queue,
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
      payload.maxGpsAccuracyMeters ?? 100,
      payload.maxLocationAgeSeconds ?? 90,
      payload.enforceGeofence !== false,
      payload.requireClockOutPhoto !== false,
      payload.detectMockLocations !== false,
      payload.allowManualOverride !== false,
      payload.allowOfflineExceptionQueue !== false,
      actor.id
    ]
  );

  // Sync primary location into attendance_locations so multi-branch engine always has an authoritative primary zone
  await query(
    `INSERT INTO attendance_locations
      (tenant_id, location_code, location_name, branch_name, latitude, longitude,
       allowed_radius_meters, max_gps_accuracy_meters, max_location_age_seconds,
       status, is_primary, created_by_user_id, updated_by_user_id)
     VALUES ($1,'PRIMARY_HQ',$2,'Headquarters',$3,$4,$5,$6,$7,'ACTIVE',TRUE,$8,$8)
     ON CONFLICT (tenant_id, location_code) DO UPDATE SET
       location_name = EXCLUDED.location_name,
       latitude = EXCLUDED.latitude,
       longitude = EXCLUDED.longitude,
       allowed_radius_meters = EXCLUDED.allowed_radius_meters,
       max_gps_accuracy_meters = EXCLUDED.max_gps_accuracy_meters,
       max_location_age_seconds = EXCLUDED.max_location_age_seconds,
       status = 'ACTIVE',
       updated_by_user_id = EXCLUDED.updated_by_user_id,
       updated_at = NOW()`,
    [
      tenantId,
      payload.siteName,
      payload.siteLatitude,
      payload.siteLongitude,
      payload.allowedRadiusMeters ?? 150,
      payload.maxGpsAccuracyMeters ?? 100,
      payload.maxLocationAgeSeconds ?? 90,
      actor.id
    ]
  ).catch(() => {});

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
      allowedRadiusMeters: payload.allowedRadiusMeters ?? 150,
      maxGpsAccuracyMeters: payload.maxGpsAccuracyMeters ?? 100
    }
  });

  return {
    ...res.rows[0],
    policyConfigured: res.rows[0].site_latitude !== null && res.rows[0].site_longitude !== null
  };
}

// ============================================================================
// MULTI-BRANCH / MULTI-CAMPUS LOCATION MANAGEMENT & STAFF ASSIGNMENTS
// ============================================================================

async function listAttendanceLocations(tenantId, actor = null) {
  const isAdmin = !actor || actor.roleCode === 'TENANT_ADMIN';
  if (isAdmin) {
    const res = await query(
      `SELECT l.*,
              (SELECT COUNT(*)::int FROM attendance_location_assignments a WHERE a.location_id = l.id AND a.is_active = TRUE) AS assigned_staff_count
       FROM attendance_locations l
       WHERE l.tenant_id = $1
       ORDER BY l.is_primary DESC, l.created_at ASC`,
      [tenantId]
    );
    return res.rows;
  }

  // Check if staff member has explicit branch assignments
  const assigned = await query(
    `SELECT l.*
     FROM attendance_locations l
     JOIN attendance_location_assignments a ON a.location_id = l.id
     WHERE l.tenant_id = $1 AND a.tenant_id = $1 AND a.user_id = $2
       AND a.is_active = TRUE AND l.status = 'ACTIVE'
     ORDER BY l.is_primary DESC, l.location_name ASC`,
    [tenantId, actor.id]
  );
  if (assigned.rows.length > 0) return assigned.rows;

  // Fallback to active tenant locations when no specific branch restriction is assigned yet
  const fallback = await query(
    `SELECT * FROM attendance_locations WHERE tenant_id = $1 AND status = 'ACTIVE' ORDER BY is_primary DESC, location_name ASC`,
    [tenantId]
  );
  return fallback.rows;
}

async function createAttendanceLocation(tenantId, actor, payload, { ipAddress = null } = {}) {
  const code = (payload.locationCode || `LOC-${Date.now().toString().slice(-6)}`).trim().toUpperCase();
  const res = await query(
    `INSERT INTO attendance_locations
      (tenant_id, location_code, location_name, branch_name, latitude, longitude,
       allowed_radius_meters, max_gps_accuracy_meters, max_location_age_seconds,
       status, is_primary, location_history, created_by_user_id, updated_by_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$13)
     RETURNING *`,
    [
      tenantId,
      code,
      payload.locationName,
      payload.branchName || 'Branch Site',
      payload.latitude,
      payload.longitude,
      payload.allowedRadiusMeters ?? 150,
      payload.maxGpsAccuracyMeters ?? 100,
      payload.maxLocationAgeSeconds ?? 90,
      payload.status || 'ACTIVE',
      Boolean(payload.isPrimary),
      JSON.stringify([{
        event: 'CREATED',
        byUserId: actor.id,
        latitude: payload.latitude,
        longitude: payload.longitude,
        radiusMeters: payload.allowedRadiusMeters ?? 150,
        at: new Date().toISOString()
      }]),
      actor.id
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'ATTENDANCE_LOCATION_CREATED',
    entityType: 'attendance_locations',
    entityId: res.rows[0].id,
    ipAddress,
    afterState: res.rows[0]
  });

  return res.rows[0];
}

async function updateAttendanceLocation(tenantId, actor, locationId, payload, { ipAddress = null } = {}) {
  const existing = await query('SELECT * FROM attendance_locations WHERE id = $1 AND tenant_id = $2', [locationId, tenantId]);
  if (existing.rows.length === 0) {
    throw httpError(404, 'ATTENDANCE_LOCATION_NOT_FOUND', 'Attendance location not found in your organization.');
  }
  const prev = existing.rows[0];
  const prevHistory = Array.isArray(prev.location_history) ? prev.location_history : [];
  const nextHistory = [
    ...prevHistory,
    {
      event: 'UPDATED',
      byUserId: actor.id,
      previousCoords: { lat: prev.latitude, lng: prev.longitude, radius: prev.allowed_radius_meters },
      nextCoords: {
        lat: payload.latitude ?? prev.latitude,
        lng: payload.longitude ?? prev.longitude,
        radius: payload.allowedRadiusMeters ?? prev.allowed_radius_meters
      },
      status: payload.status || prev.status,
      at: new Date().toISOString()
    }
  ];

  const upd = await query(
    `UPDATE attendance_locations
     SET location_name = COALESCE($3, location_name),
         branch_name = COALESCE($4, branch_name),
         latitude = COALESCE($5, latitude),
         longitude = COALESCE($6, longitude),
         allowed_radius_meters = COALESCE($7, allowed_radius_meters),
         max_gps_accuracy_meters = COALESCE($8, max_gps_accuracy_meters),
         max_location_age_seconds = COALESCE($9, max_location_age_seconds),
         status = COALESCE($10, status),
         location_history = $11::jsonb,
         updated_by_user_id = $12,
         updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [
      locationId,
      tenantId,
      payload.locationName ?? null,
      payload.branchName ?? null,
      payload.latitude ?? null,
      payload.longitude ?? null,
      payload.allowedRadiusMeters ?? null,
      payload.maxGpsAccuracyMeters ?? null,
      payload.maxLocationAgeSeconds ?? null,
      payload.status ?? null,
      JSON.stringify(nextHistory),
      actor.id
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'ATTENDANCE_LOCATION_UPDATED',
    entityType: 'attendance_locations',
    entityId: locationId,
    ipAddress,
    beforeState: prev,
    afterState: upd.rows[0]
  });

  return upd.rows[0];
}

async function assignStaffToLocation(tenantId, actor, locationId, { userId, isActive = true }, { ipAddress = null } = {}) {
  const [locRes, userRes] = await Promise.all([
    query('SELECT id, location_name FROM attendance_locations WHERE id = $1 AND tenant_id = $2', [locationId, tenantId]),
    query('SELECT id, full_name, role_code FROM users WHERE id = $1 AND tenant_id = $2', [userId, tenantId])
  ]);
  if (locRes.rows.length === 0) throw httpError(404, 'ATTENDANCE_LOCATION_NOT_FOUND', 'Attendance location not found.');
  if (userRes.rows.length === 0) throw httpError(404, 'USER_NOT_FOUND', 'Staff member not found in your organization.');

  const res = await query(
    `INSERT INTO attendance_location_assignments (tenant_id, user_id, location_id, is_active, assigned_by_user_id)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id, user_id, location_id) DO UPDATE SET
       is_active = EXCLUDED.is_active,
       assigned_by_user_id = EXCLUDED.assigned_by_user_id,
       assigned_at = NOW()
     RETURNING *`,
    [tenantId, userId, locationId, Boolean(isActive), actor.id]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'ATTENDANCE_STAFF_LOCATION_ASSIGNED',
    entityType: 'attendance_location_assignments',
    entityId: res.rows[0].id,
    ipAddress,
    afterState: { userId, locationId, isActive: Boolean(isActive) }
  });

  return res.rows[0];
}

async function listLocationAssignments(tenantId) {
  const res = await query(
    `SELECT a.id, a.user_id, a.location_id, a.is_active, a.assigned_at,
            u.full_name, u.email, u.role_code,
            l.location_code, l.location_name, l.branch_name, l.allowed_radius_meters
     FROM attendance_location_assignments a
     JOIN users u ON u.id = a.user_id
     JOIN attendance_locations l ON l.id = a.location_id
     WHERE a.tenant_id = $1
     ORDER BY a.assigned_at DESC`,
    [tenantId]
  );
  return res.rows;
}

// ============================================================================
// LAYERED LOCATION VERIFICATION & ANTI-SPOOFING ENGINE
// ============================================================================

async function resolvePermittedZonesForUser(tenantId, userId, policy) {
  // Check if user has explicit active assignments
  const assignedRes = await query(
    `SELECT l.*
     FROM attendance_locations l
     JOIN attendance_location_assignments a ON a.location_id = l.id
     WHERE a.tenant_id = $1 AND a.user_id = $2 AND a.is_active = TRUE AND l.status = 'ACTIVE'`,
    [tenantId, userId]
  );
  if (assignedRes.rows.length > 0) {
    return { zones: assignedRes.rows, hasExplicitAssignments: true };
  }

  // Otherwise check active tenant locations
  const allActiveRes = await query(
    `SELECT * FROM attendance_locations WHERE tenant_id = $1 AND status = 'ACTIVE' ORDER BY is_primary DESC`,
    [tenantId]
  );
  if (allActiveRes.rows.length > 0) {
    return { zones: allActiveRes.rows, hasExplicitAssignments: false };
  }

  // Fallback to legacy single-site policy coordinates
  if (policy.policyConfigured) {
    return {
      zones: [{
        id: null,
        location_code: 'POLICY_PRIMARY',
        location_name: policy.site_name || 'Organization Headquarters',
        branch_name: 'Primary Site',
        latitude: Number(policy.site_latitude),
        longitude: Number(policy.site_longitude),
        allowed_radius_meters: Number(policy.allowed_radius_meters || 150),
        max_gps_accuracy_meters: Number(policy.max_gps_accuracy_meters || 100),
        max_location_age_seconds: Number(policy.max_location_age_seconds || 90)
      }],
      hasExplicitAssignments: false
    };
  }

  return { zones: [], hasExplicitAssignments: false };
}

async function detectSuspiciousLocationSignals(tenantId, userId, { latitude, longitude, gpsAccuracyMeters, isMockLocation, deviceFingerprint }) {
  const flags = [];

  if (isMockLocation === true) {
    flags.push('EXPLICIT_MOCK_LOCATION_INDICATOR');
  }
  if (gpsAccuracyMeters !== undefined && gpsAccuracyMeters !== null && Number(gpsAccuracyMeters) === 0) {
    flags.push('SYNTHETIC_ZERO_GPS_ACCURACY');
  }

  // Check for physically impossible teleportation compared to user's last attendance check within 60 seconds
  const lastRes = await query(
    `SELECT verified_latitude, verified_longitude, issued_at
     FROM attendance_capture_sessions
     WHERE tenant_id = $1 AND user_id = $2 AND issued_at >= NOW() - INTERVAL '60 seconds'
     ORDER BY issued_at DESC LIMIT 1`,
    [tenantId, userId]
  ).catch(() => ({ rows: [] }));

  if (lastRes.rows.length > 0) {
    const prev = lastRes.rows[0];
    const jumpMeters = calculateHaversineMeters(
      Number(prev.verified_latitude),
      Number(prev.verified_longitude),
      Number(latitude),
      Number(longitude)
    );
    const elapsedSec = Math.max(1, (Date.now() - new Date(prev.issued_at).getTime()) / 1000);
    const speedMps = jumpMeters / elapsedSec;
    if (jumpMeters > 1000 && speedMps > 55) {
      flags.push(`IMPOSSIBLE_COORDINATE_JUMP_${Math.round(jumpMeters)}M_IN_${Math.round(elapsedSec)}S`);
    }
  }

  // Flag exact identical coordinates reported by another user on a different device within 2 minutes if suspiciously exact
  if (deviceFingerprint) {
    const sameRes = await query(
      `SELECT COUNT(*)::int AS cnt FROM attendance_capture_sessions
       WHERE tenant_id = $1 AND user_id <> $2
         AND verified_latitude = $3 AND verified_longitude = $4
         AND device_fingerprint = $5
         AND issued_at >= NOW() - INTERVAL '5 minutes'`,
      [tenantId, userId, Number(latitude), Number(longitude), deviceFingerprint]
    ).catch(() => ({ rows: [{ cnt: 0 }] }));
    if (sameRes.rows[0]?.cnt > 2) {
      flags.push('SHARED_DEVICE_RAPID_MULTI_STAFF_REPLAY');
    }
  }

  return flags;
}

async function checkGeofenceAccess(tenantId, { latitude, longitude, gpsAccuracyMeters = null, locationTimestampMs = null, isMockLocation = false }, actor = null) {
  const policy = await getAttendancePolicy(tenantId);
  const { zones, hasExplicitAssignments } = await resolvePermittedZonesForUser(tenantId, actor?.id || null, policy);

  if (zones.length === 0) {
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

  // Pick closest permitted zone
  let bestZone = null;
  let bestDist = Infinity;
  for (const z of zones) {
    const d = calculateHaversineMeters(lat, lng, Number(z.latitude), Number(z.longitude));
    if (d < bestDist) {
      bestDist = d;
      bestZone = z;
    }
  }

  const allowedRadiusMeters = Number(bestZone.allowed_radius_meters || policy.allowed_radius_meters || 150);
  const maxAccuracy = Number(bestZone.max_gps_accuracy_meters || policy.max_gps_accuracy_meters || 100);
  const maxAgeSec = Number(bestZone.max_location_age_seconds || policy.max_location_age_seconds || 90);

  // Stale reading check
  if (locationTimestampMs !== null && locationTimestampMs !== undefined) {
    const ageSec = (Date.now() - Number(locationTimestampMs)) / 1000;
    if (ageSec > maxAgeSec || ageSec < -60) {
      return {
        policyConfigured: true,
        withinGeofence: false,
        cameraAllowed: false,
        failureReason: 'STALE_LOCATION_READING',
        distanceMeters: bestDist,
        allowedRadiusMeters,
        matchedLocation: bestZone,
        message: STANDARD_MESSAGES.STALE_LOCATION,
        policy
      };
    }
  }

  // GPS accuracy threshold check
  if (gpsAccuracyMeters !== null && gpsAccuracyMeters !== undefined && Number(gpsAccuracyMeters) > maxAccuracy) {
    return {
      policyConfigured: true,
      withinGeofence: false,
      cameraAllowed: false,
      failureReason: 'GPS_ACCURACY_INSUFFICIENT',
      distanceMeters: bestDist,
      gpsAccuracyMeters: Number(gpsAccuracyMeters),
      maxGpsAccuracyMeters: maxAccuracy,
      allowedRadiusMeters,
      matchedLocation: bestZone,
      message: STANDARD_MESSAGES.GPS_ACCURACY_FAILURE,
      policy
    };
  }

  // Anti-spoofing check
  if (policy.detect_mock_locations !== false && isMockLocation === true) {
    return {
      policyConfigured: true,
      withinGeofence: false,
      cameraAllowed: false,
      failureReason: 'SUSPICIOUS_LOCATION_DETECTED',
      distanceMeters: bestDist,
      allowedRadiusMeters,
      matchedLocation: bestZone,
      message: STANDARD_MESSAGES.SUSPICIOUS_LOCATION,
      policy
    };
  }

  const withinGeofence = bestDist <= allowedRadiusMeters;

  return {
    policyConfigured: true,
    withinGeofence,
    cameraAllowed: withinGeofence,
    hasExplicitAssignments,
    distanceMeters: bestDist,
    allowedRadiusMeters,
    maxGpsAccuracyMeters: maxAccuracy,
    matchedLocation: bestZone,
    message: withinGeofence
      ? `Location verified (${bestDist}m from ${bestZone.location_name}). Camera attendance capture authorized.`
      : `${STANDARD_MESSAGES.OUTSIDE_LOCATION} (${bestDist}m from ${bestZone.location_name}; allowed radius: ${allowedRadiusMeters}m).`,
    policy
  };
}

// ============================================================================
// ATTENDANCE CAPTURE AUTHORIZATION SERVICE (SHORT-LIVED SINGLE-USE TOKENS)
// ============================================================================

async function checkDuplicateDailyAction(tenantId, userId, actionType) {
  const todayLogs = await query(
    `SELECT action_type, attendance_status, recorded_at
     FROM staff_attendance_logs
     WHERE tenant_id = $1 AND user_id = $2
       AND attendance_status <> 'GEOFENCE_DENIED'
       AND recorded_at >= date_trunc('day', NOW())
     ORDER BY recorded_at DESC
     LIMIT 10`,
    [tenantId, userId]
  );

  const last = todayLogs.rows[0] || null;
  if (actionType === 'CLOCK_IN' && last && last.action_type === 'CLOCK_IN') {
    return { duplicate: true, reason: 'Already clocked in today without clocking out.' };
  }
  if (actionType === 'CLOCK_OUT' && last && last.action_type === 'CLOCK_OUT') {
    return { duplicate: true, reason: 'Already clocked out for the latest shift.' };
  }
  return { duplicate: false };
}

async function requestCaptureAuthorization(tenantId, actor, payload, { ipAddress = null, deviceFingerprint = null } = {}) {
  const actionType = payload.actionType;
  const dup = await checkDuplicateDailyAction(tenantId, actor.id, actionType);
  if (dup.duplicate) {
    await logSecurityEvent({
      tenantId,
      userId: actor.id,
      eventType: 'DUPLICATE_ATTENDANCE_ATTEMPT',
      severity: 'WARNING',
      actionType,
      latitude: payload.latitude,
      longitude: payload.longitude,
      details: { reason: dup.reason },
      ipAddress,
      deviceFingerprint
    });
    throw httpError(409, 'DUPLICATE_ATTENDANCE', STANDARD_MESSAGES.DUPLICATE_ATTENDANCE, dup);
  }

  const check = await checkGeofenceAccess(tenantId, payload, actor);
  if (!check.policyConfigured) {
    throw httpError(403, 'GEOFENCE_CAMERA_BLOCKED', check.message, check);
  }

  if (check.failureReason === 'STALE_LOCATION_READING') {
    await logSecurityEvent({
      tenantId,
      userId: actor.id,
      locationId: check.matchedLocation?.id || null,
      eventType: 'STALE_LOCATION',
      severity: 'WARNING',
      actionType,
      latitude: payload.latitude,
      longitude: payload.longitude,
      distanceMeters: check.distanceMeters,
      ipAddress,
      deviceFingerprint
    });
    throw httpError(422, 'STALE_LOCATION_READING', STANDARD_MESSAGES.STALE_LOCATION, check);
  }

  if (check.failureReason === 'GPS_ACCURACY_INSUFFICIENT') {
    await logSecurityEvent({
      tenantId,
      userId: actor.id,
      locationId: check.matchedLocation?.id || null,
      eventType: 'POOR_GPS_ACCURACY',
      severity: 'WARNING',
      actionType,
      latitude: payload.latitude,
      longitude: payload.longitude,
      gpsAccuracyMeters: payload.gpsAccuracyMeters,
      distanceMeters: check.distanceMeters,
      ipAddress,
      deviceFingerprint
    });
    throw httpError(422, 'GPS_ACCURACY_INSUFFICIENT', STANDARD_MESSAGES.GPS_ACCURACY_FAILURE, check);
  }

  const riskFlags = check.policy.detect_mock_locations !== false
    ? await detectSuspiciousLocationSignals(tenantId, actor.id, {
      latitude: payload.latitude,
      longitude: payload.longitude,
      gpsAccuracyMeters: payload.gpsAccuracyMeters,
      isMockLocation: payload.isMockLocation,
      deviceFingerprint
    })
    : [];

  if (riskFlags.length > 0) {
    await logSecurityEvent({
      tenantId,
      userId: actor.id,
      locationId: check.matchedLocation?.id || null,
      eventType: 'SUSPICIOUS_MOCK_LOCATION',
      severity: 'CRITICAL',
      actionType,
      latitude: payload.latitude,
      longitude: payload.longitude,
      gpsAccuracyMeters: payload.gpsAccuracyMeters,
      distanceMeters: check.distanceMeters,
      details: { riskFlags },
      ipAddress,
      deviceFingerprint
    });
    await notifyTenantAdmins(tenantId, {
      category: 'SECURITY_ALERT',
      severity: 'HIGH',
      title: `Suspicious Attendance GPS Signal Flagged (${actor.roleCode})`,
      message: `Attendance camera capture paused for security review (${riskFlags.join(', ')}).`
    }).catch(() => {});
    throw httpError(403, 'SUSPICIOUS_LOCATION_DETECTED', STANDARD_MESSAGES.SUSPICIOUS_LOCATION, { riskFlags });
  }

  if (!check.withinGeofence) {
    await logSecurityEvent({
      tenantId,
      userId: actor.id,
      locationId: check.matchedLocation?.id || null,
      eventType: check.hasExplicitAssignments ? 'UNASSIGNED_BRANCH_ATTEMPT' : 'OUTSIDE_GEOFENCE',
      severity: 'WARNING',
      actionType,
      latitude: payload.latitude,
      longitude: payload.longitude,
      gpsAccuracyMeters: payload.gpsAccuracyMeters,
      distanceMeters: check.distanceMeters,
      details: {
        matchedLocation: check.matchedLocation?.location_name,
        allowedRadiusMeters: check.allowedRadiusMeters,
        hasExplicitAssignments: check.hasExplicitAssignments
      },
      ipAddress,
      deviceFingerprint
    });
    throw httpError(
      403,
      check.hasExplicitAssignments ? 'UNASSIGNED_ATTENDANCE_LOCATION' : 'GEOFENCE_CAMERA_BLOCKED',
      check.message,
      {
        withinGeofence: false,
        cameraAllowed: false,
        distanceMeters: check.distanceMeters,
        allowedRadiusMeters: check.allowedRadiusMeters
      }
    );
  }

  // Generate opaque, cryptographically secure single-use capture token (contains ZERO readable coordinates)
  const rawToken = `GBS-ATT-${randomHex(24)}`;
  const tokenHash = sha256Hex(rawToken);
  const ttlSeconds = Math.min(180, Math.max(15, Number(payload.ttlSeconds || CAPTURE_TOKEN_TTL_SECONDS)));
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

  const ins = await query(
    `INSERT INTO attendance_capture_sessions
      (tenant_id, user_id, location_id, action_type, token_hash,
       verified_latitude, verified_longitude, gps_accuracy_meters, distance_meters,
       device_fingerprint, ip_address, status, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'ISSUED',$12)
     RETURNING id, location_id, action_type, distance_meters, issued_at, expires_at, status`,
    [
      tenantId,
      actor.id,
      check.matchedLocation?.id || null,
      actionType,
      tokenHash,
      Number(payload.latitude),
      Number(payload.longitude),
      payload.gpsAccuracyMeters ?? null,
      check.distanceMeters,
      deviceFingerprint,
      ipAddress,
      expiresAt
    ]
  );

  return {
    authorized: true,
    cameraAllowed: true,
    captureSessionId: ins.rows[0].id,
    captureToken: rawToken,
    actionType,
    expiresAt,
    ttlSeconds,
    location: {
      id: check.matchedLocation?.id || null,
      locationName: check.matchedLocation?.location_name || check.policy.site_name,
      branchName: check.matchedLocation?.branch_name || 'Primary Site',
      distanceMeters: check.distanceMeters,
      allowedRadiusMeters: check.allowedRadiusMeters
    },
    message: `Location verified (${check.distanceMeters}m from ${check.matchedLocation?.location_name || check.policy.site_name}). Live camera unlocked for ${ttlSeconds}s.`
  };
}

/**
 * Atomic Clock-In / Clock-Out Recording Engine.
 * - When `requireCaptureToken = true` (strict Command 3 `/clock-verified` endpoint),
 *   rejects any request lacking a valid, unexpired, single-use backend `captureToken`.
 * - Performs Option B fresh submission-time geofence re-verification.
 * - Enforces fresh live camera picture proof for BOTH CLOCK_IN & CLOCK_OUT + SHA-256 duplicate photo guard.
 */
async function recordAttendanceClock(
  tenantId,
  actor,
  payload,
  { ipAddress = null, deviceFingerprint = null, requireCaptureToken = false } = {}
) {
  const actionType = payload.actionType;
  const suppliedToken = payload.captureToken ? String(payload.captureToken).trim() : null;

  if (requireCaptureToken && !suppliedToken) {
    await logSecurityEvent({
      tenantId,
      userId: actor.id,
      eventType: 'MISSING_CAMERA_AUTH_TOKEN',
      severity: 'HIGH',
      actionType,
      latitude: payload.latitude,
      longitude: payload.longitude,
      ipAddress,
      deviceFingerprint
    });
    throw httpError(403, 'CAMERA_AUTHORIZATION_REQUIRED', STANDARD_MESSAGES.CAMERA_AUTH_REQUIRED);
  }

  // Option B: Fresh submission-time location check
  const check = await checkGeofenceAccess(tenantId, payload, actor);
  if (!check.policyConfigured) {
    throw httpError(403, 'GEOFENCE_CAMERA_BLOCKED', check.message, check);
  }
  if (check.failureReason === 'STALE_LOCATION_READING') {
    throw httpError(422, 'STALE_LOCATION_READING', STANDARD_MESSAGES.STALE_LOCATION, check);
  }
  if (check.failureReason === 'GPS_ACCURACY_INSUFFICIENT') {
    throw httpError(422, 'GPS_ACCURACY_INSUFFICIENT', STANDARD_MESSAGES.GPS_ACCURACY_FAILURE, check);
  }
  if (check.failureReason === 'SUSPICIOUS_LOCATION_DETECTED') {
    throw httpError(403, 'SUSPICIOUS_LOCATION_DETECTED', STANDARD_MESSAGES.SUSPICIOUS_LOCATION, check);
  }

  if (!check.withinGeofence) {
    await query(
      `INSERT INTO staff_attendance_logs
        (tenant_id, user_id, location_id, action_type, attendance_status, captured_latitude, captured_longitude,
         distance_meters, within_geofence, photo_data_url, ip_address, device_fingerprint, verification_method)
       VALUES ($1,$2,$3,$4,'GEOFENCE_DENIED',$5,$6,$7,FALSE,NULL,$8,$9,'GEOFENCE_DENIED')`,
      [
        tenantId,
        actor.id,
        check.matchedLocation?.id || null,
        actionType,
        Number(payload.latitude),
        Number(payload.longitude),
        check.distanceMeters,
        ipAddress,
        deviceFingerprint
      ]
    );
    await logSecurityEvent({
      tenantId,
      userId: actor.id,
      locationId: check.matchedLocation?.id || null,
      eventType: check.hasExplicitAssignments ? 'UNASSIGNED_BRANCH_ATTEMPT' : 'OUTSIDE_GEOFENCE',
      severity: 'WARNING',
      actionType,
      latitude: payload.latitude,
      longitude: payload.longitude,
      distanceMeters: check.distanceMeters,
      ipAddress,
      deviceFingerprint
    });
    throw httpError(403, 'GEOFENCE_CAMERA_BLOCKED', check.message, {
      withinGeofence: false,
      cameraAllowed: false,
      distanceMeters: check.distanceMeters,
      allowedRadiusMeters: check.allowedRadiusMeters
    });
  }

  // Validate fresh live camera photo proof
  const cleanPhoto = sanitizePhotoDataUrl(payload.photoDataUrl);
  const requirePhoto = actionType === 'CLOCK_IN'
    ? Boolean(check.policy.require_camera_photo)
    : (requireCaptureToken ? Boolean(check.policy.require_clock_out_photo !== false) : false);

  if (requirePhoto && !cleanPhoto) {
    throw httpError(
      400,
      'PHOTO_PROOF_REQUIRED',
      `A fresh live camera picture proof taken inside the verified organization location is required for ${actionType.replace('_', ' ').toLowerCase()}.`
    );
  }

  // Duplicate daily action guard
  const dup = await checkDuplicateDailyAction(tenantId, actor.id, actionType);
  if (dup.duplicate) {
    await logSecurityEvent({
      tenantId,
      userId: actor.id,
      eventType: 'DUPLICATE_ATTENDANCE_ATTEMPT',
      severity: 'WARNING',
      actionType,
      latitude: payload.latitude,
      longitude: payload.longitude,
      ipAddress,
      deviceFingerprint
    });
    throw httpError(409, 'DUPLICATE_ATTENDANCE', STANDARD_MESSAGES.DUPLICATE_ATTENDANCE, dup);
  }

  // Compute cryptographic SHA-256 hash of photo & block reusing previously submitted gallery/old photos
  const photoSha256 = cleanPhoto ? sha256Hex(cleanPhoto) : null;
  if (photoSha256 && requireCaptureToken) {
    const dupPhoto = await query(
      `SELECT id FROM staff_attendance_logs WHERE tenant_id = $1 AND photo_sha256 = $2 LIMIT 1`,
      [tenantId, photoSha256]
    );
    if (dupPhoto.rows.length > 0) {
      await logSecurityEvent({
        tenantId,
        userId: actor.id,
        locationId: check.matchedLocation?.id || null,
        eventType: 'DUPLICATE_PHOTO_REUSE',
        severity: 'CRITICAL',
        actionType,
        latitude: payload.latitude,
        longitude: payload.longitude,
        details: { duplicatePhotoSha256: photoSha256 },
        ipAddress,
        deviceFingerprint
      });
      throw httpError(409, 'DUPLICATE_PHOTO_REUSE', STANDARD_MESSAGES.DUPLICATE_PHOTO_REUSE);
    }
  }

  const pool = getPool();
  const client = await pool.connect();
  let insertedLog;

  try {
    await client.query('BEGIN');
    let captureSessionId = null;

    if (suppliedToken) {
      const tokenHash = sha256Hex(suppliedToken);
      const sessRes = await client.query(
        `SELECT * FROM attendance_capture_sessions WHERE token_hash = $1 FOR UPDATE`,
        [tokenHash]
      );
      if (sessRes.rows.length === 0) {
        await client.query('ROLLBACK');
        await logSecurityEvent({
          tenantId,
          userId: actor.id,
          eventType: 'MISSING_CAMERA_AUTH_TOKEN',
          severity: 'HIGH',
          actionType,
          ipAddress,
          deviceFingerprint
        });
        throw httpError(403, 'EXPIRED_AUTHORIZATION', STANDARD_MESSAGES.EXPIRED_AUTHORIZATION);
      }

      const sess = sessRes.rows[0];
      if (sess.tenant_id !== tenantId || sess.user_id !== actor.id || sess.action_type !== actionType) {
        await client.query('ROLLBACK');
        await logSecurityEvent({
          tenantId,
          userId: actor.id,
          eventType: 'TOKEN_USER_OR_ACTION_MISMATCH',
          severity: 'CRITICAL',
          actionType,
          details: { sessionAction: sess.action_type, sameTenant: sess.tenant_id === tenantId, sameUser: sess.user_id === actor.id },
          ipAddress,
          deviceFingerprint
        });
        throw httpError(
          403,
          'TOKEN_MISMATCH',
          'Camera capture authorization token does not match your account or attendance action. Please verify your location again.'
        );
      }

      if (sess.status === 'CONSUMED' || sess.consumed_at) {
        await client.query('ROLLBACK');
        await logSecurityEvent({
          tenantId,
          userId: actor.id,
          eventType: 'REUSED_CAMERA_AUTH_TOKEN',
          severity: 'CRITICAL',
          actionType,
          ipAddress,
          deviceFingerprint
        });
        throw httpError(409, 'TOKEN_ALREADY_USED', 'This camera authorization token has already been used. Please verify your location for a new capture.');
      }

      if (new Date(sess.expires_at).getTime() < Date.now() || sess.status === 'EXPIRED' || sess.status === 'REVOKED') {
        await client.query(`UPDATE attendance_capture_sessions SET status = 'EXPIRED' WHERE id = $1`, [sess.id]);
        await client.query('COMMIT');
        await logSecurityEvent({
          tenantId,
          userId: actor.id,
          eventType: 'EXPIRED_CAMERA_AUTH_TOKEN',
          severity: 'WARNING',
          actionType,
          ipAddress,
          deviceFingerprint
        });
        throw httpError(403, 'EXPIRED_AUTHORIZATION', STANDARD_MESSAGES.EXPIRED_AUTHORIZATION);
      }

      await client.query(
        `UPDATE attendance_capture_sessions SET status = 'CONSUMED', consumed_at = NOW() WHERE id = $1`,
        [sess.id]
      );
      captureSessionId = sess.id;
    }

    const attendanceStatus = evaluateTimeStatus({
      actionType,
      policy: check.policy
    });

    const ins = await client.query(
      `INSERT INTO staff_attendance_logs
        (tenant_id, user_id, location_id, capture_session_id, action_type, attendance_status,
         captured_latitude, captured_longitude, distance_meters, within_geofence,
         photo_data_url, photo_sha256, gps_accuracy_meters, verification_method,
         ip_address, device_fingerprint)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE,$10,$11,$12,$13,$14,$15)
       RETURNING id, tenant_id, user_id, location_id, capture_session_id, action_type, attendance_status,
                 captured_latitude, captured_longitude, distance_meters, within_geofence,
                 photo_sha256, gps_accuracy_meters, verification_method,
                 (photo_data_url IS NOT NULL) AS has_photo_proof, recorded_at`,
      [
        tenantId,
        actor.id,
        check.matchedLocation?.id || null,
        captureSessionId,
        actionType,
        attendanceStatus,
        Number(payload.latitude),
        Number(payload.longitude),
        check.distanceMeters,
        cleanPhoto,
        photoSha256,
        payload.gpsAccuracyMeters ?? null,
        captureSessionId ? 'LIVE_GEOFENCE_CAMERA' : 'LEGACY_CLOCK',
        ipAddress,
        deviceFingerprint
      ]
    );
    insertedLog = ins.rows[0];
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: `STAFF_${actionType}`,
    entityType: 'staff_attendance_logs',
    entityId: insertedLog.id,
    ipAddress,
    afterState: {
      actionType,
      attendanceStatus: insertedLog.attendance_status,
      verificationMethod: insertedLog.verification_method,
      locationName: check.matchedLocation?.location_name || check.policy.site_name,
      distanceMeters: check.distanceMeters,
      hasPhotoProof: Boolean(cleanPhoto),
      photoSha256
    }
  });

  return {
    log: insertedLog,
    matchedLocation: check.matchedLocation,
    policy: check.policy
  };
}

// ============================================================================
// CONTROLLED EXCEPTION MANAGEMENT & AUDITABLE ADMIN OVERRIDE
// ============================================================================

async function submitAttendanceException(tenantId, actor, payload, { ipAddress = null } = {}) {
  const policy = await getAttendancePolicy(tenantId);
  if (policy.allow_manual_override === false) {
    throw httpError(403, 'MANUAL_OVERRIDE_DISABLED', 'Your organization policy currently disables manual attendance exception requests.');
  }

  const res = await query(
    `INSERT INTO attendance_exception_requests
      (tenant_id, user_id, location_id, action_type, exception_category, reason,
       requested_for_date, supporting_notes, offline_captured_at, reported_latitude, reported_longitude, status)
     VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::date, CURRENT_DATE),$8,$9,$10,$11,'PENDING_REVIEW')
     RETURNING *`,
    [
      tenantId,
      actor.id,
      payload.locationId || null,
      payload.actionType,
      payload.exceptionCategory,
      payload.reason,
      payload.requestedForDate || null,
      payload.supportingNotes || null,
      payload.offlineCapturedAt || null,
      payload.reportedLatitude ?? null,
      payload.reportedLongitude ?? null
    ]
  );

  await logSecurityEvent({
    tenantId,
    userId: actor.id,
    locationId: payload.locationId || null,
    eventType: 'EXCEPTION_REQUESTED',
    severity: 'INFO',
    actionType: payload.actionType,
    details: { exceptionCategory: payload.exceptionCategory, reason: payload.reason },
    ipAddress
  });

  await notifyTenantAdmins(tenantId, {
    category: 'ATTENDANCE_EXCEPTION',
    severity: 'MEDIUM',
    title: `Attendance Exception Request (${payload.exceptionCategory})`,
    message: `${actor.roleCode} submitted an exception request for ${payload.actionType}: ${payload.reason}`
  }).catch(() => {});

  return res.rows[0];
}

async function listAttendanceExceptions(tenantId, actor) {
  const isAdmin = actor.roleCode === 'TENANT_ADMIN';
  const params = isAdmin ? [tenantId] : [tenantId, actor.id];
  const userClause = isAdmin ? '' : 'AND e.user_id = $2';

  const res = await query(
    `SELECT e.*, u.full_name, u.role_code, ru.full_name AS reviewed_by_name,
            l.location_name, l.branch_name
     FROM attendance_exception_requests e
     JOIN users u ON u.id = e.user_id
     LEFT JOIN users ru ON ru.id = e.reviewed_by_user_id
     LEFT JOIN attendance_locations l ON l.id = e.location_id
     WHERE e.tenant_id = $1 ${userClause}
     ORDER BY e.created_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function reviewAttendanceException(tenantId, actor, exceptionId, { decision, reviewNotes = '' }, { ipAddress = null } = {}) {
  const existing = await query(
    'SELECT * FROM attendance_exception_requests WHERE id = $1 AND tenant_id = $2',
    [exceptionId, tenantId]
  );
  if (existing.rows.length === 0) {
    throw httpError(404, 'EXCEPTION_NOT_FOUND', 'Attendance exception request not found.');
  }
  const reqRow = existing.rows[0];
  if (reqRow.status !== 'PENDING_REVIEW') {
    throw httpError(409, 'EXCEPTION_ALREADY_REVIEWED', `Exception request has already been ${reqRow.status}.`);
  }

  const pool = getPool();
  const client = await pool.connect();
  let updatedException;
  let overrideLog = null;

  try {
    await client.query('BEGIN');

    if (decision === 'APPROVED') {
      // Explicitly distinguish administrator-approved exception from verified live physical camera attendance
      const logRes = await client.query(
        `INSERT INTO staff_attendance_logs
          (tenant_id, user_id, location_id, action_type, attendance_status,
           captured_latitude, captured_longitude, distance_meters, within_geofence,
           photo_data_url, verification_method, exception_request_id, ip_address)
         VALUES ($1,$2,$3,$4,'EXCEPTION_APPROVED',$5,$6,NULL,FALSE,NULL,'ADMIN_EXCEPTION_OVERRIDE',$7,$8)
         RETURNING *`,
        [
          tenantId,
          reqRow.user_id,
          reqRow.location_id,
          reqRow.action_type,
          reqRow.reported_latitude,
          reqRow.reported_longitude,
          reqRow.id,
          ipAddress
        ]
      );
      overrideLog = logRes.rows[0];
    }

    const upd = await client.query(
      `UPDATE attendance_exception_requests
       SET status = $3,
           reviewed_by_user_id = $4,
           review_notes = $5,
           reviewed_at = NOW(),
           attendance_log_id = $6
       WHERE id = $1 AND tenant_id = $2
       RETURNING *`,
      [exceptionId, tenantId, decision, actor.id, reviewNotes || null, overrideLog?.id || null]
    );
    updatedException = upd.rows[0];
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  await logSecurityEvent({
    tenantId,
    userId: reqRow.user_id,
    locationId: reqRow.location_id,
    eventType: decision === 'APPROVED' ? 'ADMIN_OVERRIDE_APPROVED' : 'ADMIN_OVERRIDE_REJECTED',
    severity: 'INFO',
    actionType: reqRow.action_type,
    details: { exceptionId, reviewedBy: actor.id, reviewNotes, verificationMethod: 'ADMIN_EXCEPTION_OVERRIDE' },
    ipAddress
  });

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: `ATTENDANCE_EXCEPTION_${decision}`,
    entityType: 'attendance_exception_requests',
    entityId: exceptionId,
    ipAddress,
    afterState: { decision, reviewNotes, attendanceLogId: overrideLog?.id || null }
  });

  return { exception: updatedException, overrideLog };
}

async function listAttendanceLogs(tenantId, actor, { limit = 50 } = {}) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const isAdmin = actor.roleCode === 'TENANT_ADMIN';
  const params = isAdmin ? [tenantId, safeLimit] : [tenantId, actor.id, safeLimit];
  const userClause = isAdmin ? '' : 'AND l.user_id = $2';
  const limitParam = isAdmin ? '$2' : '$3';

  const res = await query(
    `SELECT l.id, l.tenant_id, l.user_id, l.location_id, l.capture_session_id,
            u.full_name, u.role_code, loc.location_name, loc.branch_name,
            l.action_type, l.attendance_status, l.verification_method,
            l.captured_latitude, l.captured_longitude, l.gps_accuracy_meters,
            l.distance_meters, l.within_geofence, l.photo_data_url, l.photo_sha256,
            l.exception_request_id, l.recorded_at
     FROM staff_attendance_logs l
     JOIN users u ON u.id = l.user_id
     LEFT JOIN attendance_locations loc ON loc.id = l.location_id
     WHERE l.tenant_id = $1 ${userClause}
     ORDER BY l.recorded_at DESC
     LIMIT ${limitParam}`,
    params
  );

  return res.rows;
}

async function listAttendanceSecurityEvents(tenantId, { limit = 100 } = {}) {
  const safeLimit = Math.min(250, Math.max(1, Number(limit) || 100));
  const res = await query(
    `SELECT e.*, u.full_name, u.role_code, l.location_name
     FROM attendance_security_events e
     LEFT JOIN users u ON u.id = e.user_id
     LEFT JOIN attendance_locations l ON l.id = e.location_id
     WHERE e.tenant_id = $1
     ORDER BY e.created_at DESC
     LIMIT $2`,
    [tenantId, safeLimit]
  );
  return res.rows;
}

module.exports = {
  STANDARD_MESSAGES,
  calculateHaversineMeters,
  getAttendancePolicy,
  upsertAttendancePolicy,
  listAttendanceLocations,
  createAttendanceLocation,
  updateAttendanceLocation,
  assignStaffToLocation,
  listLocationAssignments,
  checkGeofenceAccess,
  requestCaptureAuthorization,
  recordAttendanceClock,
  submitAttendanceException,
  listAttendanceExceptions,
  reviewAttendanceException,
  listAttendanceLogs,
  listAttendanceSecurityEvents
};
