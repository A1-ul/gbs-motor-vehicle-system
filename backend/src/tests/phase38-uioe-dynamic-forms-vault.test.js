'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { PRIVATE_VAULT_ROOT } = require('../onboarding/document-vault.service');

const app = createApp();

describe('Phase 38 (CP-038): UIOE Dynamic Form Generator, Conditional Logic, Save/Resume, Private Document Vault & Multi-Product Reuse', () => {
  const createdAppIds = [];
  const createdProfileIds = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
  });

  afterAll(async () => {
    for (const appId of createdAppIds) {
      await query('DELETE FROM notification_records WHERE application_id = $1', [appId]).catch(() => {});
      await query('DELETE FROM onboarding_applications WHERE id = $1', [appId]).catch(() => {});
      const dir = path.join(PRIVATE_VAULT_ROOT, String(appId));
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    for (const profId of createdProfileIds) {
      await query('DELETE FROM institution_profiles WHERE id = $1', [profId]).catch(() => {});
    }
    await closePool();
  });

  test('1. Dynamic form generator returns genuinely distinct schemas for School, Hospital, Police, Prison & Company and rejects incompatible pairs', async () => {
    const catRes = await request(app).get('/api/v1/onboarding/categories');
    expect(catRes.status).toBe(200);
    expect(catRes.body.categories.length).toBeGreaterThanOrEqual(11);

    const prodRes = await request(app).get('/api/v1/onboarding/products?categoryCode=HOSPITAL');
    expect(prodRes.status).toBe(200);
    expect(prodRes.body.products.some((p) => p.product_code === 'GBS_HOSPITAL')).toBe(true);

    const [schoolForm, hospForm, policeForm, prisonForm, compForm] = await Promise.all([
      request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_SCHOOL&categoryCode=SCHOOL'),
      request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_HOSPITAL&categoryCode=HOSPITAL'),
      request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_POLICE&categoryCode=POLICE'),
      request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_PRISON&categoryCode=PRISON'),
      request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_COMPANY&categoryCode=COMPANY')
    ]);

    expect(schoolForm.status).toBe(200);
    expect(hospForm.status).toBe(200);
    expect(policeForm.status).toBe(200);
    expect(prisonForm.status).toBe(200);
    expect(compForm.status).toBe(200);

    expect(schoolForm.body.form.fields.map((f) => f.field_key)).toContain('academic_structure');
    expect(hospForm.body.form.fields.map((f) => f.field_key)).toContain('bed_capacity');
    expect(policeForm.body.form.fields.map((f) => f.field_key)).toContain('jurisdiction_level');
    expect(policeForm.body.form.restrictedDataNotice).toMatch(/classified operational records/i);
    expect(prisonForm.body.form.fields.map((f) => f.field_key)).toContain('facility_classification');
    expect(prisonForm.body.form.restrictedDataNotice).toMatch(/classified operational records/i);
    expect(compForm.body.form.fields.map((f) => f.field_key)).toContain('business_type');

    // Incompatible pairing must be rejected
    const badPair = await request(app).get('/api/v1/onboarding/form-schema?productCode=GBS_PRISON&categoryCode=SCHOOL');
    expect(badPair.status).toBe(422);
    expect(badPair.body.error.code).toBe('INCOMPATIBLE_PRODUCT_INSTITUTION');
  });

  test('2. Conditional logic hides irrelevant sections for single-branch hospitals and dynamically reveals branches & accreditation rules when toggled', async () => {
    const singleBranchEval = await request(app).post('/api/v1/onboarding/form-schema/evaluate').send({
      productCode: 'GBS_HOSPITAL',
      categoryCode: 'HOSPITAL',
      responses: {
        facility_type: 'Regional / General Hospital',
        facility_license_number: 'HF-GH-8812',
        bed_capacity: 220,
        clinical_departments: ['Emergency / Trauma', 'Surgery', 'Pharmacy'],
        has_multiple_branches: false
      },
      uploadedDocCategories: ['facility_license', 'medical_auth', 'admin_id']
    });
    expect(singleBranchEval.status).toBe(200);
    expect(singleBranchEval.body.evaluation.visibleSectionKeys).not.toContain('hospital_branches');
    expect(singleBranchEval.body.evaluation.validForSubmission).toBe(true);

    const multiBranchEval = await request(app).post('/api/v1/onboarding/form-schema/evaluate').send({
      productCode: 'GBS_HOSPITAL',
      categoryCode: 'HOSPITAL',
      responses: {
        facility_type: 'Teaching Hospital',
        facility_license_number: 'HF-GH-9900',
        bed_capacity: 600,
        clinical_departments: ['Emergency / Trauma', 'ICU / Critical Care'],
        has_multiple_branches: true,
        branch_facilities: [{ branch_name: 'East Annex Clinic', branch_city: 'Tema', branch_beds: 80 }]
      },
      uploadedDocCategories: ['facility_license', 'medical_auth', 'admin_id']
    });
    expect(multiBranchEval.status).toBe(200);
    expect(multiBranchEval.body.evaluation.visibleSectionKeys).toContain('hospital_branches');
    expect(multiBranchEval.body.evaluation.validForSubmission).toBe(true);

    // Accredited school dynamically requires accreditation_reference & accreditation_doc
    const accreditedSchoolEval = await request(app).post('/api/v1/onboarding/form-schema/evaluate').send({
      productCode: 'GBS_SCHOOL',
      categoryCode: 'SCHOOL',
      responses: {
        school_category: 'International School',
        academic_structure: 'Two Semesters per Year',
        student_population: 850,
        staff_population: 72,
        is_accredited: true
      },
      uploadedDocCategories: ['school_registration_cert', 'admin_id']
    });
    expect(accreditedSchoolEval.status).toBe(200);
    expect(accreditedSchoolEval.body.evaluation.validForSubmission).toBe(false);
    expect(accreditedSchoolEval.body.evaluation.fieldErrors.some((e) => e.fieldKey === 'accreditation_reference')).toBe(true);
    expect(accreditedSchoolEval.body.evaluation.missingDocuments.some((d) => d.key === 'accreditation_doc')).toBe(true);
  });

  test('3. End-to-end draft save & resume later, duplicate guard, anti-self-approval, private signed-URL document vault & complete submission', async () => {
    const suffix = crypto.randomBytes(3).toString('hex');
    const officialEmail = `hosp-${suffix}@phase38-test.local`;

    // Attempt self-approval during creation -> 403 SELF_APPROVAL_PROHIBITED
    const selfApprove = await request(app).post('/api/v1/onboarding/applications').send({
      productCode: 'GBS_HOSPITAL',
      categoryCode: 'HOSPITAL',
      institutionName: `Ridge Specialist Hospital ${suffix}`,
      ownershipClassification: 'Private',
      country: 'Ghana',
      countryCode: 'GH',
      regionOrState: 'Greater Accra',
      physicalAddress: '14 Independence Ave, Accra',
      officialEmail,
      officialPhone: '+233200038001',
      authorizedRepName: 'Dr. Efua Mensah',
      authorizedRepRole: 'Medical Director',
      status: 'APPROVED'
    });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.error.code).toBe('SELF_APPROVAL_PROHIBITED');

    // Create legitimate initial draft
    const createRes = await request(app).post('/api/v1/onboarding/applications').send({
      productCode: 'GBS_HOSPITAL',
      categoryCode: 'HOSPITAL',
      institutionName: `Ridge Specialist Hospital ${suffix}`,
      ownershipClassification: 'Private',
      country: 'Ghana',
      countryCode: 'GH',
      regionOrState: 'Greater Accra',
      physicalAddress: '14 Independence Ave, Accra',
      officialEmail,
      officialPhone: '+233200038001',
      authorizedRepName: 'Dr. Efua Mensah',
      authorizedRepRole: 'Medical Director',
      responses: {
        facility_type: 'Specialist Hospital'
      }
    });
    expect(createRes.status).toBe(201);
    const { applicationId, referenceNumber, resumeToken, institutionProfileId } = createRes.body;
    createdAppIds.push(applicationId);
    createdProfileIds.push(institutionProfileId);
    expect(referenceNumber).toMatch(/^GBS-ONB-/);
    expect(createRes.body.status).toBe('IN_PROGRESS');

    // Duplicate open application for same org + product must be rejected (409)
    const dupRes = await request(app).post('/api/v1/onboarding/applications').send({
      productCode: 'GBS_HOSPITAL',
      categoryCode: 'HOSPITAL',
      institutionName: `Ridge Specialist Hospital ${suffix}`,
      ownershipClassification: 'Private',
      country: 'Ghana',
      regionOrState: 'Greater Accra',
      physicalAddress: '14 Independence Ave, Accra',
      officialEmail,
      officialPhone: '+233200038001',
      authorizedRepName: 'Dr. Efua Mensah',
      authorizedRepRole: 'Medical Director'
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('DUPLICATE_APPLICATION_EXISTS');

    // Unauthorized access with wrong resume token must fail (403)
    const unauthTrack = await request(app).post('/api/v1/onboarding/applications/track').send({
      referenceNumber,
      resumeToken: 'GBS-RES-wrong-token-123456'
    });
    expect(unauthTrack.status).toBe(403);
    expect(unauthTrack.body.error.code).toBe('INVALID_RESUME_TOKEN');

    // Save additional draft answers and resume later without losing information
    const draftRes = await request(app)
      .patch(`/api/v1/onboarding/applications/${referenceNumber}/draft`)
      .set('x-onboarding-resume-token', resumeToken)
      .send({
        responses: {
          facility_license_number: `HF-ACC-${suffix}`,
          bed_capacity: 180,
          clinical_departments: ['Emergency / Trauma', 'Surgery', 'Laboratory'],
          has_multiple_branches: false
        },
        selectedBillingCycle: '8_MONTHS'
      });
    expect(draftRes.status).toBe(200);

    const resumed = await request(app).post('/api/v1/onboarding/applications/track').send({ referenceNumber, resumeToken });
    expect(resumed.status).toBe(200);
    expect(resumed.body.responses.facility_type).toBe('Specialist Hospital');
    expect(resumed.body.responses.bed_capacity).toBe(180);

    // Submitting before uploading required documents fails with 422 INCOMPLETE_APPLICATION
    const earlySubmit = await request(app)
      .post(`/api/v1/onboarding/applications/${referenceNumber}/submit`)
      .set('x-onboarding-resume-token', resumeToken)
      .send({ termsAccepted: true, privacyAccepted: true, dataProtectionConsent: true });
    expect(earlySubmit.status).toBe(422);
    expect(earlySubmit.body.error.code).toBe('INCOMPLETE_APPLICATION');

    // Malware / executable upload is strictly rejected (422)
    const badDoc = await request(app)
      .post(`/api/v1/onboarding/applications/${referenceNumber}/documents`)
      .set('x-onboarding-resume-token', resumeToken)
      .send({
        documentCategory: 'facility_license',
        originalFilename: 'payload.exe',
        mimeType: 'application/pdf',
        contentBase64: Buffer.from('MZ\x90\x00fake-executable').toString('base64')
      });
    expect(badDoc.status).toBe(422);
    expect(badDoc.body.error.code).toBe('DOCUMENT_SECURITY_REJECTED');

    // Upload valid private PDF documents
    const validPdfBytes = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n', 'utf8');
    const validPdfB64 = validPdfBytes.toString('base64');
    let firstDocId;

    for (const docCat of ['facility_license', 'medical_auth', 'admin_id']) {
      const up = await request(app)
        .post(`/api/v1/onboarding/applications/${referenceNumber}/documents`)
        .set('x-onboarding-resume-token', resumeToken)
        .send({
          documentCategory: docCat,
          documentName: `${docCat.toUpperCase()} Certificate`,
          originalFilename: `${docCat}.pdf`,
          mimeType: 'application/pdf',
          contentBase64: validPdfB64
        });
      expect(up.status).toBe(201);
      expect(up.body.document.malware_scan_status).toBe('CLEAN');
      expect(up.body.document.sha256_checksum).toHaveLength(64);
      if (!firstDocId) firstDocId = up.body.document.id;
    }

    // Direct download without signed token MUST be denied (401)
    const unauthDownload = await request(app).get(`/api/v1/onboarding/documents/download/${firstDocId}`);
    expect(unauthDownload.status).toBe(401);

    // Issue temporary signed URL & download cleanly
    const signRes = await request(app)
      .post(`/api/v1/onboarding/applications/${referenceNumber}/documents/${firstDocId}/signed-url`)
      .set('x-onboarding-resume-token', resumeToken);
    expect(signRes.status).toBe(200);
    expect(signRes.body.downloadPath).toContain('/api/v1/onboarding/documents/download/');

    const dlRes = await request(app).get(signRes.body.downloadPath);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['cache-control']).toContain('no-store');
    expect(Buffer.compare(dlRes.body, validPdfBytes)).toBe(0);

    // Complete final submission -> SUBMITTED
    const submitRes = await request(app)
      .post(`/api/v1/onboarding/applications/${referenceNumber}/submit`)
      .set('x-onboarding-resume-token', resumeToken)
      .send({
        termsAccepted: true,
        privacyAccepted: true,
        dataProtectionConsent: true,
        adminPassword: 'StrongHospitalAdmin!38'
      });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.status).toBe('SUBMITTED');
    expect(submitRes.body.completionPercent).toBe(100);
  });
});
