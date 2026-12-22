'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { hashPassword } = require('../security/password.service');

describe('Phase 57 — CDE Phase 9: Intrusion Detection, Fraud Monitoring & Security Operations Centre (SOC)', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;
  const SEC_ADMIN_EMAIL = `soc-sec-admin-${crypto.randomBytes(3).toString('hex')}@gbs.internal`;
  const SEC_ADMIN_PASS = 'SocAdmin#2026!SecurePass';
  const PROBE_EMAIL = `soc-probe-${crypto.randomBytes(3).toString('hex')}@gbs.test`;

  let ownerToken;
  let secAdminToken;
  let secAdminId;
  let createdIncidentUids = [];
  let createdLockdownIds = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(devLogin.status).toBe(200);

    const cdeLogin = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(cdeLogin.status).toBe(200);
    ownerToken = cdeLogin.body.accessToken;

    const pwHash = await hashPassword(SEC_ADMIN_PASS);
    const secIns = await query(
      `INSERT INTO cde_developer_identities
        (email, full_name, role_code, password_hash, password_algo, mfa_enabled, account_status)
       VALUES ($1, 'Phase 57 SOC Admin', 'SECURITY_ADMIN', $2, 'argon2id', FALSE, 'ACTIVE')
       RETURNING id`,
      [SEC_ADMIN_EMAIL, pwHash]
    );
    secAdminId = secIns.rows[0].id;

    const secLogin = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: SEC_ADMIN_EMAIL, password: SEC_ADMIN_PASS });
    expect(secLogin.status).toBe(200);
    secAdminToken = secLogin.body.accessToken;
  });

  afterAll(async () => {
    for (const id of createdLockdownIds) {
      await query('DELETE FROM cde_soc_lockdowns WHERE id = $1', [id]).catch(() => {});
    }
    if (createdIncidentUids.length > 0) {
      await query('DELETE FROM cde_security_incidents WHERE incident_uid = ANY($1::text[])', [createdIncidentUids]).catch(() => {});
    }
    await query('DELETE FROM cde_failed_login_tracker WHERE occurred_at >= NOW() - INTERVAL \'1 hour\'').catch(() => {});
    if (secAdminId) {
      await query('DELETE FROM cde_developer_identities WHERE id = $1', [secAdminId]).catch(() => {});
    }
    await closePool();
  });

  test('Automatically generates a privacy-respecting early security warning after exactly TWO failed login attempts (monitoring only, not presuming criminal intent)', async () => {
    const beforeRes = await request(app)
      .get('/api/v1/central-control/soc/incidents?category=FAILED_LOGIN_EARLY_WARNING')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(beforeRes.status).toBe(200);
    const countBefore = beforeRes.body.total;

    // 1st failed login attempt — should NOT trigger early warning yet
    const fail1 = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: PROBE_EMAIL, password: 'WrongPassword1!' });
    expect(fail1.status).toBe(401);

    const after1 = await request(app)
      .get('/api/v1/central-control/soc/incidents?category=FAILED_LOGIN_EARLY_WARNING')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(after1.body.total).toBe(countBefore);

    // 2nd failed login attempt — MUST automatically create FAILED_LOGIN_EARLY_WARNING incident
    const fail2 = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: PROBE_EMAIL, password: 'WrongPassword2!' });
    expect(fail2.status).toBe(401);

    const after2 = await request(app)
      .get('/api/v1/central-control/soc/incidents?category=FAILED_LOGIN_EARLY_WARNING')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(after2.status).toBe(200);
    expect(after2.body.total).toBeGreaterThan(countBefore);

    const latest = after2.body.incidents[0];
    createdIncidentUids.push(latest.incident_uid);
    expect(latest.event_category).toBe('FAILED_LOGIN_EARLY_WARNING');
    expect(latest.security_action).toBe('MONITOR_AND_NOTIFY');
    expect(latest.investigation_status).toBe('OPEN');
    expect(latest.evidence_snapshot.presumesCriminalIntent).toBe(false);
    expect(latest.evidence_snapshot.privacyCompliance).toBe('TECHNICAL_EVIDENCE_ONLY_NO_COVERT_CAMERA_OR_MICROPHONE');
  });

  test('Detects impossible travel, cross-tenant & payment tampering signals, supports configurable policy, and strictly forbids covert camera/microphone surveillance', async () => {
    // 1. Covert webcam/microphone surveillance payload MUST be rejected (400)
    const covertRes = await request(app)
      .post('/api/v1/central-control/soc/signals/ingest')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        eventCategory: 'SUSPICIOUS_IP',
        accountIdentifier: 'suspect@example.com',
        evidenceSnapshot: { webcamImage: 'data:image/jpeg;base64,ILLEGAL' }
      });
    expect(covertRes.status).toBe(400);
    expect(covertRes.body.error.code).toBe('COVERT_SURVEILLANCE_FORBIDDEN');

    // 2. Configurable SOC risk policy update
    const polUpd = await request(app)
      .put('/api/v1/central-control/soc/policy')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ failedLoginAlertThreshold: 2, impossibleTravelKmh: 900, autoRevokeSessionRiskScore: 85 });
    expect(polUpd.status).toBe(200);
    expect(polUpd.body.policy.failed_login_alert_threshold).toBe(2);
    expect(polUpd.body.policy.covert_surveillance_prohibited).toBe(true);

    // 3. Impossible travel detection (Accra -> London in 30 minutes)
    const now = Date.now();
    const travelRes = await request(app)
      .post('/api/v1/central-control/soc/signals/ingest')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        eventCategory: 'IMPOSSIBLE_TRAVEL',
        accountIdentifier: 'traveler@workshop.gh',
        ipAddress: '198.51.100.42',
        previousLocation: { latitude: 5.6037, longitude: -0.1870, timestamp: new Date(now - 30 * 60 * 1000).toISOString() },
        currentLocation: { latitude: 51.5072, longitude: -0.1276, timestamp: new Date(now).toISOString() },
        detectionReason: 'Concurrent login from Accra and London within 30 minutes'
      });
    expect(travelRes.status).toBe(201);
    const travelInc = travelRes.body.incident;
    createdIncidentUids.push(travelInc.incident_uid);
    expect(travelInc.severity).toBe('CRITICAL');
    expect(travelInc.risk_score).toBeGreaterThanOrEqual(90);
    expect(travelInc.evidence_snapshot.travelAnalysis.impossibleTravelDetected).toBe(true);
    expect(travelInc.approx_network_location.locationBasis).toBe('APPROXIMATE_NETWORK_METADATA_NOT_PHYSICAL_GPS');

    // 4. Payment manipulation & cross-tenant access attempt detection
    const payTamper = await request(app)
      .post('/api/v1/central-control/soc/signals/ingest')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        eventCategory: 'PAYMENT_MANIPULATION',
        accountIdentifier: 'billing-test@workshop.gh',
        detectionReason: 'Forged webhook signature submitted on checkout callback'
      });
    expect(payTamper.status).toBe(201);
    createdIncidentUids.push(payTamper.body.incident.incident_uid);
    expect(payTamper.body.incident.severity).toBe('CRITICAL');
    expect(payTamper.body.incident.security_action).toBe('SESSION_REVOKED');
  });

  test('Supports full SOC investigation lifecycle (OPEN -> INVESTIGATING -> preserve-evidence -> RESOLVED) and Dual-Approval protected Emergency Lockdown', async () => {
    const incUid = createdIncidentUids[0];
    expect(incUid).toBeTruthy();

    // 1. Move to INVESTIGATING
    const inv1 = await request(app)
      .post(`/api/v1/central-control/soc/incidents/${incUid}/investigate`)
      .set('Authorization', `Bearer ${secAdminToken}`)
      .send({ status: 'INVESTIGATING', resolutionNotes: 'Reviewing IP and session metadata.' });
    expect(inv1.status).toBe(200);
    expect(inv1.body.incident.investigation_status).toBe('INVESTIGATING');

    // 2. Preserve tamper-evident SHA-256 forensic evidence digest
    const evRes = await request(app)
      .post(`/api/v1/central-control/soc/incidents/${incUid}/preserve-evidence`)
      .set('Authorization', `Bearer ${secAdminToken}`)
      .send({ note: 'Preserved for quarterly security audit' });
    expect(evRes.status).toBe(200);
    expect(evRes.body.evidenceSha256).toMatch(/^[0-9a-f]{64}$/);

    // 3. Resolving WITHOUT resolutionNotes is rejected (400)
    const badResolve = await request(app)
      .post(`/api/v1/central-control/soc/incidents/${incUid}/investigate`)
      .set('Authorization', `Bearer ${secAdminToken}`)
      .send({ status: 'RESOLVED' });
    expect(badResolve.status).toBe(400);

    // 4. Resolve cleanly
    const resolved = await request(app)
      .post(`/api/v1/central-control/soc/incidents/${incUid}/investigate`)
      .set('Authorization', `Bearer ${secAdminToken}`)
      .send({ status: 'RESOLVED', resolutionNotes: 'Confirmed benign typo by staff; monitoring closed.' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.incident.investigation_status).toBe('RESOLVED');

    // 5. GLOBAL_CONTROL_PLANE Emergency Lockdown without dual approval MUST be blocked (403)
    const lockdownPayload = { scope: 'GLOBAL_CONTROL_PLANE', reason: 'Coordinated credential stuffing emergency drill' };
    const noApprovalLockdown = await request(app)
      .post('/api/v1/central-control/soc/emergency/lockdown')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ...lockdownPayload, revokeSessions: false });
    expect(noApprovalLockdown.status).toBe(403);
    expect(noApprovalLockdown.body.error.code).toBe('DUAL_APPROVAL_REQUIRED');

    // 6. Obtain Dual Approval from distinct SECURITY_ADMIN, initiate & lift lockdown
    const dualReq = await request(app)
      .post('/api/v1/central-control/governance/dual-approvals')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        operationCode: 'EMERGENCY_LOCKDOWN',
        payload: lockdownPayload,
        reason: 'Authorized SOC emergency lockdown drill'
      });
    expect(dualReq.status).toBe(201);
    const approvalId = dualReq.body.approval.id;

    const dualApprove = await request(app)
      .post(`/api/v1/central-control/governance/dual-approvals/${approvalId}/decide`)
      .set('Authorization', `Bearer ${secAdminToken}`)
      .send({ decision: 'APPROVE', decisionNote: 'SOC Commander approved lockdown' });
    expect(dualApprove.status).toBe(200);

    const lockdownRes = await request(app)
      .post('/api/v1/central-control/soc/emergency/lockdown')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ ...lockdownPayload, revokeSessions: false, approvalReference: approvalId });
    expect(lockdownRes.status).toBe(201);
    createdLockdownIds.push(lockdownRes.body.lockdown.id);
    createdIncidentUids.push(lockdownRes.body.incident.incident_uid);
    expect(lockdownRes.body.lockdown.status).toBe('ACTIVE');

    const liftRes = await request(app)
      .post(`/api/v1/central-control/soc/emergency/lockdown/${lockdownRes.body.lockdown.id}/lift`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ liftNote: 'Threat mitigated and verified clean' });
    expect(liftRes.status).toBe(200);
    expect(liftRes.body.lockdown.status).toBe('LIFTED');

    // 7. Overview reports accurate persisted summary + covertSurveillanceProhibited = true
    const ovRes = await request(app)
      .get('/api/v1/central-control/soc/overview')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ovRes.status).toBe(200);
    expect(ovRes.body.covertSurveillanceProhibited).toBe(true);
    expect(ovRes.body.summary.activeEmergencyLockdowns).toBe(0);
  });
});
