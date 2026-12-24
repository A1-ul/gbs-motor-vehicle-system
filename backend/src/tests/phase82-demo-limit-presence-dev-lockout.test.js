'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { query, getPrimaryPool, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 82 — Demo 10-Entry Limit, Live Online Presence & 30-Min Developer Lockout', () => {
  let app;
  let demoTenantId;
  let demoAdminToken;
  let demoMechanicToken;
  let demoMechanicUserId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    const pool = getPrimaryPool();
    await pool.query(
      `DELETE FROM developer_login_lockouts WHERE device_fingerprint IN ('PHASE82-LOCK-TEST-FP', 'PHASE82-VALID-DEV-FP')`
    ).catch(() => {});
    await pool.query(
      `DELETE FROM developer_intrusion_attempts WHERE device_fingerprint = 'PHASE82-LOCK-TEST-FP'`
    ).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Demo Sandbox behaves like Live Production up to 10 entries, then returns 403 DEMO_TRIAL_LIMIT_REACHED on 11th', async () => {
    const createRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(createRes.status).toBe(201);
    expect(createRes.body.demoSession.isDemoSandbox).toBe(true);
    expect(createRes.body.demoTrialQuota).toEqual({
      used: 0,
      limit: 10,
      remaining: 10,
      limitReached: false
    });

    demoTenantId = createRes.body.demoSession.tenantId;
    const adminAcc = createRes.body.roleAccounts.find((r) => r.roleCode === 'TENANT_ADMIN');
    const mechAcc = createRes.body.roleAccounts.find((r) => r.roleCode === 'MECHANIC');
    demoAdminToken = adminAcc.accessToken;
    demoMechanicToken = mechAcc.accessToken;
    demoMechanicUserId = mechAcc.userId;

    const catRes = await request(app)
      .get('/api/v1/machines/catalog')
      .set('Authorization', `Bearer ${demoAdminToken}`);
    expect(catRes.status).toBe(200);
    const generation = catRes.body.generations[0];
    const generationId = generation.id;
    const prodYear = Number(generation.year_start) || 2023;

    for (let i = 1; i <= 10; i += 1) {
      const mRes = await request(app)
        .post('/api/v1/machines')
        .set('Authorization', `Bearer ${demoAdminToken}`)
        .send({
          generationId,
          vinOrSerial: `DEMO-LIMIT-VIN-${Date.now()}-${i}`,
          registrationPlate: `DM-${i}`,
          productionYear: prodYear,
          odometerKm: 1200 + i
        });
      expect(mRes.status).toBe(201);
      expect(mRes.headers['x-gbs-demo-trial-used']).toBe(String(i));
    }

    const quotaRes = await request(app)
      .get('/api/v1/demo/trial-quota')
      .set('Authorization', `Bearer ${demoAdminToken}`);
    expect(quotaRes.status).toBe(200);
    expect(quotaRes.body.demoTrialQuota).toEqual({
      used: 10,
      limit: 10,
      remaining: 0,
      limitReached: true
    });

    const eleventhRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${demoAdminToken}`)
      .send({
        generationId,
        vinOrSerial: `DEMO-LIMIT-VIN-${Date.now()}-11`,
        registrationPlate: 'DM-11',
        productionYear: prodYear,
        odometerKm: 1211
      });
    expect(eleventhRes.status).toBe(403);
    expect(eleventhRes.body.error.code).toBe('DEMO_TRIAL_LIMIT_REACHED');

    // Read operations continue to work seamlessly at 10/10
    const listRes = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${demoAdminToken}`);
    expect(listRes.status).toBe(200);
  });

  test('2. Authenticated users across roles can view live online members & sanitized Developer status without secret leaks', async () => {
    const hbRes = await request(app)
      .post('/api/v1/users/presence/heartbeat')
      .set('Authorization', `Bearer ${demoMechanicToken}`)
      .send({ status: 'ONLINE' });
    expect(hbRes.status).toBe(200);
    expect(hbRes.body.status).toBe('ONLINE');

    const dirRes = await request(app)
      .get('/api/v1/users/online')
      .set('Authorization', `Bearer ${demoMechanicToken}`);
    expect(dirRes.status).toBe(200);
    expect(Array.isArray(dirRes.body.members)).toBe(true);
    expect(dirRes.body.members.some((m) => m.id === demoMechanicUserId && m.isOnline)).toBe(true);

    // Platform Support Authority status exposed safely without credentials or hidden route
    const devAuth = dirRes.body.developerAuthority;
    expect(devAuth).toBeDefined();
    expect(devAuth.id).toBe('platform-support-authority');
    expect(devAuth.isDeveloperAuthority).toBe(true);
    expect(typeof devAuth.isOnline).toBe('boolean');
    const serialized = JSON.stringify(dirRes.body);
    expect(serialized).not.toContain('gabosei48@gmail.com');
    expect(serialized).not.toContain('/gbs-dev-portal');

    const profRes = await request(app)
      .get(`/api/v1/users/online/${demoMechanicUserId}/profile`)
      .set('Authorization', `Bearer ${demoAdminToken}`);
    expect(profRes.status).toBe(200);
    expect(profRes.body.profile.id).toBe(demoMechanicUserId);
    expect(profRes.body.profile.isOnline).toBe(true);

    const devProfRes = await request(app)
      .get('/api/v1/users/online/platform-support-authority/profile')
      .set('Authorization', `Bearer ${demoMechanicToken}`);
    expect(devProfRes.status).toBe(200);
    expect(devProfRes.body.profile.isDeveloperAuthority).toBe(true);

    // Non-existent / cross-tenant user profile blocked
    const missRes = await request(app)
      .get('/api/v1/users/online/00000000-0000-0000-0000-000000000099/profile')
      .set('Authorization', `Bearer ${demoMechanicToken}`);
    expect(missRes.status).toBe(404);
  });

  test('3. Unauthorized developer login attempts capture telemetry and trigger 30-min lockout blocking inputs', async () => {
    const devEmail = config.developer.email || 'gabosei48@gmail.com';
    const devPassword = config.developer.initialPassword || process.env.DEVELOPER_INITIAL_PASSWORD;

    // Attempt #1 -> 401 with telemetry recorded & 1 remaining attempt
    const fail1 = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: 'WrongDevPassword#1',
        deviceFingerprint: 'PHASE82-LOCK-TEST-FP',
        gpsLatitude: 5.603717,
        gpsLongitude: -0.186964
      });
    expect(fail1.status).toBe(401);
    expect(fail1.body.error.code).toBe('INVALID_DEVELOPER_CREDENTIALS');
    expect(fail1.body.error.details.remainingAttemptsBeforeLockout).toBe(1);

    // Attempt #2 -> triggers 30-minute lockout (423 DEVELOPER_LOGIN_LOCKED_30M)
    const fail2 = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: 'WrongDevPassword#2',
        deviceFingerprint: 'PHASE82-LOCK-TEST-FP',
        gpsLatitude: 5.603717,
        gpsLongitude: -0.186964
      });
    expect(fail2.status).toBe(423);
    expect(fail2.body.error.code).toBe('DEVELOPER_LOGIN_LOCKED_30M');
    expect(fail2.body.error.details.locked).toBe(true);
    expect(fail2.body.error.details.remainingSeconds).toBeGreaterThan(1700);

    // Public lockout-status endpoint informs frontend to hide all text entry inputs
    const statusRes = await request(app)
      .get('/api/v1/dev-control/auth/lockout-status')
      .query({ deviceFingerprint: 'PHASE82-LOCK-TEST-FP' });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.locked).toBe(true);
    expect(statusRes.body.remainingSeconds).toBeGreaterThan(1700);

    // Even valid credentials rejected with 423 while 30-min lockout is active for that fingerprint
    const blockedValid = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPassword,
        deviceFingerprint: 'PHASE82-LOCK-TEST-FP'
      });
    expect(blockedValid.status).toBe(423);
    expect(blockedValid.body.error.code).toBe('DEVELOPER_LOGIN_LOCKED_30M');

    // Authorized Developer logs in from clean workstation fingerprint to audit attempts & live online users
    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPassword,
        deviceFingerprint: 'PHASE82-VALID-DEV-FP'
      });
    expect(devLogin.status).toBe(200);
    const devToken = devLogin.body.accessToken;

    const intrusionRes = await request(app)
      .get('/api/v1/dev-control/security/intrusion-attempts?limit=20')
      .set('Authorization', `Bearer ${devToken}`);
    expect(intrusionRes.status).toBe(200);
    const captured = intrusionRes.body.attempts.filter((a) => a.device_fingerprint === 'PHASE82-LOCK-TEST-FP');
    expect(captured.length).toBeGreaterThanOrEqual(2);
    expect(captured.some((a) => a.google_maps_url === 'https://www.google.com/maps?q=5.603717,-0.186964')).toBe(true);

    const onlineRes = await request(app)
      .get('/api/v1/dev-control/users/online')
      .set('Authorization', `Bearer ${devToken}`);
    expect(onlineRes.status).toBe(200);
    expect(onlineRes.body.developerOnline).toBe(true);

    // Verify HiddenDeveloperPortal.jsx hides all login input fields when lockoutState.locked is true
    const portalSource = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/pages/HiddenDeveloperPortal.jsx'),
      'utf8'
    );
    expect(portalSource).toContain('lockoutState.locked ? (');
    expect(portalSource).toContain('data-testid="dev-lockout-panel"');
    expect(portalSource).toContain('id="dev-email"');

    // Verify OnlinePresenceModal has zero title= attributes
    const modalSource = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/components/OnlinePresenceModal.jsx'),
      'utf8'
    );
    expect(modalSource).not.toMatch(/\btitle\s*=/);
  });
});
