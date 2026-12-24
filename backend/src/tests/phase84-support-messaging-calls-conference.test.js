'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');
const { signAccessToken } = require('../security/token.service');
const { hashPassword } = require('../security/password.service');

jest.setTimeout(60000);

describe('Phase 84 — Tenant-Admin <-> Developer Messaging/WhatsApp/Calls & Multi-Party Conference Rooms', () => {
  let app;
  let tenantId;
  let adminUserId;
  let mechUserId;
  let adminToken;
  let mechToken;
  let devToken;
  let demoTenantId;
  let demoEngToken;
  let demoMechToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const pwHash = await hashPassword('Phase84Test#2026');

    const tRes = await query(
      `INSERT INTO tenants
        (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE_TRIAL',FALSE)
       RETURNING id`,
      [`GBS-P84-${suffix}`, `P84${suffix}`, `INS-P84-${suffix}`, `SUB-P84-${suffix}`, `Phase84 Motors ${suffix}`]
    );
    tenantId = tRes.rows[0].id;

    const aRes = await query(
      `INSERT INTO users
        (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1,'TENANT_ADMIN','Admin P84',$2,$3,TRUE,'APPROVED','ACTIVE')
       RETURNING id`,
      [tenantId, `admin-p84-${suffix.toLowerCase()}@example.com`, pwHash]
    );
    adminUserId = aRes.rows[0].id;

    const mRes = await query(
      `INSERT INTO users
        (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1,'MECHANIC','Mechanic P84',$2,$3,TRUE,'APPROVED','ACTIVE')
       RETURNING id`,
      [tenantId, `mech-p84-${suffix.toLowerCase()}@example.com`, pwHash]
    );
    mechUserId = mRes.rows[0].id;

    adminToken = signAccessToken({ userId: adminUserId, tenantId, roleCode: 'TENANT_ADMIN', competenceTier: 4 });
    mechToken = signAccessToken({ userId: mechUserId, tenantId, roleCode: 'MECHANIC', competenceTier: 2 });

    const devEmail = config.developer.email || 'gabosei48@gmail.com';
    const devPassword = config.developer.initialPassword || process.env.DEVELOPER_INITIAL_PASSWORD;
    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPassword,
        deviceFingerprint: 'PHASE84-DEV-SUPPORT-FP'
      });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    if (tenantId) {
      await query(`DELETE FROM tenants WHERE id = $1`, [tenantId]).catch(() => {});
    }
    await query(`DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'PHASE84-DEV-SUPPORT-FP'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Tenant-Admin messages, WhatsApp channel & bidirectional Developer calls operate cleanly without secret leaks', async () => {
    // Non-admin role cannot access admin developer-support channel
    const mechBlocked = await request(app)
      .get('/api/v1/tenants/me/developer-support')
      .set('Authorization', `Bearer ${mechToken}`);
    expect(mechBlocked.status).toBe(403);

    // Tenant Admin fetches channel info without leaking developer Gmail or /gbs-dev-portal
    const infoRes = await request(app)
      .get('/api/v1/tenants/me/developer-support')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(infoRes.status).toBe(200);
    expect(infoRes.body.supportAuthorityName).toContain('GBS Platform Support');
    const serialized = JSON.stringify(infoRes.body);
    expect(serialized).not.toContain('gabosei48@gmail.com');
    expect(serialized).not.toContain('/gbs-dev-portal');

    // Tenant Admin sends message to Developer
    const msgRes = await request(app)
      .post('/api/v1/tenants/me/developer-support/messages')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ messageText: 'Please verify our new workshop OBD bridge credentials.', channel: 'IN_SYSTEM' });
    expect(msgRes.status).toBe(201);
    expect(msgRes.body.message.sender_type).toBe('TENANT_ADMIN');

    // Tenant Admin starts Video call to Developer
    const callRes = await request(app)
      .post('/api/v1/tenants/me/developer-support/calls')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ callMode: 'VIDEO' });
    expect(callRes.status).toBe(201);
    expect(callRes.body.outgoingRingActive).toBe(true);
    expect(callRes.body.spokenAnnouncement).toContain('You have an incoming video call from Admin P84');

    const adminCallUid = callRes.body.callSession.call_uid;

    // Developer receives overview, answers Admin's call, and replies via Developer Console
    const devOverview = await request(app)
      .get('/api/v1/dev-control/support/overview')
      .set('Authorization', `Bearer ${devToken}`);
    expect(devOverview.status).toBe(200);
    expect(devOverview.body.messages.some((m) => m.tenant_id === tenantId)).toBe(true);

    const devAns = await request(app)
      .post(`/api/v1/dev-control/support/calls/${adminCallUid}/answer`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(devAns.status).toBe(200);
    expect(devAns.body.callSession.call_status).toBe('ANSWERED');
    expect(devAns.body.participants.length).toBe(2);

    const devReply = await request(app)
      .post(`/api/v1/dev-control/support/${tenantId}/messages`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ messageText: 'Platform Support reviewed and confirmed your configuration.' });
    expect(devReply.status).toBe(201);
    expect(devReply.body.message.sender_type).toBe('DEVELOPER');

    // Developer initiates Voice Call directly to Tenant Admin -> Admin answers
    const devCall = await request(app)
      .post(`/api/v1/dev-control/support/${tenantId}/calls`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ callMode: 'VOICE' });
    expect(devCall.status).toBe(201);
    expect(devCall.body.spokenAnnouncement).toContain('You have an incoming voice call from GBS Platform Support');

    const devCallUid = devCall.body.callSession.call_uid;
    const adminAns = await request(app)
      .post(`/api/v1/tenants/me/developer-support/calls/${devCallUid}/answer`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(adminAns.status).toBe(200);
    expect(adminAns.body.callSession.call_status).toBe('ANSWERED');

    const adminEnd = await request(app)
      .post(`/api/v1/tenants/me/developer-support/calls/${devCallUid}/end`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ENDED' });
    expect(adminEnd.status).toBe(200);
    expect(adminEnd.body.callSession.call_status).toBe('ENDED');
  });

  test('2. Multi-party video/voice conference calls track all joined users in real time (and Demo works identically)', async () => {
    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    demoEngToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'ENGINEER').accessToken;
    demoMechToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'MECHANIC').accessToken;

    const createConf = await request(app)
      .post('/api/v1/consultations/conferences')
      .set('Authorization', `Bearer ${demoEngToken}`)
      .send({ title: 'CAT 336 Hydraulic Pressure Triage', callMode: 'VIDEO' });
    expect(createConf.status).toBe(201);
    expect(createConf.body.spokenAnnouncement).toContain('You have an incoming video conference call from');
    const roomCode = createConf.body.conference.room_code;

    const joinRes = await request(app)
      .post(`/api/v1/consultations/conferences/${roomCode}/join`)
      .set('Authorization', `Bearer ${demoMechToken}`)
      .send({});
    expect(joinRes.status).toBe(200);
    expect(joinRes.body.participants.length).toBe(2);

    const detailRes = await request(app)
      .get(`/api/v1/consultations/conferences/${roomCode}`)
      .set('Authorization', `Bearer ${demoEngToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.conference.status).toBe('ACTIVE');
    expect(detailRes.body.conference.participants_json.length).toBe(2);

    const endConf = await request(app)
      .post(`/api/v1/consultations/conferences/${roomCode}/end`)
      .set('Authorization', `Bearer ${demoEngToken}`)
      .send({});
    expect(endConf.status).toBe(200);
    expect(endConf.body.conference.status).toBe('ENDED');

    // UI verification: zero title= tooltips in new components & zero secret/hidden URL leaks in DeveloperSupportChannelPanel
    const channelSrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/components/DeveloperSupportChannelPanel.jsx'),
      'utf8'
    );
    expect(channelSrc).not.toMatch(/\btitle\s*=/);
    expect(channelSrc).not.toContain('/gbs-dev-portal');
    expect(channelSrc).not.toContain('gabosei48@gmail.com');

    const devPanelSrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/pages/developer/DeveloperSupportPanel.jsx'),
      'utf8'
    );
    expect(devPanelSrc).not.toMatch(/\btitle\s*=/);
  });
});
