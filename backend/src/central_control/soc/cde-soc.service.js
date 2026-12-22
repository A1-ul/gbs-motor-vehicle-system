'use strict';

const crypto = require('crypto');
const { query } = require('../../config/database');
const { haversineMeters } = require('../../config/geo');
const { sha256Hex } = require('../../security/crypto.service');
const devRepo = require('../../developer/developer.repository');
const { getSocketServer } = require('../../realtime/socket.server');
const registryService = require('../registry/cde-registry.service');
const governanceService = require('../governance/cde-governance.service');

const FORBIDDEN_COVERT_KEYS = new Set([
  'webcamimage', 'cameraframe', 'facephoto', 'intruderphoto', 'covertphoto',
  'microphoneaudio', 'audiorecording', 'voiceclip', 'covertcapture', 'biometrictemplate'
]);

const BASE_RISK_SCORES = Object.freeze({
  FAILED_LOGIN_EARLY_WARNING: 42,
  OTP_FAILURE: 50,
  UNUSUAL_DEVICE: 55,
  ABNORMAL_LOCATION: 60,
  SUSPICIOUS_IP: 65,
  PASSWORD_RESET_ABUSE: 68,
  SUSPICIOUS_API_TRAFFIC: 70,
  PASSWORD_SPRAYING: 78,
  CREDENTIAL_STUFFING: 82,
  IMPOSSIBLE_TRAVEL: 88,
  SESSION_HIJACKING_INDICATOR: 90,
  UNAUTHORIZED_ADMIN_OP: 90,
  UNAUTHORIZED_CONFIG_CHANGE: 88,
  PRIVILEGE_ESCALATION: 94,
  CROSS_TENANT_ACCESS_ATTEMPT: 95,
  PAYMENT_MANIPULATION: 96,
  LICENSE_TAMPERING: 96,
  INTEGRATION_CREDENTIAL_MISUSE: 95,
  EMERGENCY_LOCKDOWN: 100
});

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function assertNoCovertSurveillancePayload(value, pathPrefix = 'payload') {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoCovertSurveillancePayload(item, `${pathPrefix}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_COVERT_KEYS.has(String(k).toLowerCase())) {
      throw httpError(
        400,
        'COVERT_SURVEILLANCE_FORBIDDEN',
        `Privacy policy violation: covert webcam, microphone, or personal image capture is strictly prohibited (rejected field: ${pathPrefix}.${k}).`
      );
    }
    if (v && typeof v === 'object') {
      assertNoCovertSurveillancePayload(v, `${pathPrefix}.${k}`);
    }
  }
}

function maskProtectedAccountRef(rawIdentifier) {
  const raw = String(rawIdentifier || 'unknown').trim().toLowerCase();
  if (raw.includes('@')) {
    const [local, domain] = raw.split('@');
    const visible = local.slice(0, 2);
    const hashSuffix = sha256Hex(raw).slice(0, 6);
    return `${visible}***@${domain}#${hashSuffix}`;
  }
  return `acct_${sha256Hex(raw).slice(0, 12)}`;
}

