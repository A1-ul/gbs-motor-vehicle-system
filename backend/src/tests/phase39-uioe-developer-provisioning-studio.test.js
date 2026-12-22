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

const app = createApp();

describe('Phase 39 (CP-039): Developer Onboarding Review, Payment Verification, Idempotent Provisioning Recovery, Multi-Product Reuse & Future Product Studio', () => {
  const devEmail = 'phase39-uioe-dev@gbs-uimdes.internal';
  const devPass = 'Phase39DevStrong!99';
  let devToken;

  const createdAppIds = [];
  const createdProfileIds = [];
  const createdTenantIds = [];
  const createdProductIds = [];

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
      fullName: 'Phase 39 UIOE Director',
      silent: true,
      returnSecretForBootstrap: true
    });

    const loginRes = await request(app).post('/api/v1/dev-control/auth/login').send({
      email: devEmail,
      password: devPass,
      totpCode: generateCurrentTotpCode(devInfo.bootstrapTotpSecret),
      deviceFingerprint: 'DEV-PHASE39-WS-01',
      deviceLabel: 'Phase 39 Workstation',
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

  test('1. Unauthorized access to Developer onboarding controls is strictly rejected (401)', async () => {
    const res1 = await request(app).get('/api/v1/dev-control/onboarding/overview');
    expect(res1.status).toBe(401);
    const res2 = await request(app).post('/api/v1/dev-control/onboarding/products').send({ productCode: 'HACK' });
    expect(res2.status).toBe(401);
  });

  test('2. Full School onboarding -> Developer correction request -> resubmission -> document & payment verification -> interrupted provisioning recovery -> idempotent replay -> additional GBS product reuse', async () => {
    const suffix = crypto.randomBytes(3).toString('hex');
    const schoolEmail = `academy-${suffix}@phase39-test.local`;
    const adminPass = 'SchoolAdminStrong!39';
    const pdfB64 = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF\n').toString('base64');

    // A. School creates & submits GBS_SCHOOL application
    const startRes = await request(app).post('/api/v1/onboarding/applications').send({
      productCode: 'GBS_SCHOOL',
      categoryCode: 'SCHOOL',
      institutionName: `Achimota Heritage Academy ${suffix}`,
      ownershipClassification: 'Private',
      country: 'Ghana',
      countryCode: 'GH',
      regionOrState: 'Greater Accra',
      physicalAddress: '10 Education Way, Accra',
      officialEmail: schoolEmail,
      officialPhone: '+233200039001',
      authorizedRepName: 'Mrs. Abena Osei',
      authorizedRepRole: 'Principal',
      administratorEmail: schoolEmail,
      adminPassword: adminPass,
      selectedBillingCycle: '8_MONTHS',
      responses: {
        school_category: 'Combined K-12',
        academic_structure: 'Three Terms per Year',
        student_population: 640,
        staff_population: 52,
        is_accredited: false,
        has_multiple_campuses: false
      }
    });
    expect(startRes.status).toBe(201);
    const { applicationId, referenceNumber, resumeToken, institutionProfileId } = startRes.body;
    createdAppIds.push(applicationId);
    createdProfileIds.push(institutionProfileId);

    // Upload required School docs
    let regDocId;
    for (const cat of ['school_registration_cert', 'admin_id']) {
      const up = await request(app)
        .post(`/api/v1/onboarding/applications/${referenceNumber}/documents`)
        .set('x-onboarding-resume-token', resumeToken)
        .send({
          documentCategory: cat,
          documentName: `${cat}.pdf`,
          originalFilename: `${cat}.pdf`,
          mimeType: 'application/pdf',
          contentBase64: pdfB64
        });
      expect(up.status).toBe(201);
      if (cat === 'school_registration_cert') regDocId = up.body.document.id;
    }

    const submit1 = await request(app)
      .post(`/api/v1/onboarding/applications/${referenceNumber}/submit`)
      .set('x-onboarding-resume-token', resumeToken)
      .send({ termsAccepted: true, privacyAccepted: true, dataProtectionConsent: true });
    expect(submit1.status).toBe(200);
    expect(submit1.body.status).toBe('SUBMITTED');

    // B. Developer opens overview, inspects detail, verifies doc, and requests corrections
    const ovRes = await request(app)
      .get('/api/v1/dev-control/onboarding/overview')
      .set('Authorization', `Bearer ${devToken}`);
    expect(ovRes.status).toBe(200);
    expect(ovRes.body.kpis.total_applications).toBeGreaterThanOrEqual(1);

    const verifyDoc = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${applicationId}/documents/${regDocId}/verify`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ verificationStatus: 'VERIFIED', reviewNotes: 'Certificate matches GES registry' });
    expect(verifyDoc.status).toBe(200);

    const corrRes = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${applicationId}/review`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        action: 'REQUEST_CORRECTIONS',
        applicantFeedback: 'Please confirm updated total student population for the new term.'
      });
    expect(corrRes.status).toBe(200);
    expect(corrRes.body.status).toBe('CORRECTION_REQUIRED');

    // C. Applicant updates response & resubmits -> RESUBMITTED
    const fixDraft = await request(app)
      .patch(`/api/v1/onboarding/applications/${referenceNumber}/draft`)
      .set('x-onboarding-resume-token', resumeToken)
      .send({ responses: { student_population: 685 } });
    expect(fixDraft.status).toBe(200);

    const resub = await request(app)
      .post(`/api/v1/onboarding/applications/${referenceNumber}/submit`)
      .set('x-onboarding-resume-token', resumeToken)
      .send({});
    expect(resub.status).toBe(200);
    expect(resub.body.status).toBe('RESUBMITTED');

    // D. Developer approves, rejects unverified screenshot payment, then confirms reconciled payment
    const appr = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${applicationId}/review`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ action: 'APPROVE', internalNotes: 'All credentials verified' });
    expect(appr.status).toBe(200);
    expect(appr.body.status).toBe('APPROVED');

    const fakeScreenshotPay = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${applicationId}/payments/confirm`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        provider: 'manual_verified',
        paymentReference: 'SCREENSHOT-ONLY',
        amountUsd: 400,
        screenshotOnly: true
      });
    expect(fakeScreenshotPay.status).toBe(422);
    expect(fakeScreenshotPay.body.error.code).toBe('UNVERIFIED_SCREENSHOT_REJECTED');

    const verifiedPay = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${applicationId}/payments/confirm`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        provider: 'bank_transfer',
        paymentReference: `BNK-P39-${suffix}`,
        amountUsd: 864,
        billingCycle: '8_MONTHS',
        verificationNotes: 'Matched bank statement credit'
      });
    expect(verifiedPay.status).toBe(200);
    expect(verifiedPay.body.status).toBe('PAYMENT_CONFIRMED');

    // E. Provisioning with simulated partial interruption -> recovers cleanly with ZERO duplicate tenants!
    const failProv = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${applicationId}/provision`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ simulatePartialFailure: true });
    expect(failProv.status).toBe(503);
    expect(failProv.body.error.code).toBe('PROVISIONING_PARTIAL_FAILURE');

    const recoverProv = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${applicationId}/provision`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(recoverProv.status).toBe(200);
    expect(recoverProv.body.recoveredFromPartialFailure).toBe(true);
    expect(recoverProv.body.status).toBe('COMPLETED');
    const tenantId = recoverProv.body.tenantId;
    const tenantCode = recoverProv.body.tenantCode;
    createdTenantIds.push(tenantId);

    // Repeat provisioning call -> idempotent replay, same tenantId, ZERO duplicate tenants!
    const replayProv = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${applicationId}/provision`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(replayProv.status).toBe(200);
    expect(replayProv.body.idempotentReplay).toBe(true);
    expect(replayProv.body.tenantId).toBe(tenantId);

    // F. Existing verified School logs in as TENANT_ADMIN and requests 2nd GBS product (GBS_EXAMINATION) WITHOUT re-entering identity!
    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      tenantCode,
      roleCode: 'TENANT_ADMIN',
      email: schoolEmail,
      password: adminPass
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.accessToken;

    const addProdRes = await request(app)
      .post('/api/v1/onboarding/institutions/additional-product')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        productCode: 'GBS_EXAMINATION',
        responses: {
          exam_authority_type: 'School Internal Exams',
          annual_candidates: 685,
          assessment_modes: ['Computer-Based Testing (CBT)']
        }
      });
    expect(addProdRes.status).toBe(201);
    expect(addProdRes.body.isAdditionalProductRequest).toBe(true);
    expect(addProdRes.body.reusedVerifiedProfile.id).toBe(institutionProfileId);
    createdAppIds.push(addProdRes.body.applicationId);

    // Upload required doc for GBS_EXAMINATION, submit, approve, and provision onto SAME tenant
    await request(app)
      .post(`/api/v1/onboarding/applications/${addProdRes.body.referenceNumber}/documents`)
      .set('x-onboarding-resume-token', addProdRes.body.resumeToken)
      .send({
        documentCategory: 'institution_cert',
        originalFilename: 'school_cert.pdf',
        mimeType: 'application/pdf',
        contentBase64: pdfB64
      });

    const sub2 = await request(app)
      .post(`/api/v1/onboarding/applications/${addProdRes.body.referenceNumber}/submit`)
      .set('x-onboarding-resume-token', addProdRes.body.resumeToken)
      .send({ termsAccepted: true, privacyAccepted: true, dataProtectionConsent: true });
    expect(sub2.status).toBe(200);

    await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${addProdRes.body.applicationId}/review`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ action: 'APPROVE' });

    const prov2 = await request(app)
      .post(`/api/v1/dev-control/onboarding/applications/${addProdRes.body.applicationId}/provision`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(prov2.status).toBe(200);
    expect(prov2.body.tenantId).toBe(tenantId);
    expect(prov2.body.createdNewTenant).toBe(false);
    expect(prov2.body.productConnection.productCode).toBe('GBS_EXAMINATION');

    const myProds = await request(app)
      .get('/api/v1/onboarding/institutions/my-products')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(myProds.status).toBe(200);
    expect(myProds.body.productConnections.map((c) => c.product_code)).toEqual(
      expect.arrayContaining(['GBS_SCHOOL', 'GBS_EXAMINATION'])
    );
  });

  test('3. Developer registers a brand-new future GBS product, builds versioned templates, publishes, activates & rolls back without changing engine code', async () => {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const newProdCode = `GBS_AGRI_${suffix}`;

    const prodCreate = await request(app)
      .post('/api/v1/dev-control/onboarding/products')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        productCode: newProdCode,
        productName: `GBS Smart Agriculture System ${suffix}`,
        description: 'Enterprise cooperative & agribusiness management platform.',
        productCategory: 'AGRICULTURE',
        supportedInstitutionTypes: ['COMPANY', 'NGO']
      });
    expect(prodCreate.status).toBe(201);
    const productId = prodCreate.body.product.id;
    createdProductIds.push(productId);
    expect(prodCreate.body.product.availability_status).toBe('INACTIVE');

    // Activating before a published template exists MUST fail (Section 2 guard)
    const prematureAct = await request(app)
      .post(`/api/v1/dev-control/onboarding/products/${productId}/availability`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ availabilityStatus: 'ACTIVE' });
    expect(prematureAct.status).toBe(422);
    expect(prematureAct.body.error.code).toBe('PUBLISHED_TEMPLATE_REQUIRED');

    // Create & publish v1 template
    const tplCreate = await request(app)
      .post('/api/v1/dev-control/onboarding/templates')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        templateName: `Agri Onboarding v1 (${suffix})`,
        gbsProductId: productId,
        submissionInstructions: 'Provide farm hectares and cooperative registration.',
        requiredDocuments: [{ key: 'coop_cert', label: 'Cooperative Certificate', required: true }],
        sections: [
          {
            sectionKey: 'agri_ops',
            title: 'Agricultural Operations',
            stepOrder: 1,
            fields: [
              { fieldKey: 'farm_hectares', label: 'Cultivated Hectares', fieldType: 'number', isRequired: true, fieldOrder: 1 }
            ]
          }
        ],
        publishNow: true
      });
    expect(tplCreate.status).toBe(201);
    const templateId = tplCreate.body.template.id;
    const v1Id = tplCreate.body.version.id;

    // Activate product -> immediately live in dynamic form generator!
    const actRes = await request(app)
      .post(`/api/v1/dev-control/onboarding/products/${productId}/availability`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ availabilityStatus: 'ACTIVE' });
    expect(actRes.status).toBe(200);
    expect(actRes.body.product.availability_status).toBe('ACTIVE');

    const liveFormV1 = await request(app).get(`/api/v1/onboarding/form-schema?productCode=${newProdCode}&categoryCode=COMPANY`);
    expect(liveFormV1.status).toBe(200);
    expect(liveFormV1.body.form.versionNumber).toBe(1);
    expect(liveFormV1.body.form.fields.map((f) => f.field_key)).toContain('farm_hectares');

    // Create & publish v2 template, then roll back cleanly to v1
    const v2Res = await request(app)
      .post(`/api/v1/dev-control/onboarding/templates/${templateId}/versions`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        sections: [
          {
            sectionKey: 'agri_ops',
            title: 'Agricultural Operations v2',
            stepOrder: 1,
            fields: [
              { fieldKey: 'farm_hectares', label: 'Cultivated Hectares', fieldType: 'number', isRequired: true, fieldOrder: 1 },
              { fieldKey: 'irrigation_type', label: 'Irrigation Method', fieldType: 'dropdown', options: ['Drip', 'Sprinkler', 'Rain-Fed'], isRequired: true, fieldOrder: 2 }
            ]
          }
        ],
        publishNow: true
      });
    expect(v2Res.status).toBe(201);
    expect(v2Res.body.version.version_number).toBe(2);

    const rbRes = await request(app)
      .post(`/api/v1/dev-control/onboarding/templates/${templateId}/rollback`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ targetVersionId: v1Id });
    expect(rbRes.status).toBe(200);
    expect(rbRes.body.rolledBack).toBe(true);
    expect(rbRes.body.versionNumber).toBe(1);
  });
});
