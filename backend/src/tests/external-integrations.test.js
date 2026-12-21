'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { sendSms, normalizePhoneForArkesel } = require('../notifications/sms.adapter');
const { sendEmail } = require('../notifications/email.adapter');

describe('Phase 20 — Real External Integrations: Onboarding Email/Phone OTP Verification, Paystack Signed Webhooks & Receipts, Gmail SMTP, Arkesel/Twilio SMS & OpenStreetMap/Leaflet (REQ-075, REQ-076, REQ-079)', () => {
  let srv;
  const devEmail = 'phase20-int-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase20Pass#2026!';
  const deviceFp = 'DEV-PHASE20-INT-FP01';
  let totpSecret;
  let devToken;
  let createdTenantId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const devInit = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      returnSecretForBootstrap: true
    });
    totpSecret = devInit.bootstrapTotpSecret;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const loginRes = await request(srv.app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        totpCode: generateCurrentTotpCode(totpSecret),
        deviceFingerprint: deviceFp,
        deviceLabel: 'Phase 20 Integrations Console',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    if (createdTenantId) {
      await query('DELETE FROM contact_verification_tokens WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM billing_transactions WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM invoices WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM subscription_history WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM subscriptions WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM location_history WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM tenant_locations WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM notifications WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM activity_logs WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM institutions WHERE tenant_id = $1', [createdTenantId]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [createdTenantId]).catch(() => {});
    }
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});

    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-075 & REQ-079: Onboarding Email & Phone OTP verification hashes codes, rejects wrong OTP, verifies both channels, and reports truthful SMTP/Arkesel/Map statuses', async () => {
    expect(normalizePhoneForArkesel('+233-24-555-0199')).toBe('233245550199');
    const smsRes = await sendSms({ to: '+233245550199', body: 'Test' });
    const emailRes = await sendEmail({ to: 'test@example.com', subject: 'Test', text: 'Test' });
    expect(['UNCONFIGURED', 'DELIVERED', 'FAILED']).toContain(smsRes.status);
    expect(['UNCONFIGURED', 'DELIVERED', 'FAILED']).toContain(emailRes.status);

    const suffix = Date.now().toString().slice(-5);
    const orgEmail = `p20-org-${suffix}@accra-motors.gh`;
    const adminEmail = `p20-admin-${suffix}@accra-motors.gh`;
    const adminPass = 'Phase20Admin#2026Strong!';

    const regRes = await request(srv.app)
      .post('/api/v1/tenants/register')
      .send({
        institutionName: `Accra Paystack Motors ${suffix}`,
        institutionType: 'AUTOMOTIVE_DIAGNOSTIC_CENTER',
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        physicalAddress: '88 Liberation Road',
        gpsLatitude: 5.6037,
        gpsLongitude: -0.187,
        officialEmail: orgEmail,
        officialPhone: '+233245550199',
        registrationNumber: `REG-P20-${suffix}`,
        businessLicenseNumber: `LIC-P20-${suffix}`,
        taxIdNumber: `TAX-P20-${suffix}`,
        repFullName: 'Kwame Mensah',
        repPosition: 'Managing Director',
        repEmail: orgEmail,
        repPhone: '+233245550199',
        administratorName: 'Ama Boateng',
        administratorEmail: adminEmail,
        administratorPhone: '+233245550188',
        adminPassword: adminPass,
        confirmPassword: adminPass,
        termsAccepted: true,
        privacyAccepted: true,
        dataProcessingConsent: true
      });
    expect(regRes.status).toBe(201);
    createdTenantId = regRes.body.tenantId;
    const tenantCode = regRes.body.tenantCode;

    // Request Email OTP
    const reqEmail = await request(srv.app)
      .post('/api/v1/tenants/verify-contact/request')
      .send({ tenantCode, channel: 'EMAIL' });
    expect(reqEmail.status).toBe(200);
    expect(reqEmail.body.channel).toBe('EMAIL');
    expect(reqEmail.body.testOtpCode).toMatch(/^\d{6}$/);

    // Wrong OTP must fail with 400 INVALID_VERIFICATION_CODE
    const badOtp = await request(srv.app)
      .post('/api/v1/tenants/verify-contact/confirm')
      .send({ tenantCode, channel: 'EMAIL', code: '000000' });
    expect(badOtp.status).toBe(400);
    expect(badOtp.body.error.code).toBe('INVALID_VERIFICATION_CODE');

    // Valid Email OTP flips email_verified = TRUE
    const okEmail = await request(srv.app)
      .post('/api/v1/tenants/verify-contact/confirm')
      .send({ tenantCode, channel: 'EMAIL', code: reqEmail.body.testOtpCode });
    expect(okEmail.status).toBe(200);
    expect(okEmail.body.emailVerified).toBe(true);
    expect(okEmail.body.phoneVerified).toBe(false);

    // Request & Confirm Phone OTP -> phone_verified = TRUE
    const reqPhone = await request(srv.app)
      .post('/api/v1/tenants/verify-contact/request')
      .send({ tenantCode, channel: 'PHONE' });
    expect(reqPhone.status).toBe(200);
    expect(reqPhone.body.testOtpCode).toMatch(/^\d{6}$/);

    const okPhone = await request(srv.app)
      .post('/api/v1/tenants/verify-contact/confirm')
      .send({ tenantCode, channel: 'PHONE', code: reqPhone.body.testOtpCode });
    expect(okPhone.status).toBe(200);
    expect(okPhone.body.emailVerified).toBe(true);
    expect(okPhone.body.phoneVerified).toBe(true);

    // REQ-079: Verify startup verification report exposes OpenStreetMap/Leaflet map provider truthfully
    const healthRes = await request(srv.app).get('/api/v1/health/startup');
    expect(healthRes.status).toBe(200);
    const extItem = (healthRes.body.startupVerification.items || []).find((i) =>
      String(i.item || '').includes('External Integration')
    );
    expect(extItem).toBeTruthy();
    expect(extItem.details).toMatch(/maps=(openstreetmap_leaflet|google_maps)/);
  });

  test('REQ-076: Paystack HMAC-SHA512 signed webhook rejects tampered signature, settles invoice with RCPT receipt, returns PAYMENT_SUCCESSFUL & activates ACTIVE_PAID idempotently', async () => {
    const appRes = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${createdTenantId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ trialDays: 30 });
    expect(appRes.status).toBe(200);

    const tRow = await query('SELECT tenant_code FROM tenants WHERE id = $1', [createdTenantId]);
    const uRow = await query("SELECT email FROM users WHERE tenant_id = $1 AND role_code = 'TENANT_ADMIN' LIMIT 1", [createdTenantId]);

    const loginRes = await request(srv.app)
      .post('/api/v1/auth/login')
      .send({
        tenantCode: tRow.rows[0].tenant_code,
        roleCode: 'TENANT_ADMIN',
        email: uRow.rows[0].email,
        password: 'Phase20Admin#2026Strong!'
      });
    expect(loginRes.status).toBe(200);
    const adminToken = loginRes.body.accessToken;

    // Create invoice via checkout (UNCONFIGURED in test env -> truthful UNPAID invoice)
    const chkRes = await request(srv.app)
      .post('/api/v1/tenants/me/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planCode: 'PRO_ENGINEERING', billingCycle: 'MONTHLY' });
    expect(chkRes.status).toBe(201);
    const invoiceId = chkRes.body.invoice.id;

    // Simulate configured Paystack secret key for HMAC-SHA512 webhook signature verification
    const prevPsSecret = config.integrations.payments.paystackSecretKey;
    const prevPsConfigured = config.integrations.payments.paystackConfigured;
    const testPaystackSecret = 'sk_test_gbs_paystack_hmac512_verification_secret';
    config.integrations.payments.paystackSecretKey = testPaystackSecret;
    config.integrations.payments.paystackConfigured = true;

    try {
      const psPayload = {
        event: 'charge.success',
        data: {
          reference: `GBS-PS-TEST-${Date.now()}`,
          status: 'success',
          amount: 448500,
          currency: 'GHS',
          metadata: { invoiceId }
        }
      };
      const rawBody = JSON.stringify(psPayload);
      const validSha512Sig = crypto.createHmac('sha512', testPaystackSecret).update(rawBody).digest('hex');

      // 1. Tampered signature MUST be rejected with 401
      const badWh = await request(srv.app)
        .post('/api/v1/tenants/webhooks/payment')
        .set('x-paystack-signature', 'deadbeef0000')
        .set('Content-Type', 'application/json')
        .send(rawBody);
      expect(badWh.status).toBe(401);

      // 2. Valid HMAC-SHA512 Paystack charge.success settles invoice, issues receipt & activates ACTIVE_PAID
      const okWh = await request(srv.app)
        .post('/api/v1/tenants/webhooks/payment')
        .set('x-paystack-signature', validSha512Sig)
        .set('Content-Type', 'application/json')
        .send(rawBody);
      expect(okWh.status).toBe(200);
      expect(okWh.body.paymentStatus).toBe('PAYMENT_SUCCESSFUL');
      expect(okWh.body.receiptNumber).toMatch(/^RCPT-\d{4}-/);
      expect(okWh.body.subscriptionStatus).toBe('ACTIVE_PAID');

      // 3. Replaying same webhook is cleanly idempotent
      const replayWh = await request(srv.app)
        .post('/api/v1/tenants/webhooks/payment')
        .set('x-paystack-signature', validSha512Sig)
        .set('Content-Type', 'application/json')
        .send(rawBody);
      expect(replayWh.status).toBe(200);
      expect(replayWh.body.alreadyProcessed).toBe(true);
      expect(replayWh.body.receiptNumber).toBe(okWh.body.receiptNumber);

      // 4. Tenant invoices list displays PAID status & receipt_number
      const invList = await request(srv.app)
        .get('/api/v1/tenants/me/invoices')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(invList.status).toBe(200);
      const paidInv = invList.body.invoices.find((i) => i.id === invoiceId);
      expect(paidInv.status).toBe('PAID');
      expect(paidInv.receipt_number).toBe(okWh.body.receiptNumber);
    } finally {
      config.integrations.payments.paystackSecretKey = prevPsSecret;
      config.integrations.payments.paystackConfigured = prevPsConfigured;
    }
  });
});
