'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { getPrimaryPool, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 93 (Working System Engine Phase 2) — Inbuilt Device/Mobile CCTV Module (Save/Ignore) & Intruder Camera Verification', () => {
  let app;
  let tenantATid;
  let tenantBTid;
  let adminAToken;
  let mechAToken;
  let ownerAToken;
  let adminBToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const demoA = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoA.status).toBe(201);
    tenantATid = demoA.body.demoSession.tenantId;

    const demoB = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoB.status).toBe(201);
    tenantBTid = demoB.body.demoSession.tenantId;
    adminAToken = demoA.body.roleAccounts.find((r) => r.roleCode === 'TENANT_ADMIN').accessToken;
    mechAToken = demoA.body.roleAccounts.find((r) => r.roleCode === 'MECHANIC').accessToken;
    ownerAToken = demoA.body.roleAccounts.find((r) => r.roleCode === 'VEHICLE_OWNER').accessToken;
    adminBToken = demoB.body.roleAccounts.find((r) => r.roleCode === 'TENANT_ADMIN').accessToken;
  });

  afterAll(async () => {
    if (tenantATid) {
      await request(app).delete(`/api/v1/demo/sessions/${tenantATid}`).catch(() => {});
    }
    if (tenantBTid) {
      await request(app).delete(`/api/v1/demo/sessions/${tenantBTid}`).catch(() => {});
    }
    const pool = getPrimaryPool();
    await pool.query(
      `DELETE FROM developer_login_lockouts WHERE device_fingerprint IN ('PHASE93-INTRUDER-FP', 'PHASE93-VALID-DEV-FP')`
    ).catch(() => {});
    await pool.query(
      `DELETE FROM developer_intrusion_attempts WHERE device_fingerprint = 'PHASE93-INTRUDER-FP'`
    ).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Workshop staff register mobile/desktop CCTV feeds, SAVE video/snapshot footage, IGNORE saving cleanly, and enforce RBAC + tenant isolation', async () => {
    const sampleThumb = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
    const sampleVideo = 'data:video/webm;codecs=vp8,opus;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH/////////FUmpZpkq17GDD0JATYCGQ2hyb21lV0GggQ==';

    // VEHICLE_OWNER is strictly blocked from workshop CCTV feeds
    const ownerBlocked = await request(app)
      .get('/api/v1/cctv/feeds')
      .set('Authorization', `Bearer ${ownerAToken}`);
    expect(ownerBlocked.status).toBe(403);

    // Mechanic links a mobile rear bay camera feed
    const feedRes = await request(app)
      .post('/api/v1/cctv/feeds')
      .set('Authorization', `Bearer ${mechAToken}`)
      .send({
        cameraLabel: 'Mobile Bay 3 Inspection Phone',
        deviceType: 'MOBILE_REAR',
        locationZone: 'Heavy Engine Bay 3',
        facingMode: 'environment',
        deviceId: 'mobile-bay3-pixel',
        streamStatus: 'ONLINE',
        latestSnapshotDataUrl: sampleThumb
      });
    expect(feedRes.status).toBe(200);
    expect(feedRes.body.feed.camera_label).toBe('Mobile Bay 3 Inspection Phone');
    const feedId = feedRes.body.feed.id;

    // Decision A: Operator selects "Save Footage" -> persists real media bytes
    const saveRes = await request(app)
      .post('/api/v1/cctv/footage')
      .set('Authorization', `Bearer ${mechAToken}`)
      .send({
        cameraFeedId: feedId,
        captureMode: 'VIDEO_CLIP',
        saveDecision: 'SAVED',
        durationSeconds: 12.5,
        mediaDataUrl: sampleVideo,
        thumbnailDataUrl: sampleThumb,
        bayLocation: 'Heavy Engine Bay 3',
        gpsLatitude: 5.603717,
        gpsLongitude: -0.186964,
        notes: 'Confirmed belt tensioner inspection'
      });
    expect(saveRes.status).toBe(201);
    expect(saveRes.body.code).toBe('CCTV_FOOTAGE_SAVED');
    expect(saveRes.body.clip.save_decision).toBe('SAVED');
    expect(saveRes.body.clip.file_size_bytes).toBeGreaterThan(20);
    expect(saveRes.body.clip.media_data_url).toContain('data:video/webm');
    const savedClipId = saveRes.body.clip.id;

    // Decision B: Operator selects "Ignore Saving" -> zero media bytes stored!
    const ignoreRes = await request(app)
      .post('/api/v1/cctv/footage')
      .set('Authorization', `Bearer ${mechAToken}`)
      .send({
        cameraFeedId: feedId,
        captureMode: 'VIDEO_CLIP',
        saveDecision: 'IGNORED_BY_OPERATOR',
        durationSeconds: 4.0,
        mediaDataUrl: sampleVideo,
        bayLocation: 'Heavy Engine Bay 3',
        notes: 'Temporary test discarded'
      });
    expect(ignoreRes.status).toBe(200);
    expect(ignoreRes.body.code).toBe('CCTV_FOOTAGE_IGNORED');
    expect(ignoreRes.body.clip.save_decision).toBe('IGNORED_BY_OPERATOR');
    expect(ignoreRes.body.clip.file_size_bytes).toBe(0);
    expect(ignoreRes.body.clip.media_data_url).toBeNull();

    // Admin in Tenant A sees saved footage & feeds
    const listRes = await request(app)
      .get('/api/v1/cctv/footage?decision=SAVED')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.clips.some((c) => c.id === savedClipId)).toBe(true);

    // Tenant B Admin is strictly isolated (sees neither Tenant A clips nor can delete them)
    const crossList = await request(app)
      .get('/api/v1/cctv/footage')
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(crossList.status).toBe(200);
    expect(crossList.body.clips.some((c) => c.id === savedClipId)).toBe(false);

    const crossDel = await request(app)
      .delete(`/api/v1/cctv/footage/${savedClipId}`)
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(crossDel.status).toBe(404);
  });

  test('2. Wrong Developer login captures intruder camera photo, live Google Maps location, triggers 30-min lockout, and UI includes CCTV Save/Ignore + Intruder capture', async () => {
    const intruderPhoto = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

    const fail1 = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: 'intruder-probe@example.com',
        password: 'WrongPassword!1',
        deviceFingerprint: 'PHASE93-INTRUDER-FP',
        gpsLatitude: 5.55602,
        gpsLongitude: -0.1969,
        capturedImageDataUrl: intruderPhoto
      });
    expect(fail1.status).toBe(401);

    const fail2 = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: 'intruder-probe@example.com',
        password: 'WrongPassword!2',
        deviceFingerprint: 'PHASE93-INTRUDER-FP',
        gpsLatitude: 5.55602,
        gpsLongitude: -0.1969,
        capturedImageDataUrl: intruderPhoto
      });
    expect(fail2.status).toBe(423);
    expect(fail2.body.error.code).toBe('DEVELOPER_LOGIN_LOCKED_30M');

    const devEmail = config.developer.email || 'gabosei48@gmail.com';
    const devPass = config.developer.initialPassword || process.env.DEVELOPER_INITIAL_PASSWORD;
    expect(devPass).toBeTruthy();

    const devLoginRes = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        deviceFingerprint: 'PHASE93-VALID-DEV-FP',
        trustFirstDevice: true
      });
    expect(devLoginRes.status).toBe(200);
    const devToken = devLoginRes.body.accessToken;

    const intrusions = await request(app)
      .get('/api/v1/dev-control/security/intrusion-attempts?limit=20')
      .set('Authorization', `Bearer ${devToken}`);
    expect(intrusions.status).toBe(200);

    const matched = intrusions.body.attempts.filter((a) => a.device_fingerprint === 'PHASE93-INTRUDER-FP');
    expect(matched.length).toBeGreaterThanOrEqual(2);
    expect(matched[0].has_captured_photo).toBe(true);
    expect(matched[0].captured_image_data_url).toContain('data:image/jpeg;base64,');
    expect(matched[0].google_maps_url).toContain('https://www.google.com/maps?q=5.556020,-0.196900');

    // Verify zero native HTML title= tooltips (ignoring React <EmptyState title="..." />)
    for (const rel of [
      'frontend/src/components/CctvSurveillancePanel.jsx',
      'frontend/src/pages/HiddenDeveloperPortal.jsx',
      'frontend/src/pages/developer/DeveloperUsersSection.jsx'
    ]) {
      const lines = fs.readFileSync(path.resolve(__dirname, '../../..', rel), 'utf8').split(/\r?\n/);
      const domViolations = lines.filter((line, idx) => {
        if (!/\btitle\s*=/.test(line)) return false;
        const win = lines.slice(Math.max(0, idx - 4), idx + 1).join(' ');
        return !/<EmptyState\b/.test(win);
      });
      expect(domViolations).toEqual([]);
    }

    const cctvUi = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/components/CctvSurveillancePanel.jsx'), 'utf8');
    expect(cctvUi).toContain('Save Footage');
    expect(cctvUi).toContain('Ignore Saving');

    const devPortalUi = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/pages/HiddenDeveloperPortal.jsx'), 'utf8');
    expect(devPortalUi).toContain('captureIntruderSnapshotSilent');
    expect(devPortalUi).toContain('capturedImageDataUrl');
  });
});