function generateIncidentUid() {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `INC-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function generateLockdownUid() {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `LCK-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function severityFromRiskScore(score) {
  if (score >= 85) return 'CRITICAL';
  if (score >= 65) return 'HIGH';
  if (score >= 35) return 'MEDIUM';
  return 'LOW';
}

function auditSeverityFromSoc(sev) {
  // developer_audit_logs.severity CHECK allows ONLY 'INFO' | 'WARNING' | 'HIGH' | 'CRITICAL'
  if (sev === 'CRITICAL') return 'CRITICAL';
  if (sev === 'HIGH') return 'HIGH';
  if (sev === 'MEDIUM') return 'WARNING';
  return 'INFO';
}

function defaultActionFromRisk(category, score, policy) {
  if (category === 'FAILED_LOGIN_EARLY_WARNING') return 'MONITOR_AND_NOTIFY';
  if (category === 'INTEGRATION_CREDENTIAL_MISUSE') return 'INTEGRATION_ISOLATED';
  if (category === 'EMERGENCY_LOCKDOWN') return 'EMERGENCY_LOCKDOWN';
  if (score >= (policy?.auto_revoke_session_risk_score || 85)) return 'SESSION_REVOKED';
  if (score >= 70) return 'CHALLENGE_REQUIRED';
  if (score >= 55) return 'RATE_LIMITED';
  return 'MONITOR_AND_NOTIFY';
}

async function getRiskPolicy() {
  const res = await query("SELECT * FROM cde_soc_risk_policies WHERE policy_code = 'GLOBAL_DEFAULT' LIMIT 1");
  if (res.rows.length > 0) return res.rows[0];
  const ins = await query(
    "INSERT INTO cde_soc_risk_policies (policy_code) VALUES ('GLOBAL_DEFAULT') ON CONFLICT (policy_code) DO NOTHING RETURNING *"
  );
  if (ins.rows.length > 0) return ins.rows[0];
  const retry = await query("SELECT * FROM cde_soc_risk_policies WHERE policy_code = 'GLOBAL_DEFAULT' LIMIT 1");
  return retry.rows[0];
}

async function updateRiskPolicy(actor, patch, { ipAddress = null } = {}) {
  const current = await getRiskPolicy();
  const nextFailedAlert = patch.failedLoginAlertThreshold ?? current.failed_login_alert_threshold;
  const nextMaxLock = patch.maxFailedAttemptsBeforeLock ?? current.max_failed_attempts_before_lock;
  const nextSpray = patch.passwordSprayDistinctAccounts ?? current.password_spray_distinct_accounts;
  const nextWindow = patch.credentialStuffingWindowMinutes ?? current.credential_stuffing_window_minutes;
  const nextTravel = patch.impossibleTravelKmh ?? current.impossible_travel_kmh;
  const nextAutoRevoke = patch.autoRevokeSessionRiskScore ?? current.auto_revoke_session_risk_score;

  const upd = await query(
    `UPDATE cde_soc_risk_policies
     SET failed_login_alert_threshold = $1,
         max_failed_attempts_before_lock = $2,
         password_spray_distinct_accounts = $3,
         credential_stuffing_window_minutes = $4,
         impossible_travel_kmh = $5,
         auto_revoke_session_risk_score = $6,
         updated_by = $7,
         updated_at = NOW()
     WHERE policy_code = 'GLOBAL_DEFAULT'
     RETURNING *`,
    [nextFailedAlert, nextMaxLock, nextSpray, nextWindow, nextTravel, nextAutoRevoke, actor.id]
  );

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_SOC_RISK_POLICY_UPDATED',
    ipAddress,
    severity: 'HIGH',
    metadata: { actorId: actor.id, patch }
  });

  return { policy: upd.rows[0] };
}

async function resolveOptionalSystemAndTenant(systemId, tenantIdOrCode) {
  let sys = null;
  let tenant = null;
  if (systemId) {
    sys = await registryService.findSystemByCodeOrId(systemId);
  }
  if (tenantIdOrCode) {
    const val = String(tenantIdOrCode).trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
    const tRes = await query(
      isUuid
        ? 'SELECT * FROM cde_global_tenants WHERE id = $1 LIMIT 1'
        : 'SELECT * FROM cde_global_tenants WHERE UPPER(tenant_code) = UPPER($1) LIMIT 1',
      [val]
    );
    tenant = tRes.rows[0] || null;
  }
  return { sys, tenant };
}

