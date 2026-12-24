'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 83 — Geofenced Camera Attendance, Spoken Call Signaling & Live Translator', () => {
  let app;
  let demoTenantId;
  let adminToken;
  let mechanicToken;
  let mechanicUserId;

  const SAMPLE_PHOTO_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    adminToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'TENANT_ADMIN').accessToken;
    const mech = demoRes.body.roleAccounts.find((r) => r.roleCode === 'MECHANIC');
    mechanicToken = mech.accessToken;
    mechanicUserId = mech.userId;
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Admin configures reporting/closing times & geofence map location; staff camera is blocked outside radius & permitted inside', async () => {
    // Non-admin cannot modify attendance policy
    const forbiddenRes = await request(app)
      .put('/api/v1/users/attendance/policy')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        reportingTime: '08:00',
        closingTime: '17:00',
        siteName: 'Unauthorized Edit',
        siteLatitude: 5.603717,
        siteLongitude: -0.186964
      });
    expect(forbiddenRes.status).toBe(403);

    // Tenant Admin sets exact site coordinates & hours
    const policyRes = await request(app)
      .put('/api/v1/users/attendance/policy')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        reportingTime: '08:00',
        closingTime: '17:00',
        graceMinutes: 15,
        siteName: 'GBS Accra Central Workshop',
        siteLatitude: 5.603717,
        siteLongitude: -0.186964,
        allowedRadiusMeters: 150,
        requireCameraPhoto: true
      });
    expect(policyRes.status).toBe(200);
    expect(policyRes.body.policy.reporting_time).toBe('08:00');
    expect(policyRes.body.policy.closing_time).toBe('17:00');

    // Staff outside geofence -> cameraAllowed MUST be FALSE and clock-in blocked with 403 GEOFENCE_CAMERA_BLOCKED
    const farCheck = await request(app)
      .get('/api/v1/users/attendance/geofence-check')
      .query({ latitude: 5.625, longitude: -0.21 })
      .set('Authorization', `Bearer ${mechanicToken}`);
    expect(farCheck.status).toBe(200);
    expect(farCheck.body.withinGeofence).toBe(false);
    expect(farCheck.body.cameraAllowed).toBe(false);
    expect(farCheck.body.distanceMeters).toBeGreaterThan(150);

    const farClock = await request(app)
      .post('/api/v1/users/attendance/clock')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.625,
        longitude: -0.21,
        photoDataUrl: SAMPLE_PHOTO_DATA_URL
      });
    expect(farClock.status).toBe(403);
    expect(farClock.body.error.code).toBe('GEOFENCE_CAMERA_BLOCKED');

    // Staff inside geofence -> cameraAllowed TRUE, photo required, CLOCK_IN succeeds
    const nearCheck = await request(app)
      .get('/api/v1/users/attendance/geofence-check')
      .query({ latitude: 5.60375, longitude: -0.18695 })
      .set('Authorization', `Bearer ${mechanicToken}`);
    expect(nearCheck.status).toBe(200);
    expect(nearCheck.body.withinGeofence).toBe(true);
    expect(nearCheck.body.cameraAllowed).toBe(true);

    const missingPhoto = await request(app)
      .post('/api/v1/users/attendance/clock')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60375,
        longitude: -0.18695
      });
    expect(missingPhoto.status).toBe(400);

    const clockInRes = await request(app)
      .post('/api/v1/users/attendance/clock')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        actionType: 'CLOCK_IN',
        latitude: 5.60375,
        longitude: -0.18695,
        photoDataUrl: SAMPLE_PHOTO_DATA_URL
      });
    expect(clockInRes.status).toBe(201);
    expect(clockInRes.body.log.within_geofence).toBe(true);
    expect(clockInRes.body.log.has_photo_proof).toBe(true);
  });

  test('2. Real-time spoken incoming call announcement, outgoing ring state & live participant roster', async () => {
    const initRes = await request(app)
      .post('/api/v1/consultations/calls/initiate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        calleeUserId: mechanicUserId,
        callMode: 'VIDEO'
      });
    expect(initRes.status).toBe(201);
    expect(initRes.body.outgoingRingActive).toBe(true);
    expect(initRes.body.spokenAnnouncement).toContain('You have an incoming video call from');

    const callUid = initRes.body.callSession.call_uid;

    const ansRes = await request(app)
      .post(`/api/v1/consultations/calls/${callUid}/answer`)
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({});
    expect(ansRes.status).toBe(200);
    expect(ansRes.body.callSession.call_status).toBe('ANSWERED');
    expect(ansRes.body.participants.length).toBe(2);

    const endRes = await request(app)
      .post(`/api/v1/consultations/calls/${callUid}/end`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ENDED' });
    expect(endRes.status).toBe(200);
    expect(endRes.body.callSession.call_status).toBe('ENDED');
  });

  test('3. Multi-language switcher, word/sentence meaning translator & camera sign translation', async () => {
    const langsRes = await request(app).get('/api/v1/translator/languages');
    expect(langsRes.status).toBe(200);
    expect(langsRes.body.languages.map((l) => l.code)).toEqual(
      expect.arrayContaining(['en', 'tw', 'fr', 'es', 'ar', 'zh'])
    );

    const prefRes = await request(app)
      .put('/api/v1/translator/preference')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({ languageCode: 'tw' });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.preferredLanguage).toBe('tw');

    const textTrans = await request(app)
      .post('/api/v1/translator/translate')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        text: 'STOP engine coolant warning',
        targetLanguage: 'tw'
      });
    expect(textTrans.status).toBe(200);
    expect(textTrans.body.translation.targetLanguage).toBe('tw');
    expect(textTrans.body.translation.wordBreakdown.length).toBe(4);
    expect(textTrans.body.translation.wordBreakdown[0].glossaryMatched).toBe(true);

    const camTrans = await request(app)
      .post('/api/v1/translator/translate')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({
        text: 'DANGER high hydraulic pressure',
        targetLanguage: 'fr',
        imageDataUrl: SAMPLE_PHOTO_DATA_URL
      });
    expect(camTrans.status).toBe(200);
    expect(camTrans.body.translation.cameraFrameAnalyzed).toBe(true);
    expect(camTrans.body.translation.targetLanguage).toBe('fr');

    // UI verification: zero title= tooltips in new components & proper geofence camera gating
    for (const file of ['AttendanceClockPanel.jsx', 'GlobalCallBanner.jsx', 'TranslatorModal.jsx']) {
      const src = fs.readFileSync(
        path.join(__dirname, '../../../frontend/src/components', file),
        'utf8'
      );
      expect(src).not.toMatch(/\btitle\s*=/);
    }
    const callSrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/components/GlobalCallBanner.jsx'),
      'utf8'
    );
    expect(callSrc).toContain('You have an incoming');
  });
});
