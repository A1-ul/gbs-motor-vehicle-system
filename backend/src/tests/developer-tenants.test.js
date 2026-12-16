'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const crypto = require('crypto');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { requireMinCompetenceTier, loadSafetyPolicy } = require('../middleware/rbac.middleware');
const { evaluateAllSubscriptionCountdowns } = require('../tenants/countdown.engine');

describe('Phase 4 — Hidden Developer Control Center, Multi-Tenant Onboarding, Countdowns, Billing, GPS & Backups', () => {
  let srv;
  const devEmail = 'phase4-dev@gbs-uimdes.internal';
  const devPass = 'DevMasterPass#2026!';
  const deviceFp = 'DEV-WORKSTATION-PHASE4-FP01';
  let totpSecret;
  let devId;
  let devToken;

  let tenantId;
  let tenantUid;
  let tenantCode;
  let adminToken;
  let createdBackupFiles = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    // Clean any leftover Phase 4 test artifacts
    await query("DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)", [devEmail]);
    await query("DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)", [devEmail]);
    await query("DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)", [devEmail]);
    await query("DELETE FROM recovery_validations WHERE validated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)", [devEmail]);
    await query("DELETE FROM backup_records WHERE created_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)", [devEmail]);
    await query("DELETE FROM system_controls WHERE control_key LIKE 'LAST_REMOTE_%' OR control_key = 'MAINTENANCE_MODE'");
    await query("DELETE FROM geofences WHERE created_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)", [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const existingTenants = await query("SELECT id FROM tenants WHERE name = 'Accra Apex Heavy Motors'");
    for (const row of existingTenants.rows) {
      await cleanupTenant(row.id);
    }

    const devInit = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      returnSecretForBootstrap: true
    });
    devId = devInit.developer.id;
    totpSecret = devInit.bootstrapTotpSecret;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
  });

  async function cleanupTenant(id) {
    await query('DELETE FROM location_history WHERE tenant_id = $1', [id]);
    await query('DELETE FROM geofences WHERE tenant_id = $1', [id]);
    await query('DELETE FROM tenant_locations WHERE tenant_id = $1', [id]);
    await query('DELETE FROM billing_transactions WHERE tenant_id = $1', [id]);
    await query('DELETE FROM invoices WHERE tenant_id = $1', [id]);
    await query('DELETE FROM subscription_history WHERE tenant_id = $1', [id]);
    await query('DELETE FROM subscriptions WHERE tenant_id = $1', [id]);
    await query('DELETE FROM audit_logs WHERE tenant_id = $1', [id]);
    await query('DELETE FROM security_events WHERE tenant_id = $1', [id]);
    await query('DELETE FROM notifications WHERE tenant_id = $1', [id]);
    await query('DELETE FROM user_sessions WHERE tenant_id = $1', [id]);
    await query('DELETE FROM users WHERE tenant_id = $1', [id]);
    await query('DELETE FROM departments WHERE tenant_id = $1', [id]);
    await query('DELETE FROM institutions WHERE tenant_id = $1', [id]);
    await query('DELETE FROM developer_audit_logs WHERE target_tenant_id = $1', [id]);
    await query('DELETE FROM tenants WHERE id = $1', [id]);
  }

  afterAll(async () => {
    await query("DELETE FROM system_controls WHERE control_key = 'MAINTENANCE_MODE'");
    if (tenantId) {
      await cleanupTenant(tenantId);
    }
    if (devId) {
      await query('DELETE FROM developer_audit_logs WHERE developer_id = $1', [devId]);
      await query('DELETE FROM developer_sessions WHERE developer_id = $1', [devId]);
      await query('DELETE FROM developer_devices WHERE developer_id = $1', [devId]);
      await query('DELETE FROM recovery_validations WHERE validated_by_developer_id = $1', [devId]);
      await query('DELETE FROM backup_records WHERE created_by_developer_id = $1', [devId]);
      await query("DELETE FROM system_controls WHERE updated_by_developer_id = $1", [devId]);
      await query('DELETE FROM developer_accounts WHERE id = $1', [devId]);
    }
    for (const filePath of createdBackupFiles) {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-055: Unrestricted engine/vehicle repair policy unlocks all methods with non-blocking safety advisories', async () => {
    const policy = loadSafetyPolicy();
    expect(policy.unrestrictedEngineVehicleResolution).toBe(true);

    const mockReq = {
      user: { id: 'u1', tenantId: 't1', roleCode: 'MECHANIC', competenceTier: 2, email: 'mech@test.local' },
      ip: '127.0.0.1',
      originalUrl: '/api/v1/repair/test'
    };
    const mockRes = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();

    await requireMinCompetenceTier(4)(mockReq, mockRes, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(mockRes.status).not.toHaveBeenCalled();
    expect(mockReq.safetyAdvisories).toHaveLength(1);
    expect(mockReq.safetyAdvisories[0].unrestrictedAccessGranted).toBe(true);
  });

  test('REQ-007 / M38: Hidden Developer MFA + Device Verification + 5-Channel Logging + Public Non-Exposure', async () => {
    // Public discovery must NEVER advertise /dev-control
    const apiRoot = await request(srv.app).get('/api/v1');
    expect(apiRoot.status).toBe(200);
    expect(JSON.stringify(apiRoot.body)).not.toContain('dev-control');

    // Invalid TOTP code rejected
    const badMfa = await request(srv.app).post('/api/v1/dev-control/auth/login').send({
      email: devEmail,
      password: devPass,
      totpCode: '000000',
      deviceFingerprint: deviceFp
    });
    expect(badMfa.status).toBe(401);

    // Valid password + valid TOTP on unverified device blocked until device verification
    const validTotp = generateCurrentTotpCode(totpSecret);
    const unverifiedRes = await request(srv.app).post('/api/v1/dev-control/auth/login').send({
      email: devEmail,
      password: devPass,
      totpCode: validTotp,
      deviceFingerprint: deviceFp,
      trustFirstDevice: false
    });
    expect(unverifiedRes.status).toBe(403);
    expect(unverifiedRes.body.error.code).toBe('DEVICE_VERIFICATION_REQUIRED');

    // Verify device explicitly using password + TOTP
    const verifyRes = await request(srv.app).post('/api/v1/dev-control/auth/verify-device').send({
      email: devEmail,
      password: devPass,
      totpCode: generateCurrentTotpCode(totpSecret),
      deviceFingerprint: deviceFp,
      deviceLabel: 'Chief Engineer ThinkPad'
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);

    // Complete Developer login
    const loginRes = await request(srv.app).post('/api/v1/dev-control/auth/login').send({
      email: devEmail,
      password: devPass,
      totpCode: generateCurrentTotpCode(totpSecret),
      deviceFingerprint: deviceFp
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.accessToken).toBeTruthy();
    expect(loginRes.body.developer.mfaVerified).toBe(true);
    devToken = loginRes.body.accessToken;

    // Verify all 5 log channels (AUDIT, SECURITY, DEVICE, SESSION, ACTIVITY) were recorded
    const logsRes = await request(srv.app)
      .get('/api/v1/dev-control/logs')
      .set('Authorization', `Bearer ${devToken}`);
    expect(logsRes.status).toBe(200);
    const channels = new Set(logsRes.body.logs.map((l) => l.log_channel));
    expect(['AUDIT', 'SECURITY', 'DEVICE', 'SESSION', 'ACTIVITY'].every((c) => channels.has(c))).toBe(true);
  });

  test('REQ-008: Institution Onboarding -> Developer Review/Approval -> Automated Provisioning & Live Console Counts', async () => {
    const regRes = await request(srv.app).post('/api/v1/tenants/register').send({
      institutionName: 'Accra Apex Heavy Motors',
      institutionType: 'Heavy Equipment & Automotive Diagnostic Workshop',
      country: 'Ghana',
      region: 'Greater Accra',
      city: 'Accra',
      physicalAddress: 'Plot 42 Industrial Area, Tema Motorway',
      gpsLatitude: 5.6315,
      gpsLongitude: -0.1452,
      officialEmail: 'info@accra-apex.local',
      officialPhone: '+233302000111',
      website: 'https://accra-apex.example',
      registrationNumber: 'GH-REG-2026-4410',
      businessLicenseNumber: 'BL-ACC-9910',
      taxIdNumber: 'TIN-GH-77881',
      repFullName: 'Kwame Mensah',
      repPosition: 'Managing Director',
      repEmail: 'kwame@accra-apex.local',
      repPhone: '+233244000111',
      administratorName: 'Ama Boateng',
      administratorEmail: 'ama.admin@accra-apex.local',
      administratorPhone: '+233244000222',
      adminPassword: 'WorkshopAdmin#2026',
      confirmPassword: 'WorkshopAdmin#2026',
      termsAccepted: true,
      privacyAccepted: true,
      dataProcessingConsent: true,
      planCode: 'PRO_ENGINEERING',
      billingCycle: 'MONTHLY'
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.status).toBe('PENDING');
    expect(regRes.body.tenantUid).toMatch(/^TEN-/);
    expect(regRes.body.tenantCode).toMatch(/^GBS-/);
    tenantId = regRes.body.tenantId;
    tenantUid = regRes.body.tenantUid;
    tenantCode = regRes.body.tenantCode;

    // Developer console summary counts match live DB
    const summaryBefore = await request(srv.app)
      .get('/api/v1/dev-control/tenants/summary')
      .set('Authorization', `Bearer ${devToken}`);
    expect(summaryBefore.status).toBe(200);
    expect(summaryBefore.body.summary.unverified_tenants).toBeGreaterThanOrEqual(1);

    // Developer verifies contacts and approves -> automated provisioning runs
    const verRes = await request(srv.app)
      .patch(`/api/v1/dev-control/tenants/${tenantId}/verify-contacts`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ emailVerified: true, phoneVerified: true });
    expect(verRes.status).toBe(200);
    expect(verRes.body.tenant.status).toBe('APPROVED');

    const appRes = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${tenantId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ trialDays: 30 });
    expect(appRes.status).toBe(200);
    expect(appRes.body.provisioned.status).toBe('ACTIVE_TRIAL');
    expect(appRes.body.provisioned.departmentsCreated).toBe(4);
    expect(appRes.body.provisioned.provisionedAdmin.email).toBe('ama.admin@accra-apex.local');

    // Provisioned Tenant Admin logs in immediately via compulsory role portal
    const loginAdmin = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode,
      roleCode: 'TENANT_ADMIN',
      email: 'ama.admin@accra-apex.local',
      password: 'WorkshopAdmin#2026'
    });
    expect(loginAdmin.status).toBe(200);
    adminToken = loginAdmin.body.accessToken;

    // Tenant Admin CANNOT access hidden Developer Control Center or GPS map
    const blockedDevSummary = await request(srv.app)
      .get('/api/v1/dev-control/tenants/summary')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(blockedDevSummary.status).toBe(401);

    const blockedGps = await request(srv.app)
      .get('/api/v1/dev-control/locations')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(blockedGps.status).toBe(401);
  });

  test('REQ-009 & REQ-046: Server-Authoritative Countdown, Trial Expiration, Lifecycle Commands & Billing Webhook', async () => {
    const subOverview = await request(srv.app)
      .get('/api/v1/tenants/me/subscription')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(subOverview.status).toBe(200);
    expect(subOverview.body.countdown.remainingDays).toBeGreaterThanOrEqual(29);
    expect(subOverview.body.countdown.formatted).toContain('Days');

    // Developer Countdown Dashboard
    const cdDash = await request(srv.app)
      .get('/api/v1/dev-control/countdowns')
      .set('Authorization', `Bearer ${devToken}`);
    expect(cdDash.status).toBe(200);
    const mine = cdDash.body.tenants.find((t) => t.tenantId === tenantId);
    expect(mine).toBeTruthy();
    expect(mine.countdown.remainingDays).toBeGreaterThanOrEqual(29);

    // Checkout while gateway keys unconfigured -> creates real UNPAID invoice & truthful UNCONFIGURED status
    const checkout = await request(srv.app)
      .post('/api/v1/tenants/me/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planCode: 'PRO_ENGINEERING', billingCycle: 'MONTHLY' });
    expect(checkout.status).toBe(201);
    expect(checkout.body.gatewayStatus).toBe('UNCONFIGURED');
    const invoiceId = checkout.body.invoice.id;

    // Test signed Payment Webhook when webhook secret is configured
    const prevSecret = config.integrations.payments.stripeWebhookSecret;
    config.integrations.payments.stripeWebhookSecret = 'test_stripe_whsec_gbs_2026';
    try {
      const payload = { invoiceId, externalReference: 'ch_gbs_live_001', provider: 'stripe' };
      const raw = JSON.stringify(payload);
      const validSig = crypto.createHmac('sha256', config.integrations.payments.stripeWebhookSecret).update(raw).digest('hex');

      const badSigRes = await request(srv.app)
        .post('/api/v1/tenants/webhooks/payment')
        .set('stripe-signature', 'invalid-signature')
        .send(payload);
      expect(badSigRes.status).toBe(401);

      const okWhRes = await request(srv.app)
        .post('/api/v1/tenants/webhooks/payment')
        .set('stripe-signature', validSig)
        .send(payload);
      expect(okWhRes.status).toBe(200);
      expect(okWhRes.body.subscriptionStatus).toBe('ACTIVE_PAID');
    } finally {
      config.integrations.payments.stripeWebhookSecret = prevSecret;
    }

    // Lifecycle commands: LOCK -> Tenant login blocked; UNLOCK -> restored
    const lockRes = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${tenantId}/commands/LOCK`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ reason: 'Compliance inspection lock' });
    expect(lockRes.status).toBe(200);
    expect(lockRes.body.tenant.status).toBe('LOCKED');

    const lockedMe = await request(srv.app)
      .get('/api/v1/tenants/me/subscription')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(lockedMe.status).toBe(403);
    expect(lockedMe.body.error.code).toBe('TENANT_ACCESS_RESTRICTED');

    const unlockRes = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${tenantId}/commands/UNLOCK`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ reason: 'Inspection cleared' });
    expect(unlockRes.status).toBe(200);
    expect(unlockRes.body.tenant.is_locked).toBe(false);

    // Day 0 automatic trial expiration preserves tenant data
    await query(
      `UPDATE subscriptions
       SET status = 'ACTIVE_TRIAL', trial_end_at = NOW() - INTERVAL '2 hours', subscription_end_at = NULL
       WHERE tenant_id = $1`,
      [tenantId]
    );
    await query("UPDATE tenants SET status = 'ACTIVE_TRIAL' WHERE id = $1", [tenantId]);

    const sweep = await evaluateAllSubscriptionCountdowns();
    expect(sweep.actionsCount).toBeGreaterThanOrEqual(1);
    const expiredCheck = await query('SELECT status FROM tenants WHERE id = $1', [tenantId]);
    expect(expiredCheck.rows[0].status).toBe('TRIAL_EXPIRED');

    // Extend trial back to active + verify analytics
    const extRes = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${tenantId}/commands/EXTEND_TRIAL`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ days: 20, reason: 'Grace renewal' });
    expect(extRes.status).toBe(200);

    const analyticsRes = await request(srv.app)
      .get('/api/v1/dev-control/analytics')
      .set('Authorization', `Bearer ${devToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(Number(analyticsRes.body.analytics.revenueByPlan.find((p) => p.plan_code === 'PRO_ENGINEERING').paid_revenue_usd)).toBeGreaterThanOrEqual(299);
  });

  test('REQ-010: Developer-Only Live GPS Mapping, Geofence Breach Detection & Emergency Dispatch', async () => {
    const fenceRes = await request(srv.app)
      .post('/api/v1/dev-control/geofences')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        tenantId,
        name: 'Accra Main Workshop Perimeter',
        centerLatitude: 5.6315,
        centerLongitude: -0.1452,
        radiusMeters: 2000,
        alertOnExit: true
      });
    expect(fenceRes.status).toBe(201);

    // Inside geofence ping
    const pingIn = await request(srv.app)
      .post('/api/v1/tenants/me/location/ping')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ branchName: 'Accra Apex Heavy Motors HQ', latitude: 5.6320, longitude: -0.1450, activeMachinesCount: 4 });
    expect(pingIn.status).toBe(200);
    expect(pingIn.body.geofenceBreached).toBe(false);
    // Tenant NEVER receives multi-tenant pins
    expect(pingIn.body.pins).toBeUndefined();

    // Outside geofence ping (~150 km away in Kumasi) triggers breach alert
    const pingOut = await request(srv.app)
      .post('/api/v1/tenants/me/location/ping')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ branchName: 'Accra Apex Heavy Motors HQ', latitude: 6.6885, longitude: -1.6244, activeMachinesCount: 4 });
    expect(pingOut.status).toBe(200);
    expect(pingOut.body.geofenceBreached).toBe(true);

    const mapRes = await request(srv.app)
      .get('/api/v1/dev-control/locations')
      .set('Authorization', `Bearer ${devToken}`);
    expect(mapRes.status).toBe(200);
    expect(mapRes.body.developerOnlyAccess).toBe(true);
    expect(mapRes.body.pins.some((p) => p.tenant_id === tenantId)).toBe(true);

    const emerRes = await request(srv.app)
      .post(`/api/v1/dev-control/locations/${tenantId}/emergency-dispatch`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ supportTeam: 'GBS Mobile Heavy Hydraulics Unit #2', notes: 'Excavator hydraulic line rupture' });
    expect(emerRes.status).toBe(200);
    expect(emerRes.body.location.emergency_flag).toBe(true);

    const histRes = await request(srv.app)
      .get(`/api/v1/dev-control/locations/${tenantId}/history`)
      .set('Authorization', `Bearer ${devToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.history.some((h) => h.event_type === 'GEOFENCE_BREACH')).toBe(true);
    expect(histRes.body.history.some((h) => h.event_type === 'EMERGENCY_DISPATCH')).toBe(true);
  });

  test('REQ-011 & REQ-012: Live Telemetry, Remote Maintenance Mode & AES-256-GCM Encrypted Backup + Test Restore', async () => {
    const telRes = await request(srv.app)
      .get('/api/v1/dev-control/telemetry')
      .set('Authorization', `Bearer ${devToken}`);
    expect(telRes.status).toBe(200);
    expect(telRes.body.live.services.database.status).toBe('CONNECTED');

    const diagRes = await request(srv.app)
      .get('/api/v1/dev-control/diagnostics')
      .set('Authorization', `Bearer ${devToken}`);
    expect(diagRes.status).toBe(200);
    expect(diagRes.body.report.overallHealth).toBeTruthy();

    const optRes = await request(srv.app)
      .post('/api/v1/dev-control/remote/action')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ action: 'OPTIMIZE_DB' });
    expect(optRes.status).toBe(200);
    expect(optRes.body.result.status).toBe('OPTIMIZED');

    // Maintenance mode blocks tenant routes (503) while keeping /health & /dev-control reachable
    const maintOn = await request(srv.app)
      .post('/api/v1/dev-control/remote/maintenance-mode')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ enabled: true, message: 'Upgrading diagnostics engine' });
    expect(maintOn.status).toBe(200);

    const blockedTenantCall = await request(srv.app)
      .get('/api/v1/tenants/plans');
    expect(blockedTenantCall.status).toBe(503);
    expect(blockedTenantCall.body.error.code).toBe('MAINTENANCE_MODE_ACTIVE');

    const healthDuringMaint = await request(srv.app).get('/api/v1/health');
    expect(healthDuringMaint.status).toBe(200);

    const maintOff = await request(srv.app)
      .post('/api/v1/dev-control/remote/maintenance-mode')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ enabled: false });
    expect(maintOff.status).toBe(200);

    // Create AES-256-GCM encrypted backup -> SHA-256 & non-destructive test-restore verification
    const bkRes = await request(srv.app)
      .post('/api/v1/dev-control/backups')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ backupType: 'DATABASE', triggerMode: 'MANUAL' });
    expect(bkRes.status).toBe(201);
    expect(bkRes.body.backup.encryption_algorithm).toBe('aes-256-gcm');
    expect(bkRes.body.backup.verification_status).toBe('PENDING');
    createdBackupFiles.push(bkRes.body.backup.file_path);

    const vrRes = await request(srv.app)
      .post(`/api/v1/dev-control/backups/${bkRes.body.backup.id}/verify-restore`)
      .set('Authorization', `Bearer ${devToken}`);
    expect(vrRes.status).toBe(200);
    expect(vrRes.body.verificationStatus).toBe('VERIFIED');
    expect(vrRes.body.validation.checksum_matched).toBe(true);
    expect(vrRes.body.validation.decryption_verified).toBe(true);
    expect(vrRes.body.validation.restore_test_passed).toBe(true);
    expect(vrRes.body.validation.restored_table_count).toBeGreaterThanOrEqual(90);
  });
});