async function createSecurityIncident({
  registeredSystemId = null,
  globalTenantId = null,
  protectedAccountRef,
  eventCategory,
  ipAddress = null,
  deviceInfo = {},
  approxNetworkLocation = {},
  riskScore,
  severity,
  detectionReason,
  securityAction,
  evidenceSnapshot = {}
}) {
  const incidentUid = generateIncidentUid();
  const ins = await query(
    `INSERT INTO cde_security_incidents
      (incident_uid, registered_system_id, global_tenant_id, protected_account_ref, event_category,
       ip_address, device_info, approx_network_location, risk_score, severity,
       detection_reason, security_action, investigation_status, evidence_snapshot)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'OPEN',$13)
     RETURNING *`,
    [
      incidentUid,
      registeredSystemId,
      globalTenantId,
      protectedAccountRef,
      eventCategory,
      ipAddress,
      JSON.stringify(deviceInfo || {}),
      JSON.stringify({
        ...(approxNetworkLocation || {}),
        locationBasis: 'APPROXIMATE_NETWORK_METADATA_NOT_PHYSICAL_GPS'
      }),
      Math.max(0, Math.min(100, Number(riskScore || 30))),
      severity,
      detectionReason,
      securityAction,
      JSON.stringify({
        ...(evidenceSnapshot || {}),
        privacyCompliance: 'TECHNICAL_EVIDENCE_ONLY_NO_COVERT_CAMERA_OR_MICROPHONE'
      })
    ]
  );

  const incident = ins.rows[0];

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: `CDE_SOC_${eventCategory}`,
    ipAddress,
    severity: auditSeverityFromSoc(severity),
    metadata: {
      incidentUid: incident.incident_uid,
      protectedAccountRef,
      riskScore: incident.risk_score,
      securityAction
    }
  });

  const io = getSocketServer();
  if (io) {
    io.of('/developer').emit('developer:soc-incident-created', {
      incidentUid: incident.incident_uid,
      eventCategory: incident.event_category,
      severity: incident.severity,
      riskScore: incident.risk_score,
      securityAction: incident.security_action,
      occurredAt: incident.occurred_at
    });
  }

  return incident;
}

/**
 * Automatically evaluates failed logins across systems.
 * Directive requirement: generate an early security event after TWO failed login attempts
 * for monitoring & notification (explicitly NOT automatically assuming criminal intent).
 */
