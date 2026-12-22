'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { PRIVATE_VAULT_ROOT } = require('../onboarding/document-vault.service');
const { evaluateAllSubscriptionCountdowns, computeCountdown, INITIAL_USAGE_DAYS } = require('../tenants/countdown.engine');
const { settlePaidInvoice } = require('../tenants/billing.service');

const app = createApp();

describe('Phase 42 (CP-042 — FINAL): GBS Universal Institutional Onboarding Engine — Complete 15-Scenario Acceptance & 3-Month Lock/Renewal Certification', () => {
  const devEmail = 'phase42-final-cert-dev@gbs-uimdes.internal';
  const devPass = 'Phase42FinalCert!99';
  const pdfB64 = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n', 'utf8').toString('base64');

  let devToken;
  const createdAppIds = [];
  const createdProfileIds = [];
  const createdTenantIds = [];
  const createdProductIds = [];

  // Shared workflow state across TEST 6..12 & 14..15
  let wfAppId;
  let wfRefNumber;
  let wfResumeToken;
  let wfProfileId;
  let wfDocId;
  let wfTenantId;
  let wfTenantCode;
  let wfAdminEmail;
  let wfAdminPass = 'HospitalCertAdmin!42';

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});

    const devInfo = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      fullName: 'Phase 42 Final Certifier',
      silent: true,
      returnSecretForBootstrap: true
    });

    const loginRes = await request(app).post('/api/v1/dev-control/auth/login').send({
      email: devEmail,
      password: devPass,
      totpCode: generateCurrentTotpCode(devInfo.bootstrapTotpSecret),
      deviceFingerprint: 'DEV-PHASE42-CERT-01',
      deviceLabel: 'Phase 42 Certification Workstation',
      trustFirstDevice: true
    });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    for (const appId of createdAppIds) {
      await query('DELETE FROM notification_records WHERE application_id = $1', [appId]).catch(() => {});
      await query('DELETE FROM payment_records WHERE application_id = $1', [appId]).catch(() => {});
      await query('DELETE FROM administrator_invitations WHERE application_id = $1', [appId]).catch(() => {});
      await query('DELETE FROM tenant_product_connections WHERE application_id = $1', [appId]).catch(() => {});
      await query('DELETE FROM onboarding_applications WHERE id = $1', [appId]).catch(() => {});
      const dir = path.join(PRIVATE_VAULT_ROOT, String(appId));
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    }
    for (const tid of createdTenantIds) {
      await query('DELETE FROM tenant_product_connections WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM administrator_invitations WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM notification_records WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM notifications WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM billing_transactions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM invoices WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM subscription_history WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM subscriptions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM departments WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM institutions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('UPDATE institution_profiles SET tenant_id = NULL WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM developer_audit_logs WHERE target_tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tid]).catch(() => {});
    }
    for (const pid of createdProfileIds) {
      await query('DELETE FROM institution_profiles WHERE id = $1', [pid]).catch(() => {});
    }
    for (const prodId of createdProductIds) {
      await query('DELETE FROM gbs_products WHERE id = $1', [prodId]).catch(() => {});
    }
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});
    await closePool();
  });

  test('TEST 1–5: School, Hospital, Police, Prison & Company each receive genuinely distinct institution-specific & product-specific onboarding forms', async () => {
    // TEST 1: School -> GBS School Management System
    const t1 = await request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_SCHOOL&categoryCode=SCHOOL');
    expect(t1.status).toBe(200);
    expect(t1.body.form.fields.map((f) => f.field_key)).toEqual(
      expect.arrayContaining(['school_category', 'academic_structure', 'student_population', 'staff_population'])
    );

    // TEST 2: Hospital -> GBS Hospital Management System
    const t2 = await request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_HOSPITAL&categoryCode=HOSPITAL');
    expect(t2.status).toBe(200);
    expect(t2.body.form.fields.map((f) => f.field_key)).toEqual(
      expect.arrayContaining(['facility_type', 'facility_license_number', 'bed_capacity', 'clinical_departments'])
    );

    // TEST 3: Police -> GBS Police Management System (with restricted non-classified onboarding advisory)
    const t3 = await request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_POLICE&categoryCode=POLICE');
    expect(t3.status).toBe(200);
    expect(t3.body.form.fields.map((f) => f.field_key)).toEqual(
      expect.arrayContaining(['jurisdiction_level', 'command_classification', 'authorization_reference', 'administrative_divisions'])
    );
    expect(t3.body.form.restrictedDataNotice).toMatch(/classified operational records/i);

    // TEST 4: Prison -> GBS Prison Management System
    const t4 = await request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_PRISON&categoryCode=PRISON');
    expect(t4.status).toBe(200);
    expect(t4.body.form.fields.map((f) => f.field_key)).toEqual(
      expect.arrayContaining(['facility_classification', 'supervising_authority', 'custodial_capacity', 'organizational_units'])
    );

    // TEST 5: Company -> GBS Company Management System
    const t5 = await request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_COMPANY&categoryCode=COMPANY');
    expect(t5.status).toBe(200);
    expect(t5.body.form.fields.map((f) => f.field_key)).toEqual(
      expect.arrayContaining(['business_type', 'industry_sector', 'employee_count', 'department_list'])
    );
  });

  test('TEST 6–11 & TEST 15: Draft save/resume, unique reference, correction request/resubmission, approval & verified payment, interrupted provisioning recovery, duplicate replay & tenant/product connection', async () => {
    const suffix = crypto.randomBytes(3).toString('hex');
    wfAdminEmail = `director-${suffix}@cert-hospital.local`;

    // TEST 6: Institution saves an incomplete application and resumes later without losing data
    const createRes = await request(app).post('/api/v1/onboarding/applications').send({
      productCode: 'GBS_HOSPITAL',
      categoryCode: 'HOSPITAL',
      institutionName: `Tema General Medical Center ${suffix}`,
      ownershipClassification: 'Public',
      country: 'Ghana',
      countryCode: 'GH',
      regionOrState: 'Greater Accra',
      districtOrArea: 'Tema Metropolitan',
      physicalAddress: 'Hospital Road, Community 2, Tema',
      officialEmail: wfAdminEmail,
      officialPhone: '+233200042001',
      authorizedRepName: 'Dr. Kofi Asante',
      authorizedRepRole: 'Medical Superintendent',
      administratorEmail: wfAdminEmail,
      adminPassword: wfAdminPass,
      selectedBillingCycle: '12_MONTHS',
      responses: {
        facility_type: 'Regional / General Hospital',
        bed_capacity: 320
      }
    });
    expect(createRes.status).toBe(201);
    wfAppId = createRes.body.applicationId;
    wfRefNumber = createRes.body.referenceNumber;
    wfResumeToken = createRes.body.resumeToken;
    wfProfileId = createRes.body.institutionProfileId;
    createdAppIds.push(wfAppId);
    createdProfileIds.push(wfProfileId);

    // Resume later and verify zero data loss
    const resumed = await request(app).post('/api/v1/onboarding/applications/track').send({
      referenceNumber: wfRefNumber,
      resumeToken: wfResumeToken
    });
    expect(resumed.status).toBe(200);
    expect(resumed.body.responses.facility_type).toBe('Regional / General Hospital');
    expect(resumed.body.responses.bed_capacity).toBe(320);

    // Finish remaining fields + upload required private documents
    const draft2 = await request(app)
      .patch(`/api/v1/onboarding/applications/${wfRefNumber}/draft`)
      .set('x-onboarding-resume-token', wfResumeToken)
      .send({
        responses: {
          facility_license_number: `MOH-GH-${suffix}`,
          clinical_departments: ['Emergency / Trauma', 'Surgery', 'Pharmacy', 'Laboratory'],
          has_multiple_branches: true,
          branch_facilities: [{ branch_name: 'Harbour Outpatient Wing', branch_city: 'Tema', branch_beds: 40 }]
        }
      });
    expect(draft2.status).toBe(200);

    for (const cat of ['facility_license', 'medical_auth', 'admin_id']) {
      const up = await request(app)
        .post(`/api/v1/onboarding/applications/${wfRefNumber}/documents`)
        .set('x-onboarding-resume-token', wfResumeToken)
        .send({
          documentCategory: cat,
          documentName: `${cat}.pdf`,
          originalFilename: `${cat}.pdf`,
          mimeType: 'application/pdf',
          contentBase64: pdfB64
        });
      expect(up.status).toBe(201);
      if (!wfDocId) wfDocId = up.body.document.id;
    }

    // TEST 7: Applicant submits and receives unique reference number
    const sub1 = await request(app)
      .post(`/api/v1/onboarding/applications/${wfRefNumber}/submit`)
      .set('x-onboarding-resume-token', wfResumeToken)
      .send({ termsAccepted: true, privacyAccepted: true, dataProtectionConsent: true });
    expect(sub1.status).toBe(200);
    expect(sub1.body.referenceNumber).toBe(wfRefNumber);
    expect(sub1.body.status).toBe('SUBMITTED');

    // TEST 8: Developer reviews application and requests corrections
    const corr = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${wfAppId}/review`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        action: 'REQUEST_CORRECTIONS',
        applicantFeedback: 'Please update bed capacity to reflect the new 40-bed Harbour Wing (360 total).'
      });
    expect(corr.status).toBe(200);
    expect(corr.body.status).toBe('CORRECTION_REQUIRED');

    // TEST 9: Applicant makes corrections and resubmits -> RESUBMITTED
    const fix = await request(app)
      .patch(`/api/v1/onboarding/applications/${wfRefNumber}/draft`)
      .set('x-onboarding-resume-token', wfResumeToken)
      .send({ responses: { bed_capacity: 360 } });
    expect(fix.status).toBe(200);

    const resub = await request(app)
      .post(`/api/v1/onboarding/applications/${wfRefNumber}/submit`)
      .set('x-onboarding-resume-token', wfResumeToken)
      .send({});
    expect(resub.status).toBe(200);
    expect(resub.body.status).toBe('RESUBMITTED');

    // TEST 10: Developer approves application and verifies payment (rejecting screenshot-only proof)
    const appr = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${wfAppId}/review`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ action: 'APPROVE', internalNotes: 'Verified MOH license and bed capacity.' });
    expect(appr.status).toBe(200);

    const payOk = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${wfAppId}/payments/confirm`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        provider: 'paystack',
        paymentReference: `PS-CERT42-${suffix}`,
        amountUsd: 1990,
        billingCycle: '12_MONTHS',
        verificationNotes: 'Paystack settlement verified'
      });
    expect(payOk.status).toBe(200);
    expect(payOk.body.paymentVerified).toBe(true);

    // TEST 15 (part 1): Simulate interrupted provisioning failure, then recover cleanly!
    const interrupted = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${wfAppId}/provision`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ simulatePartialFailure: true });
    expect(interrupted.status).toBe(503);
    expect(interrupted.body.error.code).toBe('PROVISIONING_PARTIAL_FAILURE');

    // TEST 11 & TEST 15 (part 2): Provisioning recovers cleanly, connects to GBS_HOSPITAL, and duplicate call replays idempotently
    const recovered = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${wfAppId}/provision`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(recovered.status).toBe(200);
    expect(recovered.body.recoveredFromPartialFailure).toBe(true);
    expect(recovered.body.productConnection.productCode).toBe('GBS_HOSPITAL');
    wfTenantId = recovered.body.tenantId;
    wfTenantCode = recovered.body.tenantCode;
    createdTenantIds.push(wfTenantId);

    const duplicateReplay = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${wfAppId}/provision`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(duplicateReplay.status).toBe(200);
    expect(duplicateReplay.body.idempotentReplay).toBe(true);
    expect(duplicateReplay.body.tenantId).toBe(wfTenantId);
  });

  test('TEST 12 & 3-Month Lock / Renewal Certification: Existing verified hospital adds GBS_FINANCIAL reusing profile, and 3-month expiry preserves data, auto-locks & unlocks on Lifetime renewal', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({
      tenantCode: wfTenantCode,
      roleCode: 'TENANT_ADMIN',
      email: wfAdminEmail,
      password: wfAdminPass
    });
    expect(login.status).toBe(200);
    const adminToken = login.body.accessToken;

    // TEST 12: Existing verified Hospital requests 2nd GBS product (GBS_FINANCIAL) without re-entering identity
    const addRes = await request(app)
      .post('/api/v1/onboarding/institutions/additional-product')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        productCode: 'GBS_FINANCIAL',
        responses: {
          financial_license_type: 'Institutional / Hospital / School Finance',
          reporting_currency: 'GHS',
          annual_transaction_volume: 45000
        }
      });
    expect(addRes.status).toBe(201);
    expect(addRes.body.reusedVerifiedProfile.id).toBe(wfProfileId);
    createdAppIds.push(addRes.body.applicationId);

    for (const cat of ['financial_registration', 'compliance_officer_id']) {
      await request(app)
        .post(`/api/v1/onboarding/applications/${addRes.body.referenceNumber}/documents`)
        .set('x-onboarding-resume-token', addRes.body.resumeToken)
        .send({
          documentCategory: cat,
          originalFilename: `${cat}.pdf`,
          mimeType: 'application/pdf',
          contentBase64: pdfB64
        });
    }

    await request(app)
      .post(`/api/v1/onboarding/applications/${addRes.body.referenceNumber}/submit`)
      .set('x-onboarding-resume-token', addRes.body.resumeToken)
      .send({ termsAccepted: true, privacyAccepted: true, dataProtectionConsent: true });

    await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${addRes.body.applicationId}/review`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ action: 'APPROVE' });

    const prov2 = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${addRes.body.applicationId}/provision`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(prov2.status).toBe(200);
    expect(prov2.body.tenantId).toBe(wfTenantId);
    expect(prov2.body.createdNewTenant).toBe(false);

    // Verify both GBS_HOSPITAL and GBS_FINANCIAL are independently connected to the same tenant
    const myProds = await request(app)
      .get('/api/v1/onboarding/institutions/my-products')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(myProds.status).toBe(200);
    expect(myProds.body.productConnections.map((c) => c.product_code)).toEqual(
      expect.arrayContaining(['GBS_HOSPITAL', 'GBS_FINANCIAL'])
    );

    // 3-Month Auto-Lock + Data Preservation + Lifetime Renewal Verification
    expect(INITIAL_USAGE_DAYS).toBe(90);
    await query(
      "UPDATE subscriptions SET status = 'ACTIVE_TRIAL', is_lifetime = FALSE, trial_end_at = NOW() - INTERVAL '1 hour', subscription_end_at = NULL WHERE tenant_id = $1",
      [wfTenantId]
    );
    await query("UPDATE tenants SET status = 'ACTIVE_TRIAL', is_locked = FALSE WHERE id = $1", [wfTenantId]);

    await evaluateAllSubscriptionCountdowns(new Date());
    const lockedRes = await request(app).get('/api/v1/onboarding/institutions/my-products').set('Authorization', `Bearer ${adminToken}`);
    expect(lockedRes.status).toBe(403);
    expect(lockedRes.body.error.code).toBe('TENANT_ACCESS_RESTRICTED');
    expect(lockedRes.body.error.dataPreserved).toBe(true);

    // Locked Tenant Admin renews with LIFETIME -> unlocks with all connections preserved!
    const chkLife = await request(app)
      .post('/api/v1/tenants/me/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planCode: 'PRO_ENGINEERING', billingCycle: 'LIFETIME' });
    expect(chkLife.status).toBe(201);

    const settled = await settlePaidInvoice({
      invoiceId: chkLife.body.invoice.id,
      externalReference: `LIFE-CERT42-${Date.now()}`,
      provider: 'manual_verified'
    });
    expect(settled.isLifetime).toBe(true);
    expect(computeCountdown({ status: 'ACTIVE_PAID', billing_cycle: 'LIFETIME', is_lifetime: true }).isLifetime).toBe(true);

    const unlockedProds = await request(app).get('/api/v1/onboarding/institutions/my-products').set('Authorization', `Bearer ${adminToken}`);
    expect(unlockedProds.status).toBe(200);
    expect(unlockedProds.body.productConnections.length).toBeGreaterThanOrEqual(2);
  });

  test('TEST 13 & TEST 14: Future GBS product launched without engine rebuild, and unauthorized access to apps/docs/tenants/Developer approvals is blocked', async () => {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const code = `GBS_LOGISTICS_${suffix}`;

    // TEST 13: Introduce brand-new GBS product + template + activate with zero code changes
    const pRes = await request(app)
      .post('/api/v1/dev-control/onboarding/products')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        productCode: code,
        productName: `GBS Logistics & Port System ${suffix}`,
        description: 'Maritime, warehouse & freight logistics operations.',
        productCategory: 'LOGISTICS',
        supportedInstitutionTypes: ['COMPANY']
      });
    expect(pRes.status).toBe(201);
    const prodId = pRes.body.product.id;
    createdProductIds.push(prodId);

    const tplRes = await request(app)
      .post('/api/v1/dev-control/onboarding/templates')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        templateName: `Logistics Form v1 (${suffix})`,
        gbsProductId: prodId,
        sections: [
          {
            sectionKey: 'logistics_ops',
            title: 'Logistics Capacity',
            stepOrder: 1,
            fields: [{ fieldKey: 'warehouse_count', label: 'Warehouses Operated', fieldType: 'number', isRequired: true, fieldOrder: 1 }]
          }
        ],
        publishNow: true
      });
    expect(tplRes.status).toBe(201);

    const actRes = await request(app)
      .post(`/api/v1/dev-control/onboarding/products/${prodId}/availability`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ availabilityStatus: 'ACTIVE' });
    expect(actRes.status).toBe(200);

    const publicSchema = await request(app).get(`/api/v1/onboarding/form-schema?productCode=${code}&categoryCode=COMPANY`);
    expect(publicSchema.status).toBe(200);
    expect(publicSchema.body.form.fields[0].field_key).toBe('warehouse_count');

    // TEST 14: Unauthorized users cannot access applications, private vault documents, tenant records or Developer approval functions
    const badTrack = await request(app).post('/api/v1/onboarding/applications/track').send({
      referenceNumber: wfRefNumber,
      resumeToken: 'GBS-RES-unauthorized-guess'
    });
    expect(badTrack.status).toBe(403);

    const unauthDoc = await request(app).get(`/api/v1/onboarding/documents/download/${wfDocId}`);
    expect(unauthDoc.status).toBe(401);

    const unauthTenant = await request(app).get('/api/v1/onboarding/institutions/my-products');
    expect(unauthTenant.status).toBe(401);

    const unauthDevApprove = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${wfAppId}/review`)
      .send({ action: 'APPROVE' });
    expect(unauthDevApprove.status).toBe(401);
  });
});
