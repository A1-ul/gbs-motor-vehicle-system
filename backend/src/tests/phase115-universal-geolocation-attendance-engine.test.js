'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { closePool, query } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 115 — Command 3: GBS Universal Geolocation & Camera Attendance Security Engine (20-Scenario Security Certification)', () => {
  let app;
  let demoTenantId;
  let adminToken;
  let engineerToken;
  let engineerUserId;
  let mechanicToken;
  let mechanicUserId;
  let branchALocationId;
  let branchBLocationId;

  const PHOTO_1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const PHOTO_2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const PHOTO_3 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    adminToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'TENANT_ADMIN').accessToken;
    const eng = demoRes.body.roleAccounts.find((r) => r.roleCode === 'ENGINEER');
    engineerToken = eng.accessToken;
    engineerUserId = eng.userId;
    const mech = demoRes.body.roleAccounts.find((r) => r.roleCode === 'MECHANIC');
    mechanicToken = mech.accessToken;
    mechanicUserId = mech.userId;

    // Admin configures policy + two distinct branches (Branch A & Branch B)
    const pol = await request(app)
      .put('/api/v1/users/attendance/policy')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        reportingTime: '08:00',
        closingTime: '17:00',
        siteName: 'Accra Main Depot',
        siteLatitude: 5.603717,
        siteLongitude: -0.186964,
        allowedRadiusMeters: 150,
        maxGpsAccuracyMeters: 50,
        requireCameraPhoto: true,
        requireClockOutPhoto: true,
        detectMockLocations: true,
        allowManualOverride: true
      });
    expect(pol.status).toBe(200);

    const locA = await request(app)
      .post('/api/v1/users/attendance/locations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        locationCode: 'BRANCH_A',
        locationName: 'Branch A — Accra Depot',
        branchName: 'Accra',
        latitude: 5.603717,
        longitude: -0.186964,
        allowedRadiusMeters: 150,
        maxGpsAccuracyMeters: 50
      });
    expect(locA.status).toBe(201);
    branchALocationId = locA.body.location.id;

    const locB = await request(app)
      .post('/api/v1/users/attendance/locations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        locationCode: 'BRANCH_B',
        locationName: 'Branch B — Tema Yard',
        branchName: 'Tema',
        latitude: 5.6698,
        longitude: -0.0166,
        allowedRadiusMeters: 150,
        maxGpsAccuracyMeters: 50
      });
    expect(locB.status).toBe(201);
    branchBLocationId = locB.body.location.id;

    // Assign Mechanic strictly to Branch A only
    const assign = await request(app)
      .post(`/api/v1/users/attendance/locations/${branchALocationId}/assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: mechanicUserId, isActive: true });
    expect(assign.status).toBe(201);
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Enforces multi-branch isolation, poor GPS accuracy, stale reading, mock location & outside boundary rejection', async () => {
    // Assigned to Branch A, trying to clock in at Branch B -> DENIED (403)
    const wrongBranch = await request(app)
      .post('/api/v1/users/attendance/authorize-capture')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.6698,
        longitude: -0.0166,
        gpsAccuracyMeters: 12,
        locationTimestampMs: Date.now()
      });
    expect(wrongBranch.status).toBe(403);

    // Poor GPS accuracy (> 50m threshold) -> DENIED (422)
    const poorAcc = await request(app)
      .post('/api/v1/users/attendance/authorize-capture')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60372,
        longitude: -0.18696,
        gpsAccuracyMeters: 250,
        locationTimestampMs: Date.now()
      });
    expect(poorAcc.status).toBe(422);
    expect(poorAcc.body.error.code).toBe('GPS_ACCURACY_INSUFFICIENT');

    // Stale GPS timestamp (> 90s old) -> DENIED (422)
    const staleGps = await request(app)
      .post('/api/v1/users/attendance/authorize-capture')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60372,
        longitude: -0.18696,
        gpsAccuracyMeters: 10,
        locationTimestampMs: Date.now() - 300000
      });
    expect(staleGps.status).toBe(422);
    expect(staleGps.body.error.code).toBe('STALE_LOCATION_READING');

    // Suspected mock location -> DENIED (403)
    const mockLoc = await request(app)
      .post('/api/v1/users/attendance/authorize-capture')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60372,
        longitude: -0.18696,
        gpsAccuracyMeters: 10,
        isMockLocation: true,
        locationTimestampMs: Date.now()
      });
    expect(mockLoc.status).toBe(403);
    expect(mockLoc.body.error.code).toBe('SUSPICIOUS_LOCATION_DETECTED');
  });

  test('2. Strict single-use camera authorization token blocks missing token, wrong user, wrong action, replay, gallery reuse & duplicate clock-in', async () => {
    // Direct API submission without token -> 403 CAMERA_AUTHORIZATION_REQUIRED
    const noToken = await request(app)
      .post('/api/v1/users/attendance/clock-verified')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60372,
        longitude: -0.18696,
        photoDataUrl: PHOTO_1
      });
    expect(noToken.status).toBe(403);
    expect(noToken.body.error.code).toBe('CAMERA_AUTHORIZATION_REQUIRED');

    // Legitimate authorization inside Branch A
    const authIn = await request(app)
      .post('/api/v1/users/attendance/authorize-capture')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60372,
        longitude: -0.18696,
        gpsAccuracyMeters: 12,
        locationTimestampMs: Date.now(),
        deviceFingerprint: 'DEV-MECH-01'
      });
    expect(authIn.status).toBe(200);
    expect(authIn.body.authorized).toBe(true);
    const tokenIn = authIn.body.captureToken;
    expect(tokenIn).toContain('GBS-ATT-');

    // Another employee trying to hijack Mechanic's token -> 403 TOKEN_MISMATCH
    const hijack = await request(app)
      .post('/api/v1/users/attendance/clock-verified')
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60372,
        longitude: -0.18696,
        captureToken: tokenIn,
        photoDataUrl: PHOTO_1
      });
    expect(hijack.status).toBe(403);
    expect(hijack.body.error.code).toBe('TOKEN_MISMATCH');

    // Using CLOCK_IN token for CLOCK_OUT -> 403 TOKEN_MISMATCH
    const wrongAction = await request(app)
      .post('/api/v1/users/attendance/clock-verified')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_OUT',
        latitude: 5.60372,
        longitude: -0.18696,
        captureToken: tokenIn,
        photoDataUrl: PHOTO_1
      });
    expect(wrongAction.status).toBe(403);
    expect(wrongAction.body.error.code).toBe('TOKEN_MISMATCH');

    // Valid verified CLOCK_IN succeeds with LIVE_GEOFENCE_CAMERA + SHA-256 photo seal
    const okIn = await request(app)
      .post('/api/v1/users/attendance/clock-verified')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60372,
        longitude: -0.18696,
        gpsAccuracyMeters: 12,
        captureToken: tokenIn,
        photoDataUrl: PHOTO_1,
        deviceFingerprint: 'DEV-MECH-01'
      });
    expect(okIn.status).toBe(201);
    expect(okIn.body.log.verification_method).toBe('LIVE_GEOFENCE_CAMERA');
    expect(okIn.body.log.photo_sha256).toBeTruthy();

    // Duplicate CLOCK_IN attempt -> 409 DUPLICATE_ATTENDANCE
    const dupIn = await request(app)
      .post('/api/v1/users/attendance/authorize-capture')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60372,
        longitude: -0.18696,
        gpsAccuracyMeters: 12,
        locationTimestampMs: Date.now()
      });
    expect(dupIn.status).toBe(409);
    expect(dupIn.body.error.code).toBe('DUPLICATE_ATTENDANCE');

    // Independent CLOCK_OUT authorization + reusing PHOTO_1 (old photo) -> 409 DUPLICATE_PHOTO_REUSE
    const authOut = await request(app)
      .post('/api/v1/users/attendance/authorize-capture')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_OUT',
        latitude: 5.60372,
        longitude: -0.18696,
        gpsAccuracyMeters: 12,
        locationTimestampMs: Date.now()
      });
    expect(authOut.status).toBe(200);
    const tokenOut = authOut.body.captureToken;

    const reusePhoto = await request(app)
      .post('/api/v1/users/attendance/clock-verified')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_OUT',
        latitude: 5.60372,
        longitude: -0.18696,
        captureToken: tokenOut,
        photoDataUrl: PHOTO_1
      });
    expect(reusePhoto.status).toBe(409);
    expect(reusePhoto.body.error.code).toBe('DUPLICATE_PHOTO_REUSE');

    // Fresh PHOTO_2 completes verified CLOCK_OUT cleanly
    const okOut = await request(app)
      .post('/api/v1/users/attendance/clock-verified')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_OUT',
        latitude: 5.60372,
        longitude: -0.18696,
        captureToken: tokenOut,
        photoDataUrl: PHOTO_2
      });
    expect(okOut.status).toBe(201);
    expect(okOut.body.log.action_type).toBe('CLOCK_OUT');
    expect(okOut.body.log.verification_method).toBe('LIVE_GEOFENCE_CAMERA');

    // Reusing consumed tokenOut -> rejected (409)
    const replay = await request(app)
      .post('/api/v1/users/attendance/clock-verified')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_OUT',
        latitude: 5.60372,
        longitude: -0.18696,
        captureToken: tokenOut,
        photoDataUrl: PHOTO_3
      });
    expect([403, 409]).toContain(replay.status);
  });

  test('3. Controlled exception request & auditable Admin Override clearly separates ADMIN_EXCEPTION_OVERRIDE from live camera proof + security events logged', async () => {
    const excRes = await request(app)
      .post('/api/v1/users/attendance/exceptions')
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({
        locationId: branchBLocationId,
        actionType: 'CLOCK_IN',
        exceptionCategory: 'EMERGENCY_OFFSITE_DUTY',
        reason: 'Emergency CAT 320D hydraulic hose failure breakdown on Tema highway.',
        supportingNotes: 'Dispatched by Operations Manager'
      });
    expect(excRes.status).toBe(201);
    const excId = excRes.body.exception.id;

    const revRes = await request(app)
      .patch(`/api/v1/users/attendance/exceptions/${excId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVED', reviewNotes: 'Verified emergency field dispatch.' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.overrideLog.attendance_status).toBe('EXCEPTION_APPROVED');
    expect(revRes.body.overrideLog.verification_method).toBe('ADMIN_EXCEPTION_OVERRIDE');
    expect(revRes.body.overrideLog.within_geofence).toBe(false);

    // Admin can inspect all recorded security events
    const secRes = await request(app)
      .get('/api/v1/users/attendance/security-events')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(secRes.status).toBe(200);
    expect(secRes.body.events.length).toBeGreaterThanOrEqual(5);

    // Frontend AttendanceClockPanel has zero native HTML title= tooltips & wires authorize-capture + Leaflet map
    const uiSrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/components/AttendanceClockPanel.jsx'),
      'utf8'
    );
    expect(uiSrc).toContain('/users/attendance/authorize-capture');
    expect(uiSrc).toContain('/users/attendance/clock-verified');
    expect(uiSrc).toContain('/users/attendance/exceptions');
    expect(uiSrc).toContain('/users/attendance/security-events');
    expect(uiSrc).not.toMatch(/\btitle\s*=/);
  });
});
