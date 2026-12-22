'use strict';

const request = require('supertest');
const crypto = require('crypto');
const { createApp } = require('../app');
const app = createApp();
const { query, closePool } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { evaluateAllSubscriptionCountdowns, computeCountdown, INITIAL_USAGE_DAYS } = require('../tenants/countdown.engine');
const { settlePaidInvoice } = require('../tenants/billing.service');

describe('Phase 37 (CP-037): UIOE Schema, GBS Product Registry, Templates & 3-Month Auto-Lock / 4-8-12-Lifetime Renewal Policy', () => {
  let devToken;
  const devEmail = 'phase37-dev@gbs-uimdes.local';
  const createdTenantIds = [];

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
      password: 'Phase37DevPassword!99',
      fullName: 'Phase 37 UIOE Auditor',
      silent: true,
      returnSecretForBootstrap: true
    });

    const loginRes = await request(app).post('/api/v1/dev-control/auth/login').send({
      email: devEmail,
      password: 'Phase37DevPassword!99',
      totpCode: generateCurrentTotpCode(devInfo.bootstrapTotpSecret),
      deviceFingerprint: 'DEV-PHASE37-WORKSTATION-01',
      deviceLabel: 'Phase 37 Workstation',
      trustFirstDevice: true
    });
    if (loginRes.status !== 200) {
      throw new Error(`Dev login failed (${loginRes.status}): ${JSON.stringify(loginRes.body)}`);
    }
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    for (const tid of createdTenantIds) {
      await query('DELETE FROM notifications WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM billing_transactions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM invoices WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM subscription_history WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM location_history WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM tenant_locations WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM digital_twins WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM registered_machines WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM departments WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM subscriptions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM institutions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM developer_audit_logs WHERE target_tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tid]).catch(() => {});
    }
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});
    await closePool();
  });

  test('1. Migration 015 creates normalized UIOE tables & seeds 11 categories, 10 official GBS products, and distinct product templates', async () => {
    const catRes = await query('SELECT code FROM institution_categories ORDER BY sort_order ASC');
    expect(catRes.rows.length).toBeGreaterThanOrEqual(11);

    const prodRes = await query('SELECT product_code, availability_status, is_configuration_complete FROM gbs_products');
    const codes = prodRes.rows.map((r) => r.product_code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'GBS_UIMDES',
        'GBS_SCHOOL',
        'GBS_HOSPITAL',
        'GBS_POLICE',
        'GBS_PRISON',
        'GBS_UNIVERSITY',
        'GBS_EXAMINATION',
        'GBS_NSMS',
        'GBS_COMPANY',
        'GBS_FINANCIAL'
      ])
    );

    const tplRes = await query(
      `SELECT t.template_code, p.product_code, v.version_number, v.status,
              (SELECT COUNT(*)::int FROM onboarding_fields f WHERE f.template_version_id = v.id) AS field_count,
              (SELECT array_agg(f.field_key ORDER BY f.field_order) FROM onboarding_fields f WHERE f.template_version_id = v.id) AS field_keys
       FROM onboarding_templates t
       JOIN gbs_products p ON p.id = t.gbs_product_id
       JOIN onboarding_template_versions v ON v.id = t.active_version_id`
    );
    expect(tplRes.rows.length).toBeGreaterThanOrEqual(10);

    const byProd = Object.fromEntries(tplRes.rows.map((r) => [r.product_code, r]));
    // Verify genuinely distinct institution/product fields (NOT renamed school forms)
    expect(byProd.GBS_SCHOOL.field_keys).toEqual(expect.arrayContaining(['school_category', 'academic_structure', 'student_population']));
    expect(byProd.GBS_HOSPITAL.field_keys).toEqual(expect.arrayContaining(['facility_type', 'bed_capacity', 'clinical_departments']));
    expect(byProd.GBS_POLICE.field_keys).toEqual(expect.arrayContaining(['jurisdiction_level', 'command_classification', 'authorization_reference']));
    expect(byProd.GBS_PRISON.field_keys).toEqual(expect.arrayContaining(['facility_classification', 'custodial_capacity', 'supervising_authority']));
    expect(byProd.GBS_COMPANY.field_keys).toEqual(expect.arrayContaining(['business_type', 'employee_count', 'department_list']));

    // Verify renewal policy endpoint exposes 3-month term + 4/8/12-month & Lifetime plans
    const policyRes = await request(app).get('/api/v1/tenants/renewal-policy');
    expect(policyRes.status).toBe(200);
    expect(policyRes.body.renewalPolicy.initialUsageMonths).toBe(3);
    expect(policyRes.body.renewalPolicy.initialUsageDays).toBe(90);
    expect(policyRes.body.renewalPolicy.renewalPlans.map((p) => p.code)).toEqual(['4_MONTHS', '8_MONTHS', '12_MONTHS', 'LIFETIME']);
  });

  test('2. Newly provisioned tenant defaults to 3-month (90-day) usage window, preserves all data & auto-locks on expiry, and unlocks on 4/8/12-month or Lifetime renewal', async () => {
    const suffix = crypto.randomBytes(3).toString('hex');
    const adminEmail = `admin-${suffix}@phase37-test.local`;

    // Register institution
    const regRes = await request(app).post('/api/v1/tenants/register').send({
      institutionName: `Phase37 Motors ${suffix}`,
      institutionType: 'AUTOMOTIVE_DIAGNOSTIC_CENTER',
      country: 'Ghana',
      region: 'Greater Accra',
      city: 'Accra',
      physicalAddress: 'Plot 37 Industrial Road',
      officialEmail: `office-${suffix}@phase37-test.local`,
      officialPhone: '+233200003700',
      registrationNumber: `REG-P37-${suffix}`,
      businessLicenseNumber: `LIC-P37-${suffix}`,
      taxIdNumber: `TIN-P37-${suffix}`,
      repFullName: 'Kwame Mensah',
      repPosition: 'Managing Director',
      repEmail: `rep-${suffix}@phase37-test.local`,
      repPhone: '+233200003701',
      administratorName: 'Ama Boateng',
      administratorEmail: adminEmail,
      administratorPhone: '+233200003702',
      adminPassword: 'StrongTenantPass!37',
      confirmPassword: 'StrongTenantPass!37',
      termsAccepted: true,
      privacyAccepted: true,
      dataProcessingConsent: true,
      planCode: 'PRO_ENGINEERING',
      billingCycle: '4_MONTHS'
    });
    expect(regRes.status).toBe(201);
    const tenantId = regRes.body.tenantId;
    const tenantCode = regRes.body.tenantCode;
    createdTenantIds.push(tenantId);

    // Developer approves WITHOUT explicit trialDays override -> MUST default to 90 days (3 months)
    const approveRes = await request(app)
      .post(`/api/v1/dev-control/tenants/${tenantId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(approveRes.status).toBe(200);
    const prov = approveRes.body.provisioned || approveRes.body;
    const trialMs = new Date(prov.trialEndAt).getTime() - new Date(prov.trialStartAt).getTime();
    const approxDays = Math.round(trialMs / (24 * 60 * 60 * 1000));
    expect(approxDays).toBe(INITIAL_USAGE_DAYS);

    // Tenant admin logs in and creates real operational machine data
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      tenantCode,
      email: adminEmail,
      password: 'StrongTenantPass!37',
      roleCode: 'TENANT_ADMIN'
    });
    expect(loginRes.status).toBe(200);
    const adminToken = loginRes.body.accessToken;

    const genRes = await query('SELECT id FROM machine_generations LIMIT 1');
    expect(genRes.rows.length).toBeGreaterThan(0);

    const machineRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        generationId: genRes.rows[0].id,
        vinOrSerial: `VINP37${suffix.toUpperCase()}`,
        registrationPlate: `GH-${suffix.toUpperCase()}`,
        productionYear: 2025
      });
    expect(machineRes.status).toBe(201);
    const machineId = machineRes.body.machine.id;

    // Simulate Day 0 (3-month term elapsed) and run automated countdown evaluator
    await query("UPDATE subscriptions SET trial_end_at = NOW() - INTERVAL '2 hours' WHERE tenant_id = $1", [tenantId]);
    const evalRes = await evaluateAllSubscriptionCountdowns(new Date());
    expect(evalRes.actions.some((a) => a.tenantId === tenantId && a.action === 'TRANSITIONED_TO_TRIAL_EXPIRED_AND_LOCKED')).toBe(true);

    // Verify tenant is automatically LOCKED while 100% of machine data is preserved in PostgreSQL
    const dbCheck = await query('SELECT status, is_locked, lock_reason FROM tenants WHERE id = $1', [tenantId]);
    expect(dbCheck.rows[0].status).toBe('TRIAL_EXPIRED');
    expect(dbCheck.rows[0].is_locked).toBe(true);
    expect(dbCheck.rows[0].lock_reason).toMatch(/3-month/i);

    const preservedMachine = await query('SELECT id, vin_or_serial FROM registered_machines WHERE id = $1 AND tenant_id = $2', [machineId, tenantId]);
    expect(preservedMachine.rows.length).toBe(1);

    // Operational API MUST be blocked (403 TENANT_ACCESS_RESTRICTED with dataPreserved=true)
    const blockedRes = await request(app).get('/api/v1/machines').set('Authorization', `Bearer ${adminToken}`);
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.error.code).toBe('TENANT_ACCESS_RESTRICTED');
    expect(blockedRes.body.error.dataPreserved).toBe(true);
    expect(blockedRes.body.error.renewalRequired).toBe(true);

    // Locked Tenant Admin CAN still access own subscription & checkout renewal endpoint!
    const subOverview = await request(app).get('/api/v1/tenants/me/subscription').set('Authorization', `Bearer ${adminToken}`);
    expect(subOverview.status).toBe(200);
    expect(subOverview.body.tenant.isLocked).toBe(true);
    expect(subOverview.body.renewalPolicy.renewalPlans.length).toBe(4);

    // Renew with 4_MONTHS plan -> invoice created -> settled -> workspace UNLOCKED with ~120 days & data intact
    const checkout4m = await request(app)
      .post('/api/v1/tenants/me/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planCode: 'PRO_ENGINEERING', billingCycle: '4_MONTHS' });
    expect(checkout4m.status).toBe(201);
    const settle4m = await settlePaidInvoice({
      invoiceId: checkout4m.body.invoice.id,
      externalReference: `REF-4M-${suffix}`,
      provider: 'manual_verified',
      rawGatewayPayload: { verifiedBy: 'phase37-test' }
    });
    expect(settle4m.subscriptionStatus).toBe('ACTIVE_PAID');
    expect(settle4m.billingCycle).toBe('4_MONTHS');
    expect(settle4m.isLifetime).toBe(false);
    const diff4mDays = Math.round((new Date(settle4m.subscriptionEndAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
    expect(diff4mDays).toBeGreaterThanOrEqual(119);
    expect(diff4mDays).toBeLessThanOrEqual(121);

    // Verify unlocked operational API returns preserved machine data cleanly!
    const unlockedMachines = await request(app).get('/api/v1/machines').set('Authorization', `Bearer ${adminToken}`);
    expect(unlockedMachines.status).toBe(200);
    expect(unlockedMachines.body.machines.some((m) => m.id === machineId)).toBe(true);

    // Verify 8_MONTHS (240 days) and 12_MONTHS (365 days) renewal durations
    const checkout8m = await request(app)
      .post('/api/v1/tenants/me/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planCode: 'PRO_ENGINEERING', billingCycle: '8_MONTHS' });
    expect(checkout8m.status).toBe(201);
    const settle8m = await settlePaidInvoice({
      invoiceId: checkout8m.body.invoice.id,
      externalReference: `REF-8M-${suffix}`,
      provider: 'manual_verified'
    });
    const diff8mDays = Math.round((new Date(settle8m.subscriptionEndAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
    expect(diff8mDays).toBeGreaterThanOrEqual(239);
    expect(diff8mDays).toBeLessThanOrEqual(241);

    const checkout12m = await request(app)
      .post('/api/v1/tenants/me/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planCode: 'PRO_ENGINEERING', billingCycle: '12_MONTHS' });
    expect(checkout12m.status).toBe(201);
    const settle12m = await settlePaidInvoice({
      invoiceId: checkout12m.body.invoice.id,
      externalReference: `REF-12M-${suffix}`,
      provider: 'manual_verified'
    });
    const diff12mDays = Math.round((new Date(settle12m.subscriptionEndAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
    expect(diff12mDays).toBeGreaterThanOrEqual(364);
    expect(diff12mDays).toBeLessThanOrEqual(366);

    // Upgrade to LIFETIME -> never expires even 50 years in the future!
    const checkoutLife = await request(app)
      .post('/api/v1/tenants/me/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planCode: 'PRO_ENGINEERING', billingCycle: 'LIFETIME' });
    expect(checkoutLife.status).toBe(201);
    const settleLife = await settlePaidInvoice({
      invoiceId: checkoutLife.body.invoice.id,
      externalReference: `REF-LIFE-${suffix}`,
      provider: 'manual_verified'
    });
    expect(settleLife.isLifetime).toBe(true);
    expect(settleLife.subscriptionEndAt).toBeNull();

    const subRow = (await query('SELECT * FROM subscriptions WHERE tenant_id = $1', [tenantId])).rows[0];
    const futureDate = new Date(Date.now() + 50 * 365 * 24 * 60 * 60 * 1000);
    const lifeCd = computeCountdown(subRow, futureDate);
    expect(lifeCd.isLifetime).toBe(true);
    expect(lifeCd.isExpired).toBe(false);

    await evaluateAllSubscriptionCountdowns(futureDate);
    const lifeTenantCheck = (await query('SELECT status, is_locked FROM tenants WHERE id = $1', [tenantId])).rows[0];
    expect(lifeTenantCheck.status).toBe('ACTIVE_PAID');
    expect(lifeTenantCheck.is_locked).toBe(false);
  });
});
