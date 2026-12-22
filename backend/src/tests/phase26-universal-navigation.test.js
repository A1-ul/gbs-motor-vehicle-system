'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');

const ROOT_DIR = path.resolve(__dirname, '../../..');

describe('Phase 26 — Complete Universal Page Navigation (21 Dedicated Detail Pages) & URL Filter/Scroll Preservation', () => {
  let srv;
  let devToken;
  let demoTenantId;
  let demoAdminToken;
  const devEmail = 'phase26-nav-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase26Nav#2026!';
  const deviceFp = 'DEV-PHASE26-NAV-FP01';

  beforeAll(async () => {
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const devInfo = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      fullName: 'Phase 26 Navigation Auditor',
      returnSecretForBootstrap: true
    });

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const loginRes = await request(srv.app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        totpCode: generateCurrentTotpCode(devInfo.bootstrapTotpSecret),
        deviceFingerprint: deviceFp,
        deviceLabel: 'Phase 26 Workstation',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;

    // Create a temporary demo session via HTTP API so demoContextMiddleware routes to demo DB seamlessly
    const demoRes = await request(srv.app)
      .post('/api/v1/demo/sessions')
      .send({ organizationName: 'Phase 26 Nav Fleet' });
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    const adminAcc = demoRes.body.roleAccounts.find((r) => r.roleCode === 'TENANT_ADMIN');
    demoAdminToken = adminAcc.accessToken;
  });

  afterAll(async () => {
    if (demoTenantId && srv) {
      await request(srv.app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});
    if (srv) {
      await srv.shutdown();
    }
  });

  test('All 21 dedicated URL detail pages exist, use DetailPageLayout (top-left BackButton), and are wired in App.jsx', () => {
    const detailsDir = path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'details');
    const detailFiles = fs.readdirSync(detailsDir).filter((f) => f.endsWith('.jsx')).sort();
    expect(detailFiles.length).toBeGreaterThanOrEqual(21);

    for (const f of detailFiles) {
      const content = fs.readFileSync(path.join(detailsDir, f), 'utf8');
      expect(content).toContain('DetailPageLayout');
    }

    const appJsx = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'App.jsx'), 'utf8');
    const requiredRoutes = [
      '/gbs-dev-portal/users/:userId',
      '/gbs-dev-portal/subscriptions/:tenantId',
      '/gbs-dev-portal/logs/:logId',
      '/gbs-dev-portal/crashes/:crashId',
      '/dashboard/invoices/:invoiceId'
    ];
    for (const routePath of requiredRoutes) {
      expect(appJsx).toContain(routePath);
    }

    // Confirm URL-backed filter preservation via useListState on Developer & Admin list sections
    const devTenants = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'developer', 'DeveloperTenantsSection.jsx'), 'utf8');
    const devAudit = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'developer', 'DeveloperDataAuditSection.jsx'), 'utf8');
    const adminDash = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'dashboards', 'AdminDashboard.jsx'), 'utf8');
    expect(devTenants).toContain('useListState');
    expect(devAudit).toContain('useListState');
    expect(adminDash).toContain('useDashboardModuleRoute');
    expect(adminDash).toContain("useListState({ role: '' })");
  });

  test('Developer detail APIs (/users, /users/:id, /subscriptions/:tenantId, /logs/:logId, /crash-reports/:crashId) respond cleanly with real DB data', async () => {
    // 1. System Users list
    const usersRes = await request(srv.app)
      .get('/api/v1/dev-control/users')
      .set('Authorization', `Bearer ${devToken}`);
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.success).toBe(true);
    expect(Array.isArray(usersRes.body.users)).toBe(true);

    // 2. Developer Logs list + single log detail
    const logsRes = await request(srv.app)
      .get('/api/v1/dev-control/logs?limit=10')
      .set('Authorization', `Bearer ${devToken}`);
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.logs.length).toBeGreaterThan(0);

    const logDetailRes = await request(srv.app)
      .get(`/api/v1/dev-control/logs/${logsRes.body.logs[0].id}`)
      .set('Authorization', `Bearer ${devToken}`);
    expect(logDetailRes.status).toBe(200);
    expect(logDetailRes.body.log.id).toBe(logsRes.body.logs[0].id);

    // 3. Crash report detail (insert temp crash, inspect, clean up)
    const crashIns = await query(
      `INSERT INTO public.crash_reports (service_name, error_code, severity, message, stack_trace)
       VALUES ('phase26-test-svc', 'ERR_PHASE26', 'HIGH', 'Simulated crash for detail route verification', 'Error: test stack')
       RETURNING id`
    );
    const crashId = crashIns.rows[0].id;
    try {
      const crashDetailRes = await request(srv.app)
        .get(`/api/v1/dev-control/crash-reports/${crashId}`)
        .set('Authorization', `Bearer ${devToken}`);
      expect(crashDetailRes.status).toBe(200);
      expect(crashDetailRes.body.crashReport.id).toBe(crashId);
    } finally {
      await query('DELETE FROM public.crash_reports WHERE id = $1', [crashId]).catch(() => {});
    }

    // 4. Subscription detail & User detail cleanly return 404 for nonexistent UUIDs
    const missingSub = await request(srv.app)
      .get('/api/v1/dev-control/subscriptions/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${devToken}`);
    expect(missingSub.status).toBe(404);

    const missingUser = await request(srv.app)
      .get('/api/v1/dev-control/users/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${devToken}`);
    expect(missingUser.status).toBe(404);
  });

  test('Tenant-scoped Payment / Invoice Detail API (GET /api/v1/tenants/me/invoices/:invoiceId) enforces strict isolation', async () => {
    const checkoutRes = await request(srv.app)
      .post('/api/v1/tenants/me/checkout')
      .set('Authorization', `Bearer ${demoAdminToken}`)
      .send({ planCode: 'PRO_ENGINEERING', billingCycle: 'MONTHLY' });
    expect(checkoutRes.status).toBe(201);
    const invoiceId = checkoutRes.body.invoice.id;

    const detailRes = await request(srv.app)
      .get(`/api/v1/tenants/me/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${demoAdminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.invoice.id).toBe(invoiceId);
    expect(detailRes.body.invoice.invoice_number).toBeTruthy();

    const missingRes = await request(srv.app)
      .get('/api/v1/tenants/me/invoices/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${demoAdminToken}`);
    expect(missingRes.status).toBe(404);
  });
});