async function recordFailedLoginAndEvaluate({
  systemId = 'gbs-motor-vehicle-system',
  globalTenantId = null,
  accountIdentifier,
  ipAddress = null,
  deviceFingerprint = null,
  userAgent = null,
  approxNetworkLocation = {},
  failureReason = 'INVALID_PASSWORD'
}) {
  try {
    const policy = await getRiskPolicy();
    const { sys, tenant } = await resolveOptionalSystemAndTenant(systemId, globalTenantId);
    const protectedRef = maskProtectedAccountRef(accountIdentifier);

    await query(
      `INSERT INTO cde_failed_login_tracker
        (registered_system_id, global_tenant_id, protected_account_ref, ip_address, device_fingerprint, failure_reason, approx_network_location)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        sys?.id || null,
        tenant?.id || null,
        protectedRef,
        ipAddress || null,
        deviceFingerprint || null,
        failureReason,
        JSON.stringify(approxNetworkLocation || {})
      ]
    );

    const windowMin = Number(policy.credential_stuffing_window_minutes || 15);
    const [acctCountRes, sprayRes] = await Promise.all([
      query(
        `SELECT COUNT(*)::int AS cnt
         FROM cde_failed_login_tracker
         WHERE protected_account_ref = $1
           AND occurred_at >= NOW() - make_interval(mins => $2::int)`,
        [protectedRef, windowMin]
      ),
      ipAddress
        ? query(
            `SELECT COUNT(DISTINCT protected_account_ref)::int AS distinct_accounts
             FROM cde_failed_login_tracker
             WHERE ip_address = $1
               AND occurred_at >= NOW() - make_interval(mins => $2::int)`,
            [ipAddress, windowMin]
          )
        : Promise.resolve({ rows: [{ distinct_accounts: 0 }] })
    ]);

    const accountFailureCount = acctCountRes.rows[0]?.cnt || 0;
    const distinctAccountsFromIp = sprayRes.rows[0]?.distinct_accounts || 0;
    const alertThreshold = Number(policy.failed_login_alert_threshold || 2);
    const sprayThreshold = Number(policy.password_spray_distinct_accounts || 3);
    const lockThreshold = Number(policy.max_failed_attempts_before_lock || 5);

    if (distinctAccountsFromIp >= sprayThreshold) {
      const incident = await createSecurityIncident({
        registeredSystemId: sys?.id || null,
        globalTenantId: tenant?.id || null,
        protectedAccountRef: protectedRef,
        eventCategory: 'PASSWORD_SPRAYING',
        ipAddress,
        deviceInfo: { deviceFingerprint, userAgent },
        approxNetworkLocation,
        riskScore: 78,
        severity: 'HIGH',
        detectionReason: `Password spraying pattern detected: ${distinctAccountsFromIp} distinct accounts targeted from IP within ${windowMin} minutes.`,
        securityAction: 'RATE_LIMITED',
        evidenceSnapshot: { accountFailureCount, distinctAccountsFromIp, windowMinutes: windowMin, failureReason }
      });
      return { triggered: true, accountFailureCount, distinctAccountsFromIp, incident };
    }

    if (accountFailureCount >= lockThreshold) {
      const incident = await createSecurityIncident({
        registeredSystemId: sys?.id || null,
        globalTenantId: tenant?.id || null,
        protectedAccountRef: protectedRef,
        eventCategory: 'CREDENTIAL_STUFFING',
        ipAddress,
        deviceInfo: { deviceFingerprint, userAgent },
        approxNetworkLocation,
        riskScore: 84,
        severity: 'HIGH',
        detectionReason: `${accountFailureCount} failed login attempts within ${windowMin} minutes reached protective account lock threshold (${lockThreshold}).`,
        securityAction: 'ACCOUNT_PROTECTED',
        evidenceSnapshot: { accountFailureCount, lockThreshold, windowMinutes: windowMin, failureReason }
      });
      return { triggered: true, accountFailureCount, distinctAccountsFromIp, incident };
    }

    if (accountFailureCount >= alertThreshold) {
      const incident = await createSecurityIncident({
        registeredSystemId: sys?.id || null,
        globalTenantId: tenant?.id || null,
        protectedAccountRef: protectedRef,
        eventCategory: 'FAILED_LOGIN_EARLY_WARNING',
        ipAddress,
        deviceInfo: { deviceFingerprint, userAgent },
        approxNetworkLocation,
        riskScore: 42,
        severity: 'MEDIUM',
        detectionReason: `Early security monitoring event after ${accountFailureCount} failed login attempts (threshold=${alertThreshold}). Triggers monitoring and notification only; does not automatically establish criminal intent.`,
        securityAction: 'MONITOR_AND_NOTIFY',
        evidenceSnapshot: {
          accountFailureCount,
          earlyWarningThreshold: alertThreshold,
          presumesCriminalIntent: false,
          windowMinutes: windowMin,
          failureReason
        }
      });
      return { triggered: true, accountFailureCount, distinctAccountsFromIp, incident };
    }

    return { triggered: false, accountFailureCount, distinctAccountsFromIp, incident: null };
  } catch (err) {
    // Non-blocking if Migration 018 has not been applied yet in early migration tests
    if (err.code === '42P01') {
      return { triggered: false, skipped: true };
    }
    throw err;
  }
}

/**
 * Ingests a security signal from any registered GBS product or central guard,
 * computes configurable risk score + impossible travel velocity, and persists a SOC incident.
 */
async function ingestSecuritySignal(actor, payload, { ipAddress = null } = {}) {
  assertNoCovertSurveillancePayload(payload);

  const policy = await getRiskPolicy();
  const category = String(payload.eventCategory || '').toUpperCase();
  if (!BASE_RISK_SCORES[category]) {
    throw httpError(400, 'INVALID_SECURITY_CATEGORY', `Unsupported SOC event category: ${category}`);
  }

  // If caller reports a failed login attempt via ingest, route through the 2-attempt early-warning tracker
  if (category === 'FAILED_LOGIN_EARLY_WARNING' && payload.trackLoginAttempt === true) {
    return recordFailedLoginAndEvaluate({
      systemId: payload.systemId || 'gbs-motor-vehicle-system',
      globalTenantId: payload.tenantId || null,
      accountIdentifier: payload.accountIdentifier || 'unknown',
      ipAddress: payload.ipAddress || ipAddress,
      deviceFingerprint: payload.deviceInfo?.deviceFingerprint || null,
      userAgent: payload.deviceInfo?.userAgent || null,
      approxNetworkLocation: payload.approxNetworkLocation || {},
      failureReason: payload.detectionReason || 'INVALID_PASSWORD'
    });
  }

  const { sys, tenant } = await resolveOptionalSystemAndTenant(payload.systemId, payload.tenantId);
  let riskScore = payload.riskScore != null ? Number(payload.riskScore) : BASE_RISK_SCORES[category];
  let detectionReason = String(payload.detectionReason || '').trim() || `Detected ${category} security event.`;
  const evidence = { ...(payload.evidenceSnapshot || {}), reportedByDeveloperId: actor?.id || null };

  // Impossible travel velocity calculation when two approximate network checkpoints are supplied
  if (
    payload.previousLocation?.latitude != null &&
    payload.previousLocation?.longitude != null &&
    payload.currentLocation?.latitude != null &&
    payload.currentLocation?.longitude != null &&
    payload.previousLocation?.timestamp &&
    payload.currentLocation?.timestamp
  ) {
    const distMeters = haversineMeters(
      Number(payload.previousLocation.latitude),
      Number(payload.previousLocation.longitude),
      Number(payload.currentLocation.latitude),
      Number(payload.currentLocation.longitude)
    );
    const hours = Math.max(
      0.01,
      Math.abs(Date.parse(payload.currentLocation.timestamp) - Date.parse(payload.previousLocation.timestamp)) / 3600000
    );
    const distKm = Number((distMeters / 1000).toFixed(2));
    const velocityKmh = Number((distKm / hours).toFixed(1));
    evidence.travelAnalysis = {
      distanceKm: distKm,
      elapsedHours: Number(hours.toFixed(2)),
      computedVelocityKmh: velocityKmh,
      thresholdKmh: policy.impossible_travel_kmh,
      impossibleTravelDetected: velocityKmh > Number(policy.impossible_travel_kmh || 900)
    };
    if (evidence.travelAnalysis.impossibleTravelDetected) {
      riskScore = Math.max(riskScore, 90);
      detectionReason = `${detectionReason} (Computed approximate travel speed ${velocityKmh} km/h over ${distKm} km exceeds ${policy.impossible_travel_kmh} km/h threshold.)`;
    }
  }

  const severity = severityFromRiskScore(riskScore);
  const securityAction = payload.securityAction || defaultActionFromRisk(category, riskScore, policy);
  const protectedRef = maskProtectedAccountRef(payload.accountIdentifier || payload.protectedAccountRef || 'system-service');

  const incident = await createSecurityIncident({
    registeredSystemId: sys?.id || null,
    globalTenantId: tenant?.id || null,
    protectedAccountRef: protectedRef,
    eventCategory: category,
    ipAddress: payload.ipAddress || ipAddress,
    deviceInfo: payload.deviceInfo || {},
    approxNetworkLocation: payload.approxNetworkLocation || {},
    riskScore,
    severity,
    detectionReason,
    securityAction,
    evidenceSnapshot: evidence
  });

  return { incident };
}

async function listIncidents({ status = null, severity = null, category = null, systemId = null, tenantId = null } = {}) {
  const conds = [];
  const params = [];
  if (status) {
    params.push(String(status).toUpperCase());
    conds.push(`i.investigation_status = $${params.length}`);
  }
  if (severity) {
    params.push(String(severity).toUpperCase());
    conds.push(`i.severity = $${params.length}`);
  }
  if (category) {
    params.push(String(category).toUpperCase());
    conds.push(`i.event_category = $${params.length}`);
  }
  if (systemId) {
    params.push(String(systemId).toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  if (tenantId) {
    params.push(String(tenantId));
    conds.push(`(i.global_tenant_id::text = $${params.length} OR UPPER(t.tenant_code) = UPPER($${params.length}))`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  const res = await query(
    `SELECT i.*,
            s.system_id, s.system_name,
            t.tenant_code, t.organization_name,
            a.email AS assigned_to_email,
            r.email AS resolved_by_email
     FROM cde_security_incidents i
     LEFT JOIN cde_registered_systems s ON s.id = i.registered_system_id
     LEFT JOIN cde_global_tenants t ON t.id = i.global_tenant_id
     LEFT JOIN cde_developer_identities a ON a.id = i.assigned_to
     LEFT JOIN cde_developer_identities r ON r.id = i.resolved_by
     ${where}
     ORDER BY i.occurred_at DESC
     LIMIT 200`,
    params
  );

  return res.rows;
}

async function getIncidentDetail(incidentIdOrUid) {
  const val = String(incidentIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const res = await query(
    `SELECT i.*,
            s.system_id, s.system_name,
            t.tenant_code, t.organization_name,
            a.email AS assigned_to_email,
            r.email AS resolved_by_email
     FROM cde_security_incidents i
     LEFT JOIN cde_registered_systems s ON s.id = i.registered_system_id
     LEFT JOIN cde_global_tenants t ON t.id = i.global_tenant_id
     LEFT JOIN cde_developer_identities a ON a.id = i.assigned_to
     LEFT JOIN cde_developer_identities r ON r.id = i.resolved_by
     WHERE ${isUuid ? 'i.id = $1' : 'i.incident_uid = $1'}
     LIMIT 1`,
    [val]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'SOC_INCIDENT_NOT_FOUND', 'Security incident not found.');
  }
  return { incident: res.rows[0] };
}

async function investigateIncident(actor, incidentIdOrUid, { status, assignedTo = null, resolutionNotes = null, securityAction = null }, { ipAddress = null } = {}) {
  const { incident } = await getIncidentDetail(incidentIdOrUid);
  const nextStatus = String(status || '').toUpperCase();
  const isResolved = nextStatus === 'RESOLVED' || nextStatus === 'FALSE_POSITIVE';

  if (isResolved && !String(resolutionNotes || '').trim()) {
    throw httpError(400, 'RESOLUTION_NOTES_REQUIRED', 'Resolution notes are required when resolving or closing a security incident.');
  }

  const upd = await query(
    `UPDATE cde_security_incidents
     SET investigation_status = $2,
         assigned_to = COALESCE($3, assigned_to, $4),
         security_action = COALESCE($5, security_action),
         resolution_notes = COALESCE($6, resolution_notes),
         resolved_by = CASE WHEN $7::boolean THEN $4 ELSE resolved_by END,
         resolved_at = CASE WHEN $7::boolean THEN NOW() ELSE resolved_at END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [incident.id, nextStatus, assignedTo || null, actor.id, securityAction || null, resolutionNotes || null, isResolved]
  );

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: `CDE_SOC_INCIDENT_${nextStatus}`,
    ipAddress,
    severity: 'HIGH',
    metadata: {
      incidentUid: incident.incident_uid,
      actorId: actor.id,
      previousStatus: incident.investigation_status,
      newStatus: nextStatus,
      resolutionNotes
    }
  });

  return { incident: upd.rows[0], previousStatus: incident.investigation_status };
}

