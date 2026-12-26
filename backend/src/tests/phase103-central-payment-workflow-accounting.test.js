'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 103 (Payment Command Engine Phase 3) — Central Multi-Channel Payment Workflow, Atomic Accounting, Receipts & Reporting', () => {
  let app;
  let primaryTenantId;
  let adminToken;
  let devToken;
  let workshopInvoiceId;
  let gbsSubInvoiceId;
  let firstTxRef;
  let firstTxId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const suffix = `${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const adminEmail = `p103-admin-${suffix}@example.com`;
    const adminPass = `P103!${crypto.randomBytes(6).toString('hex')}Aa1`;

    const regRes = await request(app)
      .post('/api/v1/tenants/register')
      .send({
        institutionName: `Phase 103 Payment Hub ${suffix}`,
        institutionType: 'AUTOMOTIVE_DIAGNOSTIC_CENTER',
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        physicalAddress: 'Plot 103 Liberation Road, Accra',
        gpsLatitude: 5.6037,
        gpsLongitude: -0.187,
        officialEmail: `official-p103-${suffix}@example.com`,
        officialPhone: '+233201113344',
        registrationNumber: `REG-P103-${suffix}`,
        businessLicenseNumber: `LIC-P103-${suffix}`,
        taxIdNumber: `TIN-P103-${suffix}`,
        repFullName: 'Kwame Mensah',
        repPosition: 'Managing Director',
        repEmail: `rep-p103-${suffix}@example.com`,
        repPhone: '+233201113345',
        administratorName: 'Phase103 Admin',
        administratorEmail: adminEmail,
        administratorPhone: '+233201113346',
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
        deviceFingerprint: 'PHASE103-DEV-FP',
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
      await query('DELETE FROM payment_webhook_deliveries WHERE payment_reference IN (SELECT payment_reference FROM payment_transactions_ledger WHERE tenant_id = $1)', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM bank_payment_submissions WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM payment_transactions_ledger WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM payment_invoices WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
      await query('DELETE FROM rcce_domain_events WHERE tenant_id = $1', [primaryTenantId]).catch(() => {});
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
    await query(`DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'PHASE103-DEV-FP'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Channels, Invoices, Zero-PIN/CVV Guard, Ghana MoMo validation, Idempotent Initiation & Receipt Blocking prior to settlement', async () => {
    const chRes = await request(app)
      .get('/api/v1/payments/channels')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(chRes.status).toBe(200);
    expect(chRes.body.companyAgentMomo.number).toBe('0554594193');
    expect(chRes.body.companyAgentMomo.accountName).toBe('Gabriel Kubi Osei-Appiah');
    expect(chRes.body.providers.length).toBe(9);
    expect(chRes.body.transactionStates.length).toBe(11);

    // Create Workshop Service invoice (GHS 500.00, partial allowed)
    const inv1 = await request(app)
      .post('/api/v1/payments/invoices')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channelType: 'WORKSHOP_SERVICE',
        serviceCategory: 'DIAGNOSTIC_SCAN',
        description: 'Full ECU & Heavy-Duty Hydraulic Diagnostic Service',
        totalAmount: 500,
        currency: 'GHS',
        allowPartialPayment: true
      });
    expect(inv1.status).toBe(201);
    expect(inv1.body.code).toBe('PAYMENT_CREATED');
    expect(Number(inv1.body.invoice.outstanding_balance)).toBe(500);
    workshopInvoiceId = inv1.body.invoice.id;

    // Create GBS Subscription invoice (GHS 250.00 -> Agent MoMo 0554594193)
    const inv2 = await request(app)
      .post('/api/v1/payments/invoices')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        channelType: 'GBS_SUBSCRIPTION',
        serviceCategory: 'RENEWAL_PLAN',
        description: '4-Month GBS Enterprise Subscription Renewal',
        totalAmount: 250,
        currency: 'GHS',
        allowPartialPayment: false
      });
    expect(inv2.status).toBe(201);
    expect(inv2.body.invoice.destination_account).toBe('0554594193');
    expect(inv2.body.invoice.destination_name).toBe('Gabriel Kubi Osei-Appiah');
    gbsSubInvoiceId = inv2.body.invoice.id;

    // Block forbidden PIN / CVV fields before Zod strips them
    const pinAttempt = await request(app)
      .post('/api/v1/payments/initiate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        invoiceId: workshopInvoiceId,
        providerCode: 'MTN_MOMO',
        paymentMethod: 'MTN_MOMO',
        amount: 200,
        customerMomoNumber: '0551234567',
        momoPin: '1234'
      });
    expect(pinAttempt.status).toBe(400);
    expect(pinAttempt.body.code).toBe('PAYMENT_SENSITIVE_FIELD_FORBIDDEN');

    // Block mismatched Ghana prefix (020 is Telecel, not MTN)
    const badPrefix = await request(app)
      .post('/api/v1/payments/initiate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        invoiceId: workshopInvoiceId,
        providerCode: 'MTN_MOMO',
        paymentMethod: 'MTN_MOMO',
        amount: 200,
        customerMomoNumber: '0201234567'
      });
    expect(badPrefix.status).toBe(400);
    expect(badPrefix.body.code).toBe('INVALID_GHANA_MOMO_NUMBER');

    // Valid partial initiation (GHS 200.00 of 500.00) with idempotency key
    const idemKey = `IDEM-P103-${Date.now()}`;
    const initRes = await request(app)
      .post('/api/v1/payments/initiate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        invoiceId: workshopInvoiceId,
        providerCode: 'MTN_MOMO',
        paymentMethod: 'MTN_MOMO',
        amount: 200,
        customerMomoNumber: '+233551234567',
        idempotencyKey: idemKey,
        appUnavailable: true
      });
    expect(initRes.status).toBe(201);
    expect(initRes.body.code).toBe('PAYMENT_INITIATED');
    expect(initRes.body.transaction.transaction_status).toBe('REQUIRES_CUSTOMER_ACTION');
    expect(initRes.body.transaction.transaction_status).not.toBe('SUCCESSFUL');
    firstTxRef = initRes.body.transaction.payment_reference;
    firstTxId = initRes.body.transaction.id;

    // Duplicate initiation with same idempotencyKey returns PAYMENT_DUPLICATE_IGNORED without creating duplicate row
    const replayRes = await request(app)
      .post('/api/v1/payments/initiate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        invoiceId: workshopInvoiceId,
        providerCode: 'MTN_MOMO',
        paymentMethod: 'MTN_MOMO',
        amount: 200,
        customerMomoNumber: '0551234567',
        idempotencyKey: idemKey
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.code).toBe('PAYMENT_DUPLICATE_IGNORED');
    expect(replayRes.body.idempotentReplay).toBe(true);
    expect(replayRes.body.transaction.id).toBe(firstTxId);

    // Receipt MUST be blocked before authoritative settlement
    const prematureReceipt = await request(app)
      .get(`/api/v1/payments/transactions/${firstTxRef}/receipt.pdf`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(prematureReceipt.status).toBe(402);
    expect(prematureReceipt.body.code).toBe('PAYSTACK_PAYMENT_NOT_CONFIRMED');
  });

  test('2. Signed Webhook Verification, Tamper Blocking, Atomic Partial Settlement, Replay Idempotency & Official PDF Receipt', async () => {
    const prevWebhookSecret = config.integrations.payments.webhookSecret;
    const secret = config.integrations.payments.paystackSecretKey || prevWebhookSecret || crypto.randomBytes(24).toString('hex');
    config.integrations.payments.webhookSecret = secret;
    try {
    // 1. Forged signature rejected with 401 INVALID_WEBHOOK_SIGNATURE
    const forgedRes = await request(app)
      .post('/api/v1/payments/webhooks/PAYSTACK')
      .set('x-paystack-signature', '0000deadbeef')
      .send({ event: 'charge.success', data: { reference: firstTxRef, amount: 20000, currency: 'GHS', status: 'success' } });
    expect(forgedRes.status).toBe(401);
    expect(forgedRes.body.code).toBe('INVALID_WEBHOOK_SIGNATURE');

    // 2. Signed payload with tampered amount (GHS 100.00 instead of 200.00) rejected with 422 PAYMENT_AMOUNT_MISMATCH
    const tamperedBody = JSON.stringify({
      event: 'charge.success',
      data: { id: 'ps_tamper_1', reference: firstTxRef, amount: 10000, currency: 'GHS', status: 'success' }
    });
    const tamperedSig = crypto.createHmac('sha512', secret).update(tamperedBody).digest('hex');
    const tamperRes = await request(app)
      .post('/api/v1/payments/webhooks/PAYSTACK')
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', tamperedSig)
      .send(tamperedBody);
    expect(tamperRes.status).toBe(422);
    expect(tamperRes.body.code).toBe('PAYMENT_AMOUNT_MISMATCH');

    // 3. Valid signed webhook settles GHS 200.00 partial payment atomically
    const validBody = JSON.stringify({
      event: 'charge.success',
      data: { id: 'ps_valid_200', reference: firstTxRef, amount: 20000, currency: 'GHS', status: 'success' }
    });
    const validSig = crypto.createHmac('sha512', secret).update(validBody).digest('hex');
    const settleRes = await request(app)
      .post('/api/v1/payments/webhooks/PAYSTACK')
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', validSig)
      .send(validBody);
    expect(settleRes.status).toBe(200);
    expect(settleRes.body.code).toBe('PAYMENT_PARTIAL_RECORDED');
    expect(settleRes.body.transaction.transaction_status).toBe('SUCCESSFUL');
    expect(settleRes.body.transaction.receipt_number).toMatch(/^RCPT-PAY-/);
    expect(Number(settleRes.body.invoice.paid_amount)).toBe(200);
    expect(Number(settleRes.body.invoice.outstanding_balance)).toBe(300);
    expect(settleRes.body.invoice.invoice_status).toBe('PARTIALLY_PAID');

    // 4. Duplicate webhook replay returns PAYMENT_DUPLICATE_IGNORED and NEVER double-credits
    const dupRes = await request(app)
      .post('/api/v1/payments/webhooks/PAYSTACK')
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', validSig)
      .send(validBody);
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.code).toBe('PAYMENT_DUPLICATE_IGNORED');
    expect(dupRes.body.duplicateIgnored).toBe(true);
    expect(Number(dupRes.body.invoice.paid_amount)).toBe(200);

    // 5. Download genuine PDF receipt now that payment is SUCCESSFUL
    const pdfRes = await request(app)
      .get(`/api/v1/payments/transactions/${firstTxRef}/receipt.pdf`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.slice(0, 5).toString('utf8')).toBe('%PDF-');
    } finally {
      config.integrations.payments.webhookSecret = prevWebhookSecret;
    }
  });

  test('3. Cancel, Retry, Bank Transfer Verification, Strict GBS Subscription Authority Separation, Refund & Financial Reports', async () => {
    // Initiate remaining GHS 300.00 -> cancel -> retry cleanly -> submit Bank Transfer reference -> verify
    const init2 = await request(app)
      .post('/api/v1/payments/initiate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        invoiceId: workshopInvoiceId,
        providerCode: 'BANK_TRANSFER',
        paymentMethod: 'BANK_TRANSFER',
        amount: 300
      });
    expect(init2.status).toBe(201);
    const tx2Id = init2.body.transaction.id;

    const cancelRes = await request(app)
      .post(`/api/v1/payments/transactions/${tx2Id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Customer switched bank branch' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.code).toBe('PAYMENT_CANCELLED');
    expect(cancelRes.body.transaction.transaction_status).toBe('CANCELLED');

    const retryRes = await request(app)
      .post(`/api/v1/payments/transactions/${tx2Id}/retry`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ providerCode: 'BANK_TRANSFER', paymentMethod: 'BANK_TRANSFER' });
    expect(retryRes.status).toBe(201);
    const tx3Id = retryRes.body.transaction.id;

    const bankSub = await request(app)
      .post('/api/v1/payments/bank-submissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        transactionId: tx3Id,
        channelKind: 'BANK_TRANSFER',
        institutionOrNetwork: 'GCB Bank Ghana',
        payerReference: 'GCB-FT-20261226-00991',
        submittedAmount: 300,
        proofNotes: 'Counter transfer slip verified'
      });
    expect(bankSub.status).toBe(202);
    expect(bankSub.body.code).toBe('BANK_REFERENCE_SUBMITTED');
    expect(bankSub.body.transaction.transaction_status).toBe('UNDER_REVIEW');

    // Tenant Admin verifies WORKSHOP_SERVICE bank submission -> invoice fully PAID
    const verifyWorkshop = await request(app)
      .post(`/api/v1/payments/bank-submissions/${bankSub.body.submission.id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'VERIFIED', reviewNotes: 'Confirmed on GCB bank statement' });
    expect(verifyWorkshop.status).toBe(200);
    expect(verifyWorkshop.body.code).toBe('PAYMENT_SUCCESSFUL');
    expect(Number(verifyWorkshop.body.invoice.paid_amount)).toBe(500);
    expect(Number(verifyWorkshop.body.invoice.outstanding_balance)).toBe(0);
    expect(verifyWorkshop.body.invoice.invoice_status).toBe('PAID');

    // GBS_SUBSCRIPTION via Company Agent MoMo 0554594193 -> Tenant Admin CANNOT self-approve!
    const subInit = await request(app)
      .post('/api/v1/payments/initiate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        invoiceId: gbsSubInvoiceId,
        providerCode: 'MTN_MOMO',
        paymentMethod: 'MTN_MOMO',
        customerMomoNumber: '0554594193'
      });
    expect(subInit.status).toBe(201);

    const agentSub = await request(app)
      .post('/api/v1/payments/bank-submissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        transactionId: subInit.body.transaction.id,
        channelKind: 'MOMO_AGENT_TRANSFER',
        institutionOrNetwork: 'MTN MoMo Agent 0554594193',
        payerReference: 'MTN-TX-77889911',
        submittedAmount: 250,
        proofNotes: 'Paid to Gabriel Kubi Osei-Appiah (0554594193)'
      });
    expect(agentSub.status).toBe(202);

    const selfApproveAttempt = await request(app)
      .post(`/api/v1/payments/bank-submissions/${agentSub.body.submission.id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'VERIFIED', reviewNotes: 'Trying self-approval' });
    expect(selfApproveAttempt.status).toBe(403);
    expect(selfApproveAttempt.body.code).toBe('FORBIDDEN_ROLE');

    // Hidden Developer approves GBS_SUBSCRIPTION submission cleanly
    const devApproveSub = await request(app)
      .post(`/api/v1/payments/developer/bank-submissions/${agentSub.body.submission.id}/review`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ decision: 'VERIFIED', reviewNotes: 'Confirmed received on 0554594193' });
    expect(devApproveSub.status).toBe(200);
    expect(devApproveSub.body.code).toBe('PAYMENT_SUCCESSFUL');
    expect(devApproveSub.body.invoice.invoice_status).toBe('PAID');

    // Refund first GHS 200.00 workshop payment -> invoice drops back to PARTIALLY_PAID (paid 300, outstanding 200)
    const refundRes = await request(app)
      .post(`/api/v1/payments/transactions/${firstTxId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Diagnostic discount credit adjustment approved' });
    expect(refundRes.status).toBe(200);
    expect(refundRes.body.code).toBe('PAYMENT_REFUNDED');
    expect(refundRes.body.transaction.transaction_status).toBe('REFUNDED');
    expect(Number(refundRes.body.invoice.paid_amount)).toBe(300);
    expect(Number(refundRes.body.invoice.outstanding_balance)).toBe(200);
    expect(refundRes.body.invoice.invoice_status).toBe('PARTIALLY_PAID');

    // Tenant Finance Report Summary + CSV Export + Developer Platform Overview
    const reportRes = await request(app)
      .get('/api/v1/payments/reports/summary')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reportRes.status).toBe(200);
    expect(Number(reportRes.body.report.invoices.total_invoices)).toBe(2);
    expect(Number(reportRes.body.report.invoices.total_invoiced)).toBe(750);
    expect(Number(reportRes.body.report.invoices.total_collected)).toBe(550);

    const csvRes = await request(app)
      .get('/api/v1/payments/reports/export')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('Payment Reference');
    expect(csvRes.text).toContain(firstTxRef);

    const devOverview = await request(app)
      .get('/api/v1/payments/developer/overview')
      .set('Authorization', `Bearer ${devToken}`);
    expect(devOverview.status).toBe(200);
    expect(devOverview.body.summary.scope).toBe('PLATFORM_DEVELOPER_GLOBAL');
    expect(devOverview.body.channels.companyAgentMomo.number).toBe('0554594193');
    expect(Array.isArray(devOverview.body.recentWebhooks)).toBe(true);
  });
});
