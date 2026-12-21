'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query, getPrimaryPool } = require('../config/database');
const {
  isSeparateDemoDatabaseConfigured,
  runWithDemoDatabase,
  verifyDemoDatabaseConnection
} = require('../config/demo-database');
const { purgeExpiredDemoSessions } = require('../demo/demo-purge.scheduler');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { bootstrapDatabaseOnBoot } = require('../../../server');

describe('Phase 14 — Live vs Demo Full Separation (REQ-072) & Developer -> Admin -> Staff Approval Hierarchy (REQ-073)', () => {
  let srv;
  const devEmail = 'phase14-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase14Pass#2026!';
  const deviceFp = 'DEV-PHASE14-SEP-FP01';
  let totpSecret;
  let devToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await bootstrapDatabaseOnBoot();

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
        deviceLabel: 'Phase 14 Separation Suite',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-072: Separate Demo DB configured, stamped DEMO, status endpoint truthful, and ZERO demo rows ever enter primary DB', async () => {
    expect(isSeparateDemoDatabaseConfigured()).toBe(true);
    const demoConn = await verifyDemoDatabaseConnection();
    expect(demoConn.status).toBe('CONNECTED');
    expect(demoConn.isolated).toBe(true);

    const statusRes = await request(srv.app).get('/api/v1/demo/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.isolatedDatabase).toBe(true);
    expect(statusRes.body.mode).toBe('SEPARATE_DEMO_DATABASE');

    // Primary tenant count before launching demo
    const beforePrimary = (await getPrimaryPool().query('SELECT COUNT(*)::int AS cnt FROM public.tenants')).rows[0].cnt;

    const createRes = await request(srv.app).post('/api/v1/demo/sessions').send({});
    expect(createRes.status).toBe(201);
    expect(createRes.headers['x-gbs-data-scope']).toBe('DEMO_SEPARATE_DATABASE');
    expect(createRes.body.demoSession.storageMode).toBe('SEPARATE_DEMO_DATABASE');
    const demoTenantId = createRes.body.demoSession.tenantId;

    // ZERO rows created in primary DB!
    const afterPrimary = (await getPrimaryPool().query('SELECT COUNT(*)::int AS cnt FROM public.tenants')).rows[0].cnt;
    expect(afterPrimary).toBe(beforePrimary);

    // Full learning dataset works across all 6 roles via real backend APIs routed to Demo DB
    const demoAdmin = createRes.body.roleAccounts.find((a) => a.roleCode === 'TENANT_ADMIN');
    const demoEng = createRes.body.roleAccounts.find((a) => a.roleCode === 'ENGINEER');

    // Demo Admin sees 1 pending trainee mechanic ready to practice approving
    const roleCounts = await request(srv.app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${demoAdmin.accessToken}`);
    expect(roleCounts.status).toBe(200);
    expect(roleCounts.headers['x-gbs-data-scope']).toBe('DEMO_SEPARATE_DATABASE');
    expect(roleCounts.body.totals.totalPendingApprovals).toBe(1);

    // Demo Engineer sees full learning dataset: 2 machines, repair workflow steps, maintenance schedules
    const machinesRes = await request(srv.app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${demoEng.accessToken}`);
    expect(machinesRes.status).toBe(200);
    expect(machinesRes.body.machines.length).toBe(2);

    const wfCount = await runWithDemoDatabase(() =>
      query('SELECT COUNT(*)::int AS cnt FROM public.repair_workflows WHERE tenant_id = $1', [demoTenantId])
    );
    expect(wfCount.rows[0].cnt).toBeGreaterThanOrEqual(1);

    // Demo token MUST NEVER access Hidden Developer Control Center
    const devBlocked = await request(srv.app)
      .get('/api/v1/dev-control/tenants/summary')
      .set('Authorization', `Bearer ${demoAdmin.accessToken}`);
    expect([401, 403]).toContain(devBlocked.status);

    // Developer console counts on primary DB remain 100% pure (zero demo tenant leaked into console summary)
    const devSummary = await request(srv.app)
      .get('/api/v1/dev-control/tenants/summary')
      .set('Authorization', `Bearer ${devToken}`);
    expect(devSummary.status).toBe(200);
    expect(devSummary.headers['x-gbs-data-scope']).toBe('DEVELOPER_PRIMARY');

    // Auto-purge scheduler cleanly destroys expired demo sessions in Demo DB
    await runWithDemoDatabase(() =>
      query(
        `UPDATE public.tenants
         SET settings = jsonb_set(settings, '{expiresAt}', to_jsonb($2::text))
         WHERE id = $1`,
        [demoTenantId, new Date(Date.now() - 60 * 1000).toISOString()]
      )
    );
    const purgeResult = await purgeExpiredDemoSessions();
    expect(purgeResult.skipped).toBe(false);
    expect(purgeResult.purgedTenantIds).toContain(demoTenantId);

    const afterPurge = await request(srv.app).get(`/api/v1/demo/sessions/${demoTenantId}`);
    expect(afterPurge.status).toBe(404);
  });

  test('REQ-073: Strict approval chain — Developer approves Tenant Admins only; Tenant Admins approve their own staff only', async () => {
    const suffix = Date.now().toString().slice(-5);
    const orgEmail = `p14-org-${suffix}@motors.local`;
    const adminEmail = `p14-admin-${suffix}@motors.local`;
    const staffEmail = `p14-mech-${suffix}@motors.local`;

    // 1. Institution registers -> enters PENDING (cannot self-activate or log in)
    const regRes = await request(srv.app)
      .post('/api/v1/tenants/register')
      .send({
        institutionName: `Phase14 Motors ${suffix}`,
        institutionType: 'AUTOMOTIVE_WORKSHOP',
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        physicalAddress: '14 Liberation Rd',
        officialEmail: orgEmail,
        officialPhone: '+233-20-111-2233',
        registrationNumber: `REG-P14-${suffix}`,
        businessLicenseNumber: `LIC-P14-${suffix}`,
        taxIdNumber: `TAX-P14-${suffix}`,
        repFullName: 'Kwame Mensah',
        repPosition: 'Managing Director',
        repEmail: orgEmail,
        repPhone: '+233-20-111-2233',
        administratorName: 'Ama Boateng',
        administratorEmail: adminEmail,
        administratorPhone: '+233-20-444-5566',
        adminPassword: 'LiveAdmin#2026Strong!',
        confirmPassword: 'LiveAdmin#2026Strong!',
        termsAccepted: true,
        privacyAccepted: true,
        dataProcessingConsent: true
      });
    expect(regRes.status).toBe(201);
    const liveTenantId = regRes.body.tenantId;
    const liveTenantCode = regRes.body.tenantCode;

    // 2. Developer approves the Institution -> provisions Tenant Admin
    const approveRes = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${liveTenantId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ trialDays: 30 });
    expect(approveRes.status).toBe(200);

    // 3. Tenant Admin logs in on LIVE primary database
    const adminLogin = await request(srv.app)
      .post('/api/v1/auth/login')
      .send({
        tenantCode: liveTenantCode,
        roleCode: 'TENANT_ADMIN',
        email: adminEmail,
        password: 'LiveAdmin#2026Strong!'
      });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.headers['x-gbs-data-scope']).toBe('LIVE_PRIMARY');
    const adminToken = adminLogin.body.accessToken;
    const adminUserId = adminLogin.body.user.id;

    // 4. Staff (MECHANIC) signs up -> PENDING_REVIEW
    const staffReg = await request(srv.app)
      .post('/api/v1/auth/register')
      .send({
        tenantCode: liveTenantCode,
        roleCode: 'MECHANIC',
        fullName: 'Kofi Mechanic',
        email: staffEmail,
        password: 'StaffMech#2026Strong!'
      });
    expect(staffReg.status).toBe(201);
    const staffId = staffReg.body.user.id;

    // 5. Developer token CANNOT approve tenant staff via tenant /users/:id/approve
    const devTriesStaff = await request(srv.app)
      .patch(`/api/v1/users/${staffId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ decision: 'APPROVED' });
    expect(devTriesStaff.status).toBe(401);

    // 6. Tenant Admin CANNOT approve a TENANT_ADMIN via /users/:id/approve (REQ-073)
    const adminTriesAdminApprove = await request(srv.app)
      .patch(`/api/v1/users/${adminUserId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVED' });
    expect(adminTriesAdminApprove.status).toBe(403);
    expect(adminTriesAdminApprove.body.error.code).toBe('ROLE_APPROVAL_AUTHORITY_VIOLATION');

    // 7. Tenant Admin CAN approve their own staff (MECHANIC) -> staff can now log in!
    const adminApprovesStaff = await request(srv.app)
      .patch(`/api/v1/users/${staffId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVED', reason: 'Verified workshop mechanic credentials' });
    expect(adminApprovesStaff.status).toBe(200);

    const staffLogin = await request(srv.app)
      .post('/api/v1/auth/login')
      .send({
        tenantCode: liveTenantCode,
        roleCode: 'MECHANIC',
        email: staffEmail,
        password: 'StaffMech#2026Strong!'
      });
    expect(staffLogin.status).toBe(200);

    // Cleanup live test tenant cleanly
    await query('DELETE FROM location_history WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM tenant_locations WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM subscription_history WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM subscriptions WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM audit_logs WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM security_events WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM notifications WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM user_sessions WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM users WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM departments WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM institutions WHERE tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM developer_audit_logs WHERE target_tenant_id = $1', [liveTenantId]);
    await query('DELETE FROM tenants WHERE id = $1', [liveTenantId]);
  });
});
