'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { computeProviderWebhookSignature } = require('../central_control/billing/cde-payments.service');

describe('Phase 58 — CDE Phase 10: Global Configurable Pricing Engine & 4-Stage Backend Payment Verification', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;
  const TEST_MOMO_SECRET = 'test_momo_webhook_secret_phase58_only_9f8e7d6c';
  const prevMomoSecret = process.env.GHANA_MOMO_WEBHOOK_SECRET;

  let ownerToken;
  let schoolTenantId;
  let jhsPlanV1Id;
  let jhsPlanV2Id;
  let agreementId;
  let invoiceId;
  let txUid;
  let txId;

  beforeAll(async () => {
    process.env.GHANA_MOMO_WEBHOOK_SECRET = TEST_MOMO_SECRET;
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const login = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(login.status).toBe(200);
    ownerToken = login.body.accessToken;

    // Create and approve a real school tenant on gbs-nsms
    const applyRes = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-nsms',
        organizationName: 'Kumasi Science Academy (P58)',
        organizationCategory: 'SCHOOL_JHS',
        country: 'Ghana',
        region: 'Ashanti',
        city: 'Kumasi',
        registeredAddress: '12 Adum Education Avenue',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Abena Boateng',
        adminEmail: `abena.p58.${crypto.randomBytes(3).toString('hex')}@academy.edu.gh`
      });
    expect(applyRes.status).toBe(201);
    schoolTenantId = applyRes.body.tenant.id;

    const revRes = await request(app)
      .post(`/api/v1/central-control/tenants/${schoolTenantId}/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ action: 'APPROVE', note: 'Verified school accreditation' });
    expect(revRes.status).toBe(200);
  });

  afterAll(async () => {
    if (prevMomoSecret === undefined) delete process.env.GHANA_MOMO_WEBHOOK_SECRET;
    else process.env.GHANA_MOMO_WEBHOOK_SECRET = prevMomoSecret;

    if (schoolTenantId) {
      await query('DELETE FROM cde_payment_receipts WHERE global_tenant_id = $1', [schoolTenantId]).catch(() => {});
      await query('DELETE FROM cde_payment_transactions WHERE global_tenant_id = $1', [schoolTenantId]).catch(() => {});
      await query('DELETE FROM cde_global_invoices WHERE global_tenant_id = $1', [schoolTenantId]).catch(() => {});
      await query('DELETE FROM cde_tenant_pricing_agreements WHERE global_tenant_id = $1', [schoolTenantId]).catch(() => {});
      await query('DELETE FROM cde_security_incidents WHERE global_tenant_id = $1', [schoolTenantId]).catch(() => {});
      await query('DELETE FROM cde_global_tenants WHERE id = $1', [schoolTenantId]).catch(() => {});
    }
    if (jhsPlanV2Id) {
      await query('DELETE FROM cde_pricing_plans WHERE id = $1', [jhsPlanV2Id]).catch(() => {});
      await query("UPDATE cde_pricing_plans SET status = 'APPROVED', effective_to = NULL WHERE plan_code = 'NSMS_JHS_PER_STUDENT' AND version_number = 1").catch(() => {});
    }
    await closePool();
  });

  test('Preserves editable school baseline pricing (JHS GH₵5, SHS GH₵10, University GH₵20), supports multi-product plans, and NEVER silently alters existing tenant agreements', async () => {
    // 1. Verify seeded catalog includes JHS GH₵5, SHS GH₵10, University GH₵20 + Hospitals/Exams/Loans/Real Estate
    const plansRes = await request(app)
      .get('/api/v1/central-control/billing/plans')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(plansRes.status).toBe(200);
    const byCode = Object.fromEntries(plansRes.body.plans.map((p) => [p.plan_code, p]));
    expect(Number(byCode.NSMS_JHS_PER_STUDENT.unit_price)).toBe(5);
    expect(Number(byCode.NSMS_SHS_PER_STUDENT.unit_price)).toBe(10);
    expect(Number(byCode.NSMS_UNIVERSITY_PER_STUDENT.unit_price)).toBe(20);
    expect(byCode.HOSPITAL_PER_FACILITY_HYBRID).toBeTruthy();
    expect(byCode.EXAM_PER_CANDIDATE).toBeTruthy();
    expect(byCode.LOAN_PER_INSTITUTION_TX).toBeTruthy();
    expect(byCode.REAL_ESTATE_FIXED_MONTHLY).toBeTruthy();
    jhsPlanV1Id = byCode.NSMS_JHS_PER_STUDENT.id;

    // 2. Verify accurate quotes for JHS, SHS, University
    const qJhs = await request(app)
      .post('/api/v1/central-control/billing/quote')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ planIdOrCode: 'NSMS_JHS_PER_STUDENT', quantity: 200 });
    expect(qJhs.status).toBe(200);
    expect(qJhs.body.quote.totalAmount).toBe(1000);

    const qShs = await request(app)
      .post('/api/v1/central-control/billing/quote')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ planIdOrCode: 'NSMS_SHS_PER_STUDENT', quantity: 150 });
    expect(qShs.status).toBe(200);
    expect(qShs.body.quote.totalAmount).toBe(1500);

    const qUni = await request(app)
      .post('/api/v1/central-control/billing/quote')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ planIdOrCode: 'NSMS_UNIVERSITY_PER_STUDENT', quantity: 100 });
    expect(qUni.status).toBe(200);
    expect(qUni.body.quote.totalAmount).toBe(2000);

    // 3. Bind school tenant to JHS v1 (GH₵5/student × 200 students)
    const agrRes = await request(app)
      .post('/api/v1/central-control/billing/agreements')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ tenantId: schoolTenantId, planId: jhsPlanV1Id, contractedQuantity: 200, agreedDiscountPercent: 0 });
    expect(agrRes.status).toBe(201);
    agreementId = agrRes.body.agreement.id;
    expect(Number(agrRes.body.agreement.unit_price_snapshot)).toBe(5);

    // 4. Create & approve edited v2 of NSMS_JHS_PER_STUDENT at GH₵7/student
    const v2Create = await request(app)
      .post('/api/v1/central-control/billing/plans')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-nsms',
        planCode: 'NSMS_JHS_PER_STUDENT',
        planName: 'GBS NSMS — JHS Per-Student Plan v2 (GH₵7/student)',
        institutionTier: 'JHS',
        pricingModel: 'PER_STUDENT',
        currency: 'GHS',
        unitPrice: 7,
        billingCycle: 'PER_TERM'
      });
    expect(v2Create.status).toBe(201);
    expect(v2Create.body.plan.version_number).toBe(2);
    jhsPlanV2Id = v2Create.body.plan.id;

    const v2Approve = await request(app)
      .post(`/api/v1/central-control/billing/plans/${jhsPlanV2Id}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(v2Approve.status).toBe(200);
    expect(v2Approve.body.existingAgreementsUntouched).toBe(true);

    // 5. New quotes use v2 (200 * 7 = 1400), while EXISTING tenant invoice STILL bills original contractual GH₵5 (1000)!
    const newQuote = await request(app)
      .post('/api/v1/central-control/billing/quote')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ planIdOrCode: 'NSMS_JHS_PER_STUDENT', quantity: 200 });
    expect(newQuote.body.quote.totalAmount).toBe(1400);

    const invRes = await request(app)
      .post('/api/v1/central-control/billing/invoices')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ agreementId, dueDays: 14 });
    expect(invRes.status).toBe(201);
    invoiceId = invRes.body.invoice.id;
    expect(Number(invRes.body.invoice.unit_price)).toBe(5);
    expect(Number(invRes.body.invoice.total_amount)).toBe(1000);
    expect(invRes.body.invoice.currency).toBe('GHS');
  });

  test('Enforces strict 4-stage payment verification: blocks frontend-only success, forged signatures, amount/currency tampering & unverified activation, then settles & activates cleanly', async () => {
    // 0. Truthful provider status reports frontendSuccessTrusted=false
    const provRes = await request(app)
      .get('/api/v1/central-control/billing/providers')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(provRes.status).toBe(200);
    const momo = provRes.body.providers.find((p) => p.providerCode === 'GHANA_MOMO');
    expect(momo.configured).toBe(true);
    expect(momo.frontendSuccessTrusted).toBe(false);

    // STAGE 1: Initiate payment
    const initRes = await request(app)
      .post('/api/v1/central-control/billing/payments/initiate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        invoiceId,
        providerCode: 'GHANA_MOMO',
        merchantAccountId: 'GBS-MOMO-MERCHANT-001',
        idempotencyKey: `momo-idem-${crypto.randomBytes(6).toString('hex')}`
      });
    expect(initRes.status).toBe(201);
    expect(initRes.body.transaction.stage_status).toBe('INITIATED');
    txUid = initRes.body.transaction.transaction_uid;
    txId = initRes.body.transaction.id;

    // Attempting Stage 3 settle OR Stage 4 activate BEFORE Stage 2 provider verification MUST FAIL
    const prematureSettle = await request(app)
      .post(`/api/v1/central-control/billing/payments/${txId}/settle`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(prematureSettle.status).toBe(409);
    expect(prematureSettle.body.error.code).toBe('UNVERIFIED_PAYMENT_FORBIDDEN');

    const prematureActivate = await request(app)
      .post(`/api/v1/central-control/billing/payments/${txId}/activate-subscription`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ validDays: 90 });
    expect(prematureActivate.status).toBe(409);
    expect(prematureActivate.body.error.code).toBe('UNSETTLED_PAYMENT_FORBIDDEN');

    // Frontend-only payment success message MUST BE REJECTED (403)
    const frontendFake = await request(app)
      .post('/api/v1/central-control/billing/payments/verify-callback')
      .send({ transactionUid: txUid, tenantId: schoolTenantId, frontendSuccess: true });
    expect(frontendFake.status).toBe(403);
    expect(frontendFake.body.error.code).toBe('FRONTEND_PAYMENT_TRUST_FORBIDDEN');

    const validCallbackPayload = {
      transactionUid: txUid,
      providerCode: 'GHANA_MOMO',
      merchantAccountId: 'GBS-MOMO-MERCHANT-001',
      tenantId: schoolTenantId,
      invoiceId,
      providerTxRef: `MOMO-REF-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
      confirmedAmount: 1000.00,
      currency: 'GHS'
    };

    // Forged signature rejected (403)
    const badSig = await request(app)
      .post('/api/v1/central-control/billing/payments/verify-callback')
      .set('x-gbs-payment-signature', '00'.repeat(32))
      .send(validCallbackPayload);
    expect(badSig.status).toBe(403);
    expect(badSig.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');

    // Amount tampering (underpaid 500 instead of 1000) rejected (400)
    const underpayPayload = { ...validCallbackPayload, confirmedAmount: 500.00 };
    const underpaySig = computeProviderWebhookSignature('GHANA_MOMO', underpayPayload, TEST_MOMO_SECRET);
    const underpayRes = await request(app)
      .post('/api/v1/central-control/billing/payments/verify-callback')
      .set('x-gbs-payment-signature', underpaySig)
      .send(underpayPayload);
    expect(underpayRes.status).toBe(400);
    expect(underpayRes.body.error.code).toBe('PAYMENT_AMOUNT_MISMATCH');

    // Currency tampering (USD instead of GHS) rejected (400)
    const badCurrPayload = { ...validCallbackPayload, currency: 'USD' };
    const badCurrSig = computeProviderWebhookSignature('GHANA_MOMO', badCurrPayload, TEST_MOMO_SECRET);
    const badCurrRes = await request(app)
      .post('/api/v1/central-control/billing/payments/verify-callback')
      .set('x-gbs-payment-signature', badCurrSig)
      .send(badCurrPayload);
    expect(badCurrRes.status).toBe(400);
    expect(badCurrRes.body.error.code).toBe('PAYMENT_CURRENCY_MISMATCH');

    // STAGE 2: Valid cryptographically signed provider webhook callback -> PROVIDER_CONFIRMED
    const validSig = computeProviderWebhookSignature('GHANA_MOMO', validCallbackPayload, TEST_MOMO_SECRET);
    const confirmRes = await request(app)
      .post('/api/v1/central-control/billing/payments/verify-callback')
      .set('x-gbs-payment-signature', validSig)
      .send(validCallbackPayload);
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.verified).toBe(true);
    expect(confirmRes.body.transaction.stage_status).toBe('PROVIDER_CONFIRMED');

    // STAGE 3: Invoice settlement & tamper-evident receipt generation -> SETTLED
    const settleRes = await request(app)
      .post(`/api/v1/central-control/billing/payments/${txId}/settle`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(settleRes.status).toBe(200);
    expect(settleRes.body.transaction.stage_status).toBe('SETTLED');
    expect(settleRes.body.invoice.status).toBe('PAID');
    expect(Number(settleRes.body.invoice.outstanding_balance)).toBe(0);
    expect(settleRes.body.receipt.receipt_number).toMatch(/^RCPT-/);
    expect(settleRes.body.receipt.receipt_sha256).toMatch(/^[0-9a-f]{64}$/);

    // STAGE 4: Subscription activation -> ACTIVATED & tenant ACTIVE
    const activateRes = await request(app)
      .post(`/api/v1/central-control/billing/payments/${txId}/activate-subscription`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ validDays: 120 });
    expect(activateRes.status).toBe(200);
    expect(activateRes.body.activated).toBe(true);
    expect(activateRes.body.transaction.stage_status).toBe('ACTIVATED');
    expect(activateRes.body.tenant.onboarding_status).toBe('ACTIVE');
    expect(activateRes.body.tenant.subscription_status).toBe('ACTIVE');
  });
});
