'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

describe('Phase 62 — CDE Phase 14: Developer-to-Tenant Voice, Video & Multi-Tenant Conferencing Centre', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;

  let ownerToken;
  let tenant1Id;
  let tenant2Id;
  let createdRoomUids = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const login = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(login.status).toBe(200);
    ownerToken = login.body.accessToken;

    const t1 = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-motor-vehicle-system',
        organizationName: 'Takoradi Fleet Centre P62',
        country: 'Ghana',
        registeredAddress: 'Harbour Road, Takoradi',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Ekow Mensah',
        adminEmail: `ekow.p62.${crypto.randomBytes(3).toString('hex')}@takoradi.gh`
      });
    expect(t1.status).toBe(201);
    tenant1Id = t1.body.tenant.id;

    const t2 = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-hospital-system',
        organizationName: 'Cape Coast Medical Hub P62',
        country: 'Ghana',
        registeredAddress: 'University Road, Cape Coast',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Dr. Nana Yaa',
        adminEmail: `nana.p62.${crypto.randomBytes(3).toString('hex')}@capecoast.gh`
      });
    expect(t2.status).toBe(201);
    tenant2Id = t2.body.tenant.id;
  });

  afterAll(async () => {
    if (createdRoomUids.length > 0) {
      await query('DELETE FROM cde_conference_rooms WHERE room_uid = ANY($1::text[])', [createdRoomUids]).catch(() => {});
    }
    const tids = [tenant1Id, tenant2Id].filter(Boolean);
    if (tids.length > 0) {
      await query('DELETE FROM cde_global_tenants WHERE id = ANY($1::uuid[])', [tids]).catch(() => {});
    }
    await closePool();
  });

  test('Reports truthful WebRTC/SFU/STUN/TURN infrastructure and enforces recording disabled by default unless authorized, disclosed, and legally permitted', async () => {
    const infra = await request(app)
      .get('/api/v1/central-control/conferencing/infrastructure')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(infra.status).toBe(200);
    expect(infra.body.infrastructure.recordingDisabledByDefault).toBe(true);
    expect(infra.body.infrastructure.simulatedCallsForbidden).toBe(true);

    // Attempting to enable recording without all 3 legal safeguards MUST fail (403)
    const badRec = await request(app)
      .post('/api/v1/central-control/conferencing/rooms')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'Unauthorized Recording Attempt',
        callMode: 'VIDEO_AND_VOICE',
        recordingEnabled: true,
        recordingAuthorized: true,
        recordingDisclosed: false,
        recordingLegallyPermitted: false
      });
    expect(badRec.status).toBe(403);
    expect(badRec.body.error.code).toBe('RECORDING_SAFEGUARDS_REQUIRED');

    // Voice-only room enforces disabled camera/screen sharing
    const voiceRoom = await request(app)
      .post('/api/v1/central-control/conferencing/rooms')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title: 'Executive Voice Briefing', callMode: 'VOICE_ONLY' });
    expect(voiceRoom.status).toBe(201);
    createdRoomUids.push(voiceRoom.body.room.room_uid);
    expect(voiceRoom.body.room.recording_enabled).toBe(false);

    const badCam = await request(app)
      .patch(`/api/v1/central-control/conferencing/rooms/${voiceRoom.body.room.room_uid}/participants/${voiceRoom.body.hostParticipant.id}/media`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ cameraEnabled: true });
    expect(badCam.status).toBe(400);
    expect(badCam.body.error.code).toBe('VIDEO_DISABLED_IN_VOICE_ROOM');
  });

  test('Runs full multi-tenant conference lifecycle: invite, block unauthorized join, issue short-lived room tokens, admit, media/quality controls, remove participant & terminate', async () => {
    // 1. Schedule multi-tenant conference inviting Tenant 1 & Tenant 2
    const roomRes = await request(app)
      .post('/api/v1/central-control/conferencing/rooms')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'Q4 Cross-Product Institutional Review',
        callMode: 'MULTI_TENANT_CONFERENCE',
        waitingRoomEnabled: true,
        tenantIds: [tenant1Id, tenant2Id]
      });
    expect(roomRes.status).toBe(201);
    const roomUid = roomRes.body.room.room_uid;
    createdRoomUids.push(roomUid);
    expect(roomRes.body.invitations).toHaveLength(2);
    expect(roomRes.body.room.recording_enabled).toBe(false);

    const inv1 = roomRes.body.invitations[0];
    const inv2 = roomRes.body.invitations[1];

    // 2. Unauthorized participant blocked (403)
    const unauthJoin = await request(app)
      .post(`/api/v1/central-control/conferencing/rooms/${roomUid}/join-token`)
      .send({ inviteCode: 'gbsm_fake_invalid_code' });
    expect(unauthJoin.status).toBe(403);
    expect(unauthJoin.body.error.code).toBe('UNAUTHORIZED_CONFERENCE_PARTICIPANT');

    // 3. Invited Tenant 1 exchanges valid inviteCode -> short-lived room token + WAITING_ROOM
    const join1 = await request(app)
      .post(`/api/v1/central-control/conferencing/rooms/${roomUid}/join-token`)
      .send({ inviteCode: inv1.inviteCodeOnce });
    expect(join1.status).toBe(200);
    expect(join1.body.roomToken).toBeTruthy();
    expect(join1.body.tokenExpiresInSeconds).toBe(600);
    expect(join1.body.participant.admissionStatus).toBe('WAITING_ROOM');
    expect(Array.isArray(join1.body.iceServers)).toBe(true);

    // 4. Developer Host admits Tenant 1, updates camera/mic/screen-share & logs connection quality
    const admit1 = await request(app)
      .post(`/api/v1/central-control/conferencing/rooms/${roomUid}/participants/${inv1.participant.id}/admit`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(admit1.status).toBe(200);
    expect(admit1.body.participant.admission_status).toBe('ADMITTED');

    const media1 = await request(app)
      .patch(`/api/v1/central-control/conferencing/rooms/${roomUid}/participants/${inv1.participant.id}/media`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ cameraEnabled: true, micEnabled: true, screenShareEnabled: true });
    expect(media1.status).toBe(200);
    expect(media1.body.participant.screen_share_enabled).toBe(true);

    const qual1 = await request(app)
      .post(`/api/v1/central-control/conferencing/rooms/${roomUid}/participants/${inv1.participant.id}/quality`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ rttMs: 42, packetLossPercent: 0.2, bitrateKbps: 1850 });
    expect(qual1.status).toBe(200);
    expect(qual1.body.participant.connection_quality_json.qualityTier).toBe('EXCELLENT');

    // 5. Remove Tenant 2 -> future join-token attempts MUST be rejected (403 PARTICIPANT_REMOVED)
    const rem2 = await request(app)
      .post(`/api/v1/central-control/conferencing/rooms/${roomUid}/participants/${inv2.participant.id}/remove`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'Session restricted to verified delegates' });
    expect(rem2.status).toBe(200);
    expect(rem2.body.participant.admission_status).toBe('REMOVED');

    const join2Blocked = await request(app)
      .post(`/api/v1/central-control/conferencing/rooms/${roomUid}/join-token`)
      .send({ inviteCode: inv2.inviteCodeOnce });
    expect(join2Blocked.status).toBe(403);
    expect(join2Blocked.body.error.code).toBe('PARTICIPANT_REMOVED');

    // 6. Terminate meeting -> ENDED, subsequent join rejected (410), full event history persisted
    const termRes = await request(app)
      .post(`/api/v1/central-control/conferencing/rooms/${roomUid}/terminate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'Quarterly review completed' });
    expect(termRes.status).toBe(200);
    expect(termRes.body.room.status).toBe('ENDED');

    const joinAfterEnd = await request(app)
      .post(`/api/v1/central-control/conferencing/rooms/${roomUid}/join-token`)
      .send({ inviteCode: inv1.inviteCodeOnce });
    expect(joinAfterEnd.status).toBe(410);
    expect(joinAfterEnd.body.error.code).toBe('CONFERENCE_ROOM_CLOSED');

    const detail = await request(app)
      .get(`/api/v1/central-control/conferencing/rooms/${roomUid}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(detail.status).toBe(200);
    expect(detail.body.events.length).toBeGreaterThanOrEqual(6);
  });
});
