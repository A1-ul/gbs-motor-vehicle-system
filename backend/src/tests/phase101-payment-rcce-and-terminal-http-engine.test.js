'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { RESPONSE_CATALOGUE } = require('../rcce/rcce.catalogue');
const { runLiveHttpMatrixProbe, formatHttpMatrixTable } = require('../monitoring/http-matrix.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 101 (Payment Command Engine Phase 1) — RCCE Payment Contract Fix & Terminal HTTP 200-504 Verification Engine', () => {
  let app;
  let primaryTenantId;
  let adminToken;
  let devToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const suffix = `${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const adminEmail = `p101-admin-${suffix}@example.com`;
    const adminPass = 'Phase101Strong!Pass2026';

    const regRes = await request(app)
      .post('/api/v1/tenants/register')
      .send({
        institutionName: `Phase 101 Payment Org ${suffix}`,
        institutionType: 'AUTOMOTIVE_DIAGNOSTIC_CENTER',
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        physicalAddress: 'Plot 101 Airport Bypass, Accra',
        gpsLatitude: 5.6037,
        gpsLongitude: -0.187,
        officialEmail: `official-${suffix}@example.com`,
        officialPhone: '+233201112233',
        registrationNumber: `REG-P101-${suffix}`,
        businessLicenseNumber: `LIC-P101-${suffix}`,
        taxIdNumber: `TIN-P101-${suffix}`,
        repFullName: 'Gabriel Appiah',
        repPosition: 'Director',
        repEmail: `rep-${suffix}@example.com`,
        repPhone: '+233201112234',
        administratorName: 'Phase101 Admin',
        administratorEmail: adminEmail,
        administratorPhone: '+233201112235',
        adminPassword: adminPass,
        confirmPassword: adminPass,
        planCode: 'PRO_ENGINEERING',
        billingCycle: 'MONTHLY',
        termsAccepted: true,
        privacyAccepted: true,
        dataProcessingConsent: true
      });
    expect(regRes.status).toBe(201);
    primaryTenantId = regRes.body.tenantId;
    const tenantCode = regRes.body.tenantCode;

    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: config.developer.email,
        password: config.developer.initialPassword,
        deviceFingerprint: 'PHASE101-DEV-FP',
        trustFirstDevice: true
      });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;

    const approveRes = await request(app)
      .post(`/api/v1/dev-control/tenants/${primaryTenantId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ trialDays: 90 });
    expect(approveRes.status).toBe(200);

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ tenantCode, roleCode: 'TENANT_ADMIN', email: adminEmail, password: adminPass });
    expect(loginRes.status).toBe(200);
    adminToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    if (primaryTenantId) {
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM notifications WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM billing_transactions WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM invoices WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM subscription_history WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM subscriptions WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM tenant_locations WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM institutions WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [primaryTenantId]).catch(() => {});
    }
    await query(`DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'PHASE101-DEV-FP'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. RCCE Payment Catalogue & DB rcce_response_catalogue cover all 11 transaction states and checkout/webhook return exact Payment RCCE codes (never REGISTRATION_SUCCESS)', async () => {
    const requiredPaymentCodes = [
      'PAYMENT_INITIATED',
      'PAYMENT_CREATED',
      'PAYMENT_PENDING',
      'PAYMENT_REQUIRES_CUSTOMER_ACTION',
      'PAYMENT_PROCESSING',
      'PAYMENT_UNDER_REVIEW',
      'BANK_REFERENCE_SUBMITTED',
      'PAYMENT_SUCCESSFUL',
      'PAYMENT_PARTIAL_RECORDED',
      'PAYMENT_DUPLICATE_IGNORED',
      'PAYMENT_FAILED',
      'PAYMENT_CANCELLED',
      'PAYMENT_EXPIRED',
      'PAYMENT_REVERSED',
      'PAYMENT_REFUNDED',
      'PAYMENT_AMOUNT_MISMATCH',
      'INVALID_WEBHOOK_SIGNATURE',
      'GATEWAY_UNCONFIGURED'
    ];

    for (const c of requiredPaymentCodes) {
      expect(RESPONSE_CATALOGUE[c]).toBeDefined();
    }

    const catRes = await request(app)
      .get('/api/v1/rcce/catalogue')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(catRes.status).toBe(200);
    const dbCodes = new Set(catRes.body.data.catalogue.map((row) => row.response_code));
    for (const c of requiredPaymentCodes) {
      expect(dbCodes.has(c)).toBe(true);
    }

    // Checkout must emit PAYMENT_INITIATED — NOT REGISTRATION_SUCCESS!
    const chkRes = await request(app)
      .post('/api/v1/tenants/me/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planCode: 'PRO_ENGINEERING', billingCycle: '4_MONTHS' });
    expect(chkRes.status).toBe(201);
    expect(chkRes.body.code).toBe('PAYMENT_INITIATED');
    expect(chkRes.body.code).not.toBe('REGISTRATION_SUCCESS');

    const invoiceId = chkRes.body.invoice.id;

    // Webhook settlement returns PAYMENT_SUCCESSFUL and replay returns PAYMENT_DUPLICATE_IGNORED
    const prevSecret = config.integrations.payments.paystackSecretKey;
    const testSecret = 'sk_test_p101_rcce_payment_verification_secret';
    config.integrations.payments.paystackSecretKey = testSecret;
    try {
      const payload = {
        event: 'charge.success',
        data: { reference: `GBS-P101-${Date.now()}`, status: 'success', metadata: { invoiceId } }
      };
      const rawBody = JSON.stringify(payload);
      const sig = crypto.createHmac('sha512', testSecret).update(rawBody).digest('hex');

      const whOk = await request(app)
        .post('/api/v1/tenants/webhooks/payment')
        .set('x-paystack-signature', sig)
        .set('Content-Type', 'application/json')
        .send(rawBody);
      expect(whOk.status).toBe(200);
      expect(whOk.body.code).toBe('PAYMENT_SUCCESSFUL');

      const whReplay = await request(app)
        .post('/api/v1/tenants/webhooks/payment')
        .set('x-paystack-signature', sig)
        .set('Content-Type', 'application/json')
        .send(rawBody);
      expect(whReplay.status).toBe(200);
      expect(whReplay.body.code).toBe('PAYMENT_DUPLICATE_IGNORED');
      expect(whReplay.body.alreadyProcessed).toBe(true);
    } finally {
      config.integrations.payments.paystackSecretKey = prevSecret;
    }
  });

  test('2. Terminal Request HTTP Status Matrix Engine verifies all 22 HTTP statuses (200 through 504 incl. 402 & 501) and GET /api/v1/health/http-matrix exposes it cleanly', async () => {
    const report = await runLiveHttpMatrixProbe({ useCache: false });
    expect(report.allPassed).toBe(true);
    expect(report.passedChecks).toBe(22);

    const statusSet = new Set(report.results.map((r) => r.actualStatus));
    for (const expectedStatus of [200, 201, 202, 204, 304, 400, 401, 402, 403, 404, 405, 408, 409, 413, 422, 423, 429, 500, 501, 502, 503, 504]) {
      expect(statusSet.has(expectedStatus)).toBe(true);
    }

    const table = formatHttpMatrixTable(report);
    expect(table).toContain('ALL_22_STATUS_CODES_VERIFIED');
    expect(table).toContain('HTTP 501');
    expect(table).toContain('HTTP 402');

    const matrixRes = await request(app).get('/api/v1/health/http-matrix');
    expect(matrixRes.status).toBe(200);
    expect(matrixRes.body.allPassed).toBe(true);
    expect(matrixRes.body.totalChecks).toBe(22);
  });
});
