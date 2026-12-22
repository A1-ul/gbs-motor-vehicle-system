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

describe('Phase 59 — CDE Phase 11: Central Digital License Issuance/Verification & Developer-Approved Tenant Branding', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;
  const SEC_EMAIL = `lic-sec-${crypto.randomBytes(3).toString('hex')}@gbs.internal`;
  const SEC_PASS = 'LicSecAdmin#2026!Pass';

  let ownerToken;
  let secToken;
  let secId;
  let tenantAId;
  let tenantACode;
  let tenantBId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const login = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(login.status).toBe(200);
    ownerToken = login.body.accessToken;

    const pwHash = await hashPassword(SEC_PASS);
    const secIns = await query(
      `INSERT INTO cde_developer_identities
        (email, full_name, role_code, password_hash, password_algo, mfa_enabled, account_status)
       VALUES ($1, 'Phase 59 Sec Admin', 'SECURITY_ADMIN', $2, 'argon2id', FALSE, 'ACTIVE')
       RETURNING id`,
      [SEC_EMAIL, pwHash]
    );
    secId = secIns.rows[0].id;
    const secLogin = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: SEC_EMAIL, password: SEC_PASS });
    expect(secLogin.status).toBe(200);
    secToken = secLogin.body.accessToken;

    // Tenant A (Hospital)
    const aRes = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-hospital-system',
        organizationName: 'Korle Bu Specialist Clinic P59',
        organizationCategory: 'HOSPITAL',
        country: 'Ghana',
        city: 'Accra',
        registeredAddress: '10 Korle Gonno Medical Rd',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Dr. Yaw Mensah',
        adminEmail: `dr.yaw.${crypto.randomBytes(3).toString('hex')}@clinic.gh`
      });
    expect(aRes.status).toBe(201);
    tenantAId = aRes.body.tenant.id;
    tenantACode = aRes.body.tenant.tenant_code;

    // Approve Tenant A
    const revA = await request(app)
      .post(`/api/v1/central-control/tenants/${tenantAId}/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ action: 'APPROVE', note: 'Verified hospital license' });
    expect(revA.status).toBe(200);

    // Tenant B (Other hospital to test anti-impersonation)
    const bRes = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-hospital-system',
        organizationName: 'Tema Regional Medical Centre P59',
        organizationCategory: 'HOSPITAL',
        country: 'Ghana',
        city: 'Tema',
        registeredAddress: 'Community 11 Hospital Way',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Dr. Efua Grant',
        adminEmail: `dr.efua.${crypto.randomBytes(3).toString('hex')}@tema.gh`
      });
    expect(bRes.status).toBe(201);
    tenantBId = bRes.body.tenant.id;
  });

  afterAll(async () => {
    const ids = [tenantAId, tenantBId].filter(Boolean);
    if (ids.length > 0) {
      await query('DELETE FROM cde_digital_licenses WHERE global_tenant_id = ANY($1::uuid[])', [ids]).catch(() => {});
      await query('DELETE FROM cde_tenant_branding_requests WHERE global_tenant_id = ANY($1::uuid[])', [ids]).catch(() => {});
      await query('DELETE FROM cde_tenant_branding_profiles WHERE global_tenant_id = ANY($1::uuid[])', [ids]).catch(() => {});
      await query('DELETE FROM cde_security_incidents WHERE global_tenant_id = ANY($1::uuid[])', [ids]).catch(() => {});
      await query('DELETE FROM cde_dual_approvals WHERE target_tenant_id = ANY($1::uuid[])', [ids]).catch(() => {});
      await query('DELETE FROM cde_global_tenants WHERE id = ANY($1::uuid[])', [ids]).catch(() => {});
    }
    if (secId) {
      await query('DELETE FROM cde_developer_identities WHERE id = $1', [secId]).catch(() => {});
    }
    await closePool();
  });

  test('Enforces mandatory GBS attribution and anti-impersonation on tenant branding submissions and activates approved branding', async () => {
    // 1. Attempting to remove GBS attribution MUST fail (400)
    const noAttr = await request(app)
      .post('/api/v1/central-control/licensing/branding/requests')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        tenantId: tenantAId,
        institutionName: 'Korle Bu Premier Diagnostics',
        gbsAttributionPreserved: false
      });
    expect(noAttr.status).toBe(400);
    expect(noAttr.body.error.code).toBe('GBS_ATTRIBUTION_MANDATORY');

    // 2. Impersonating GBS parent brand MUST fail (409)
    const gbsImp = await request(app)
      .post('/api/v1/central-control/licensing/branding/requests')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        tenantId: tenantAId,
        institutionName: 'GBS Company of Management Systems'
      });
    expect(gbsImp.status).toBe(409);
    expect(gbsImp.body.error.code).toBe('BRAND_IMPERSONATION_FORBIDDEN');

    // 3. Impersonating another registered tenant (Tenant B) MUST fail (409)
    const tenantImp = await request(app)
      .post('/api/v1/central-control/licensing/branding/requests')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        tenantId: tenantAId,
        institutionName: 'Tema Regional Medical Centre P59'
      });
    expect(tenantImp.status).toBe(409);
    expect(tenantImp.body.error.code).toBe('BRAND_IMPERSONATION_FORBIDDEN');

    // 4. Valid branding submission -> PENDING_APPROVAL -> Developer APPROVE -> active branding profile
    const submitRes = await request(app)
      .post('/api/v1/central-control/licensing/branding/requests')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        tenantId: tenantAId,
        institutionName: 'Korle Bu Premier Health Institute',
        logoUrl: 'https://cdn.example.gh/korlebu-crest.png',
        brandColors: { primary: '#7A0C1B', secondary: '#D4A537', accent: '#FFFFFF' },
        documentBranding: { headerTitle: 'Korle Bu Official Medical Record' },
        loginPageBranding: { headline: 'Welcome to Korle Bu Clinical Portal' },
        officialReportBranding: { footerSignatory: 'Medical Director' }
      });
    expect(submitRes.status).toBe(201);
    expect(submitRes.body.request.status).toBe('PENDING_APPROVAL');

    const approveRes = await request(app)
      .post(`/api/v1/central-control/licensing/branding/requests/${submitRes.body.request.id}/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ action: 'APPROVE', reviewNote: 'Logo and institution name verified' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.activeProfile.gbs_attribution_preserved).toBe(true);
    expect(approveRes.body.activeProfile.institution_name).toBe('Korle Bu Premier Health Institute');

    // Public active branding endpoint returns approved branding + GBS attribution
    const activeRes = await request(app)
      .get(`/api/v1/central-control/licensing/branding/active/${tenantACode}`);
    expect(activeRes.status).toBe(200);
    expect(activeRes.body.branding.institution_name).toBe('Korle Bu Premier Health Institute');
    expect(activeRes.body.branding.gbs_attribution_preserved).toBe(true);
  });

  test('Issues cryptographically signed digital license inheriting approved branding, detects forged/tampered certificates, and enforces Dual Approval for revocation', async () => {
    // 1. Issue signed ENTERPRISE license for approved Tenant A
    const issueRes = await request(app)
      .post('/api/v1/central-control/licensing/licenses')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        tenantId: tenantAId,
        licenseType: 'ENTERPRISE',
        permittedFeatures: ['CLINICAL_RECORDS', 'PHARMACY', 'LAB_DIAGNOSTICS', 'TELEMEDICINE'],
        subscriptionReference: 'SUB-2026-HOSP-001',
        validDays: 365
      });
    expect(issueRes.status).toBe(201);
    const cert = issueRes.body.certificate;
    expect(cert.licenseId).toMatch(/^LIC-/);
    expect(cert.officialOrganizationName).toBe('Korle Bu Premier Health Institute');
    expect(cert.approvedLogoUrl).toBe('https://cdn.example.gh/korlebu-crest.png');
    expect(cert.country).toBe('Ghana');
    expect(cert.digitalSignature).toMatch(/^[0-9a-f]{64}$/);

    // 2. Valid independent verification passes
    const verOk = await request(app)
      .post('/api/v1/central-control/licensing/verify')
      .send({
        licenseUid: cert.licenseId,
        digitalSignature: cert.digitalSignature,
        expectedSystemId: 'gbs-hospital-system',
        expectedTenantCode: tenantACode
      });
    expect(verOk.status).toBe(200);
    expect(verOk.body.verification.valid).toBe(true);
    expect(verOk.body.verification.code).toBe('LICENSE_VERIFIED_ACTIVE');

    // 3. Forged signature rejected (403)
    const verForged = await request(app)
      .post('/api/v1/central-control/licensing/verify')
      .send({
        licenseUid: cert.licenseId,
        digitalSignature: 'ab'.repeat(32)
      });
    expect(verForged.status).toBe(403);
    expect(verForged.body.error.code).toBe('LICENSE_SIGNATURE_INVALID');

    // 4. Tampered canonical payload (escalated features) with original signature rejected (403)
    const tamperedPayload = {
      ...issueRes.body.license.canonical_payload_json,
      permittedFeatures: ['UNLIMITED_SUPERUSER']
    };
    const verTampered = await request(app)
      .post('/api/v1/central-control/licensing/verify')
      .send({
        licenseUid: cert.licenseId,
        digitalSignature: cert.digitalSignature,
        canonicalPayload: tamperedPayload
      });
    expect(verTampered.status).toBe(403);
    expect(verTampered.body.error.code).toBe('LICENSE_SIGNATURE_INVALID');

    // 5. Revocation without Dual Approval MUST fail (403)
    const revReason = 'Regulatory non-compliance revocation';
    const noApproval = await request(app)
      .post(`/api/v1/central-control/licensing/licenses/${cert.licenseId}/revoke`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: revReason });
    expect(noApproval.status).toBe(403);
    expect(noApproval.body.error.code).toBe('DUAL_APPROVAL_REQUIRED');

    // 6. Dual Approval from distinct SECURITY_ADMIN allows revocation, and subsequent verify reports REVOKED
    const dualReq = await request(app)
      .post('/api/v1/central-control/governance/dual-approvals')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        operationCode: 'REVOKE_LICENSE',
        targetSystemId: 'gbs-hospital-system',
        targetTenantId: tenantAId,
        payload: { licenseUid: cert.licenseId, reason: revReason },
        reason: 'License revocation dual control'
      });
    expect(dualReq.status).toBe(201);
    const approvalId = dualReq.body.approval.id;

    const dualApp = await request(app)
      .post(`/api/v1/central-control/governance/dual-approvals/${approvalId}/decide`)
      .set('Authorization', `Bearer ${secToken}`)
      .send({ decision: 'APPROVE', decisionNote: 'Confirmed revocation order' });
    expect(dualApp.status).toBe(200);

    const revOk = await request(app)
      .post(`/api/v1/central-control/licensing/licenses/${cert.licenseId}/revoke`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: revReason, approvalReference: approvalId });
    expect(revOk.status).toBe(200);
    expect(revOk.body.license.license_status).toBe('REVOKED');

    const verAfterRevoke = await request(app)
      .post('/api/v1/central-control/licensing/verify')
      .send({ licenseUid: cert.licenseId, digitalSignature: cert.digitalSignature });
    expect(verAfterRevoke.status).toBe(200);
    expect(verAfterRevoke.body.verification.valid).toBe(false);
    expect(verAfterRevoke.body.verification.code).toBe('LICENSE_REVOKED');
  });
});
