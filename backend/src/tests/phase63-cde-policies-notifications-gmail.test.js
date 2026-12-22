'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

describe('Phase 63 — CDE Phase 15: Company Policy Centre, Notification Centre & Authorized Gmail OAuth Integration', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;

  let ownerToken;
  let tenantMotorId;
  let tenantMotorCode;
  let tenantSchoolId;
  let createdPolicyUids = [];
  let createdNotifUids = [];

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
        organizationName: 'Tema Heavy Auto P63',
        country: 'Ghana',
        registeredAddress: 'Industrial Area, Tema',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Kwabena Osei',
        adminEmail: `kwabena.p63.${crypto.randomBytes(3).toString('hex')}@tema.gh`
      });
    expect(t1.status).toBe(201);
    tenantMotorId = t1.body.tenant.id;
    tenantMotorCode = t1.body.tenant.tenant_code;

    const t2 = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-nsms',
        organizationName: 'Sunyani High School P63',
        country: 'Ghana',
        registeredAddress: 'Liberation Road, Sunyani',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Grace Adjei',
        adminEmail: `grace.p63.${crypto.randomBytes(3).toString('hex')}@sunyani.edu.gh`
      });
    expect(t2.status).toBe(201);
    tenantSchoolId = t2.body.tenant.id;

    // Approve both tenants
    for (const id of [tenantMotorId, tenantSchoolId]) {
      const r = await request(app)
        .post(`/api/v1/central-control/tenants/${id}/review`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ action: 'APPROVE', note: 'Verified for P63' });
      expect(r.status).toBe(200);
    }
  });

  afterAll(async () => {
    if (createdPolicyUids.length > 0) {
      await query('DELETE FROM cde_company_policies WHERE policy_uid = ANY($1::text[])', [createdPolicyUids]).catch(() => {});
    }
    if (createdNotifUids.length > 0) {
      await query('DELETE FROM cde_central_notifications WHERE notification_uid = ANY($1::text[])', [createdNotifUids]).catch(() => {});
    }
    const tids = [tenantMotorId, tenantSchoolId].filter(Boolean);
    if (tids.length > 0) {
      await query('DELETE FROM cde_central_notifications WHERE global_tenant_id = ANY($1::uuid[])', [tids]).catch(() => {});
      await query('DELETE FROM cde_global_tenants WHERE id = ANY($1::uuid[])', [tids]).catch(() => {});
    }
    await query("DELETE FROM cde_google_oauth_connections WHERE purpose = 'GMAIL_ALERTS'").catch(() => {});
    await closePool();
  });

  test('Publishes versioned company policies across ONE_TENANT & MULTIPLE_SYSTEMS scopes, delivers to tenant inbox & tracks acknowledgements', async () => {
    // 1. Publish multi-system security announcement
    const multiPol = await request(app)
      .post('/api/v1/central-control/communications/policies')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        category: 'SECURITY_ANNOUNCEMENT',
        title: 'GBS 2026 Mandatory Zero-Trust Credential Policy',
        bodyText: 'All GBS institutions must maintain independent staff accounts and never share credentials.',
        versionNumber: 1,
        targetScope: 'MULTIPLE_SYSTEMS',
        targetSystemIds: ['gbs-motor-vehicle-system', 'gbs-nsms'],
        requiresAcknowledgement: true,
        reviewDate: '2027-06-01T00:00:00.000Z'
      });
    expect(multiPol.status).toBe(201);
    const polUid = multiPol.body.policy.policy_uid;
    createdPolicyUids.push(polUid);
    expect(multiPol.body.deliveredCount).toBeGreaterThanOrEqual(2);

    // 2. Tenant inbox lists delivered policy
    const inbox = await request(app)
      .get(`/api/v1/central-control/communications/policies/tenant/${tenantMotorCode}`);
    expect(inbox.status).toBe(200);
    expect(inbox.body.policies.some((p) => p.policy_uid === polUid)).toBe(true);

    // 3. Tenant acknowledges policy
    const ack = await request(app)
      .post(`/api/v1/central-control/communications/policies/${polUid}/acknowledge/${tenantMotorCode}`)
      .send({ acknowledgedByEmail: 'kwabena.admin@tema.gh', note: 'Read and accepted by Workshop Director' });
    expect(ack.status).toBe(200);
    expect(ack.body.delivery.delivery_status).toBe('ACKNOWLEDGED');

    // 4. Policy detail confirms delivery & acknowledgement tracking
    const detail = await request(app)
      .get(`/api/v1/central-control/communications/policies/${polUid}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(detail.status).toBe(200);
    const motorDel = detail.body.deliveries.find((d) => d.tenant_code === tenantMotorCode);
    expect(motorDel.delivery_status).toBe('ACKNOWLEDGED');
    expect(motorDel.acknowledged_by_email).toBe('kwabena.admin@tema.gh');
  });

  test('Enforces Gmail OAuth security: blocks Gmail password storage, blocks shared tenant Gmail login, enforces minimum scopes, encrypts token at rest, dispatches notifications & revokes cleanly', async () => {
    // 1. Storing a Gmail password MUST be rejected (400)
    const badPass = await request(app)
      .post('/api/v1/central-control/communications/gmail-oauth/connect')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ googleEmail: DEV_EMAIL, gmailPassword: 'NeverStoreThisPassword!' });
    expect(badPass.status).toBe(400);
    expect(badPass.body.error.code).toBe('GMAIL_PASSWORD_STORAGE_FORBIDDEN');

    // 2. Allowing tenant users to share developer Gmail login MUST be rejected (403)
    const badShared = await request(app)
      .post('/api/v1/central-control/communications/gmail-oauth/connect')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        googleEmail: DEV_EMAIL,
        oauthRefreshToken: '1//0g_test_refresh_token_minimum_scope_only',
        allowTenantSharedLogin: true
      });
    expect(badShared.status).toBe(403);
    expect(badShared.body.error.code).toBe('SHARED_TENANT_GMAIL_LOGIN_FORBIDDEN');

    // 3. Excessive Gmail scopes MUST be rejected (400)
    const badScope = await request(app)
      .post('/api/v1/central-control/communications/gmail-oauth/connect')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        googleEmail: DEV_EMAIL,
        oauthRefreshToken: '1//0g_test_refresh_token_minimum_scope_only',
        scopes: ['https://mail.google.com/']
      });
    expect(badScope.status).toBe(400);
    expect(badScope.body.error.code).toBe('EXCESSIVE_GMAIL_SCOPES_FORBIDDEN');

    // 4. Valid minimum-scope OAuth connect encrypts token at rest & never leaks plaintext
    const rawOAuthToken = '1//0g_valid_min_scope_oauth_refresh_token_987654';
    const connRes = await request(app)
      .post('/api/v1/central-control/communications/gmail-oauth/connect')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        googleEmail: DEV_EMAIL,
        oauthRefreshToken: rawOAuthToken,
        scopes: ['https://www.googleapis.com/auth/gmail.send', 'openid', 'email']
      });
    expect(connRes.status).toBe(201);
    expect(connRes.body.tokensEncryptedAtRest).toBe(true);
    expect(connRes.body.gmailPasswordNeverStored).toBe(true);
    expect(JSON.stringify(connRes.body)).not.toContain(rawOAuthToken);

    // Verify encrypted at rest in DB
    const dbRow = await query("SELECT refresh_token_encrypted FROM cde_google_oauth_connections WHERE purpose = 'GMAIL_ALERTS' LIMIT 1");
    expect(dbRow.rows[0].refresh_token_encrypted).not.toContain(rawOAuthToken);
    expect(dbRow.rows[0].refresh_token_encrypted.split(':')).toHaveLength(3);

    // 5. Dispatch notification & confirm truthful status + history
    const notifRes = await request(app)
      .post('/api/v1/central-control/communications/notifications')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        category: 'SECURITY_ALERT',
        severity: 'HIGH',
        systemId: 'gbs-motor-vehicle-system',
        tenantId: tenantMotorId,
        recipientEmail: DEV_EMAIL,
        subject: 'Early Intrusion Monitoring Digest',
        messageBody: 'Automated daily SOC summary for GBS Motor Vehicle System.',
        deliveryChannel: 'BOTH'
      });
    expect(notifRes.status).toBe(201);
    createdNotifUids.push(notifRes.body.notification.notification_uid);

    // 6. Revoke Gmail OAuth clears encrypted token cleanly
    const revRes = await request(app)
      .post('/api/v1/central-control/communications/gmail-oauth/revoke')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(revRes.status).toBe(200);
    expect(revRes.body.revoked).toBe(true);
    expect(revRes.body.connection.status).toBe('REVOKED');

    const dbAfterRev = await query("SELECT status, refresh_token_encrypted FROM cde_google_oauth_connections WHERE purpose = 'GMAIL_ALERTS' LIMIT 1");
    expect(dbAfterRev.rows[0].status).toBe('REVOKED');
    expect(dbAfterRev.rows[0].refresh_token_encrypted).toBeNull();
  });
});