async function preserveIncidentEvidence(actor, incidentIdOrUid, { note = '' } = {}, { ipAddress = null } = {}) {
  const { incident } = await getIncidentDetail(incidentIdOrUid);
  const snapshot = {
    ...(incident.evidence_snapshot || {}),
    preservedBy: actor.email,
    preservationNote: note || 'Forensic technical evidence locked for compliance review.',
    incidentUid: incident.incident_uid,
    eventCategory: incident.event_category,
    ipAddress: incident.ip_address,
    occurredAt: incident.occurred_at
  };
  const digest = sha256Hex(JSON.stringify(snapshot));

  const upd = await query(
    `UPDATE cde_security_incidents
     SET evidence_snapshot = $2,
         evidence_sha256 = $3,
         evidence_preserved_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [incident.id, JSON.stringify(snapshot), digest]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_SOC_EVIDENCE_PRESERVED',
    ipAddress,
    severity: 'HIGH',
    metadata: { incidentUid: incident.incident_uid, actorId: actor.id, evidenceSha256: digest }
  });

  return { incident: upd.rows[0], evidenceSha256: digest };
}

async function initiateEmergencyLockdown(
  actor,
  { scope, systemId = null, tenantId = null, reason, revokeSessions = true, isolateCredentials = false, approvalReference = null },
  { ipAddress = null } = {}
) {
  const normalizedScope = String(scope || '').toUpperCase();
  if (normalizedScope === 'GLOBAL_CONTROL_PLANE') {
    if (!approvalReference) {
      throw httpError(
        403,
        'DUAL_APPROVAL_REQUIRED',
        'GLOBAL_CONTROL_PLANE emergency lockdown requires an approved EMERGENCY_LOCKDOWN dual-approval reference.'
      );
    }
    await governanceService.consumeApprovedDualRequest(approvalReference, 'EMERGENCY_LOCKDOWN', {
      scope: normalizedScope,
      reason
    });
  }

  const { sys, tenant } = await resolveOptionalSystemAndTenant(systemId, tenantId);
  if (normalizedScope === 'REGISTERED_SYSTEM' && !sys) {
    throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', 'Target registered system is required for REGISTERED_SYSTEM lockdown.');
  }
  if (normalizedScope === 'GLOBAL_TENANT' && !tenant) {
    throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Target global tenant is required for GLOBAL_TENANT lockdown.');
  }

  const actionsTaken = [];

  if (revokeSessions) {
    const revRes = await query(
      `UPDATE cde_developer_sessions
       SET revoked_at = NOW(), revoke_reason = 'EMERGENCY_SOC_LOCKDOWN'
       WHERE revoked_at IS NULL AND id <> $1`,
      [actor.sessionId]
    );
    actionsTaken.push(`REVOKED_OTHER_DEV_SESSIONS:${revRes.rowCount}`);
  }

  if (isolateCredentials && sys) {
    const credRes = await query(
      `UPDATE cde_system_credentials
       SET status = 'REVOKED', revoked_at = NOW()
       WHERE registered_system_id = $1 AND status = 'ACTIVE'`,
      [sys.id]
    );
    actionsTaken.push(`ISOLATED_SYSTEM_CREDENTIALS:${credRes.rowCount}`);
  }

  if (tenant) {
    await query(
      `UPDATE cde_global_tenants
       SET onboarding_status = 'LOCKED', local_entitlement_valid_until = NULL, updated_at = NOW()
       WHERE id = $1`,
      [tenant.id]
    );
    actionsTaken.push(`LOCKED_TENANT:${tenant.tenant_code}`);
  }

  const lockdownUid = generateLockdownUid();
  const ins = await query(
    `INSERT INTO cde_soc_lockdowns
      (lockdown_uid, scope, registered_system_id, global_tenant_id, status, reason, actions_taken, approval_reference, initiated_by)
     VALUES ($1,$2,$3,$4,'ACTIVE',$5,$6,$7,$8)
     RETURNING *`,
    [
      lockdownUid,
      normalizedScope,
      sys?.id || null,
      tenant?.id || null,
      reason,
      JSON.stringify(actionsTaken),
      approvalReference || null,
      actor.id
    ]
  );

  // Independently log emergency lockdown as a CRITICAL SOC incident + audit event
  const incident = await createSecurityIncident({
    registeredSystemId: sys?.id || null,
    globalTenantId: tenant?.id || null,
    protectedAccountRef: maskProtectedAccountRef(actor.email),
    eventCategory: 'EMERGENCY_LOCKDOWN',
    ipAddress,
    riskScore: 100,
    severity: 'CRITICAL',
    detectionReason: `Protected emergency lockdown (${lockdownUid}) initiated for scope ${normalizedScope}: ${reason}`,
    securityAction: 'EMERGENCY_LOCKDOWN',
    evidenceSnapshot: { lockdownUid, scope: normalizedScope, actionsTaken, approvalReference: approvalReference || null }
  });

  return { lockdown: ins.rows[0], actionsTaken, incident };
}

async function liftEmergencyLockdown(actor, lockdownId, { liftNote }, { ipAddress = null } = {}) {
  const upd = await query(
    `UPDATE cde_soc_lockdowns
     SET status = 'LIFTED', lifted_by = $2, lift_note = $3, lifted_at = NOW()
     WHERE (id::text = $1 OR lockdown_uid = $1) AND status = 'ACTIVE'
     RETURNING *`,
    [String(lockdownId), actor.id, liftNote]
  );
  if (upd.rowCount === 0) {
    throw httpError(404, 'ACTIVE_LOCKDOWN_NOT_FOUND', 'Active emergency lockdown record not found.');
  }

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_SOC_EMERGENCY_LOCKDOWN_LIFTED',
    ipAddress,
    severity: 'CRITICAL',
    metadata: { lockdownUid: upd.rows[0].lockdown_uid, liftedBy: actor.id, liftNote }
  });

  return { lockdown: upd.rows[0] };
}

async function listLockdowns({ status = null } = {}) {
  const params = [];
  const where = status ? (params.push(String(status).toUpperCase()), 'WHERE l.status = $1') : '';
  const res = await query(
    `SELECT l.*,
            s.system_id, s.system_name,
            t.tenant_code, t.organization_name,
            i.email AS initiated_by_email,
            lf.email AS lifted_by_email
     FROM cde_soc_lockdowns l
     LEFT JOIN cde_registered_systems s ON s.id = l.registered_system_id
     LEFT JOIN cde_global_tenants t ON t.id = l.global_tenant_id
     JOIN cde_developer_identities i ON i.id = l.initiated_by
     LEFT JOIN cde_developer_identities lf ON lf.id = l.lifted_by
     ${where}
     ORDER BY l.initiated_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function getSocOverview() {
  const [policy, statusRes, severityRes, recent24hRes, activeLockdownsRes] = await Promise.all([
    getRiskPolicy(),
    query('SELECT investigation_status, COUNT(*)::int AS cnt FROM cde_security_incidents GROUP BY investigation_status'),
    query('SELECT severity, COUNT(*)::int AS cnt FROM cde_security_incidents GROUP BY severity'),
    query("SELECT COUNT(*)::int AS cnt FROM cde_security_incidents WHERE event_category = 'FAILED_LOGIN_EARLY_WARNING' AND occurred_at >= NOW() - INTERVAL '24 hours'"),
    query("SELECT COUNT(*)::int AS cnt FROM cde_soc_lockdowns WHERE status = 'ACTIVE'")
  ]);

  const byStatus = {};
  for (const r of statusRes.rows) byStatus[r.investigation_status] = r.cnt;
  const bySeverity = {};
  for (const r of severityRes.rows) bySeverity[r.severity] = r.cnt;

  return {
    policy,
    covertSurveillanceProhibited: true,
    summary: {
      openIncidents: byStatus.OPEN || 0,
      investigatingIncidents: byStatus.INVESTIGATING || 0,
      containedIncidents: byStatus.CONTAINED || 0,
      resolvedIncidents: (byStatus.RESOLVED || 0) + (byStatus.FALSE_POSITIVE || 0),
      criticalIncidents: bySeverity.CRITICAL || 0,
      highIncidents: bySeverity.HIGH || 0,
      earlyFailedLoginWarnings24h: recent24hRes.rows[0]?.cnt || 0,
      activeEmergencyLockdowns: activeLockdownsRes.rows[0]?.cnt || 0
    },
    byStatus,
    bySeverity
  };
}

module.exports = {
  BASE_RISK_SCORES,
  getRiskPolicy,
  updateRiskPolicy,
  recordFailedLoginAndEvaluate,
  ingestSecuritySignal,
  listIncidents,
  getIncidentDetail,
  investigateIncident,
  preserveIncidentEvidence,
  initiateEmergencyLockdown,
  liftEmergencyLockdown,
  listLockdowns,
  getSocOverview
};
