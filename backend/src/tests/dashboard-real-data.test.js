'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { bootstrapDatabaseOnBoot } = require('../../../server');

describe('Phase 15 — Production Data Activation, Zero-Record Empty States & Live Dashboard Parity (REQ-057, REQ-058, REQ-059)', () => {
  let srv;
  const devEmail = 'phase15-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase15Pass#2026!';
  const deviceFp = 'DEV-PHASE15-REALDATA-FP01';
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
        deviceLabel: 'Phase 15 Real Data Audit Console',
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

  test('REQ-057 & REQ-059: Frontend dashboards contain zero hardcoded mock/dummy arrays and include EmptyState zero-record handling', () => {
    const dashboardsDir = path.resolve(__dirname, '../../../frontend/src/pages/dashboards');
    const devPortalPath = path.resolve(__dirname, '../../../frontend/src/pages/HiddenDeveloperPortal.jsx');
    const emptyStatePath = path.resolve(__dirname, '../../../frontend/src/components/EmptyState.jsx');
    const liveQueryPath = path.resolve(__dirname, '../../../frontend/src/hooks/useLiveQuery.js');

    expect(fs.existsSync(emptyStatePath)).toBe(true);
    expect(fs.existsSync(liveQueryPath)).toBe(true);

    const files = [
      devPortalPath,
      ...fs.readdirSync(dashboardsDir).filter((f) => f.endsWith('.jsx')).map((f) => path.join(dashboardsDir, f))
    ];
    expect(files.length).toBe(7);

    const forbidden = /\b(MOCK_|DUMMY_|SAMPLE_DATA|FAKE_DATA|Lorem ipsum)\b/i;
    for (const filePath of files) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(forbidden.test(src)).toBe(false);
      expect(src).toContain('EmptyState');
    }

    // Confirm Developer Control Center sections use real backend fields (pins, backupType, backup_type)
    const devDir = path.resolve(__dirname, '../../../frontend/src/pages/developer');
    const devSources = [
      fs.readFileSync(devPortalPath, 'utf8'),
      ...fs.readdirSync(devDir).filter((f) => f.endsWith('.jsx')).map((f) => fs.readFileSync(path.join(devDir, f), 'utf8'))
    ].join('\n');
    expect(devSources).toContain('locationsData?.pins');
    expect(devSources).toContain("backupType: 'DATABASE'");
    expect(devSources).toContain('b.backup_type');
    expect(devSources).not.toContain('backupScope');
  });

  test('REQ-058 & REQ-059: Freshly approved tenant starts at truthful 0 records and reflects real registrations/machines immediately across Developer, Admin & Staff APIs', async () => {
    const suffix = Date.now().toString().slice(-5);
    const orgEmail = `p15-real-${suffix}@fleet.local`;
    const adminEmail = `p15-admin-${suffix}@fleet.local`;
    const engEmail = `p15-eng-${suffix}@fleet.local`;

    // 1. Register genuine new organization -> immediately visible in Developer Dashboard
    const regRes = await request(srv.app)
      .post('/api/v1/tenants/register')
      .send({
        institutionName: `Kumasi Real Motors ${suffix}`,
        institutionType: 'FLEET_OPERATOR',
        country: 'Ghana',
        region: 'Ashanti',
        city: 'Kumasi',
        physicalAddress: '45 Harper Road',
        officialEmail: orgEmail,
        officialPhone: '+233-32-200-1122',
        registrationNumber: `REG-P15-${suffix}`,
        businessLicenseNumber: `LIC-P15-${suffix}`,
        taxIdNumber: `TAX-P15-${suffix}`,
        repFullName: 'Yaw Osei',
        repPosition: 'Fleet Director',
        repEmail: orgEmail,
        repPhone: '+233-32-200-1122',
        administratorName: 'Abena Adjei',
        administratorEmail: adminEmail,
        administratorPhone: '+233-32-200-3344',
        adminPassword: 'RealAdmin#2026Strong!',
        confirmPassword: 'RealAdmin#2026Strong!',
        termsAccepted: true,
        privacyAccepted: true,
        dataProcessingConsent: true
      });
    expect(regRes.status).toBe(201);
    const tenantId = regRes.body.tenantId;
    const tenantCode = regRes.body.tenantCode;

    // Developer sees new org immediately in live /tenants list
    const devTenants = await request(srv.app)
      .get('/api/v1/dev-control/tenants')
      .set('Authorization', `Bearer ${devToken}`);
    expect(devTenants.status).toBe(200);
    expect(devTenants.body.tenants.some((t) => t.id === tenantId && t.status === 'PENDING')).toBe(true);

    // 2. Developer approves -> Admin logs in -> Empty organization truthfully shows 0 machines, 0 faults, 0 reports, 1 admin / 0 staff
    const approve = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${tenantId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ trialDays: 30 });
    expect(approve.status).toBe(200);

    const adminLogin = await request(srv.app)
      .post('/api/v1/auth/login')
      .send({ tenantCode, roleCode: 'TENANT_ADMIN', email: adminEmail, password: 'RealAdmin#2026Strong!' });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.accessToken;

    const [emptyMachines, emptyReports, emptyInvoices, initCounts] = await Promise.all([
      request(srv.app).get('/api/v1/machines').set('Authorization', `Bearer ${adminToken}`),
      request(srv.app).get('/api/v1/reports').set('Authorization', `Bearer ${adminToken}`),
      request(srv.app).get('/api/v1/tenants/me/invoices').set('Authorization', `Bearer ${adminToken}`),
      request(srv.app).get('/api/v1/users/role-counts').set('Authorization', `Bearer ${adminToken}`)
    ]);

    expect(emptyMachines.status).toBe(200);
    expect(emptyMachines.body.machines).toEqual([]);
    expect(emptyReports.status).toBe(200);
    expect(emptyReports.body.reports).toEqual([]);
    expect(emptyInvoices.status).toBe(200);
    expect(emptyInvoices.body.invoices).toEqual([]);
    expect(initCounts.status).toBe(200);
    expect(initCounts.body.totals.totalRegisteredUsers).toBe(1);
    expect(initCounts.body.totals.totalPendingApprovals).toBe(0);

    // 3. New staff registers -> Admin counts immediately reflect 2 total, 1 pending
    const engReg = await request(srv.app)
      .post('/api/v1/auth/register')
      .send({
        tenantCode,
        roleCode: 'ENGINEER',
        fullName: 'Nana Engineer',
        email: engEmail,
        password: 'RealEng#2026Strong!'
      });
    expect(engReg.status).toBe(201);

    const updatedCounts = await request(srv.app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(updatedCounts.body.totals.totalRegisteredUsers).toBe(2);
    expect(updatedCounts.body.totals.totalPendingApprovals).toBe(1);

    // 4. Register a real machine -> Engineer (after approval) sees exact 1 real machine
    await request(srv.app)
      .patch(`/api/v1/users/${engReg.body.user.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVED' });

    const catalogRes = await request(srv.app).get('/api/v1/machines/catalog').set('Authorization', `Bearer ${adminToken}`);
    const gen = catalogRes.body.generations[0];
    const regMach = await request(srv.app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        generationId: gen.id,
        vinOrSerial: `REAL-P15-VIN-${suffix}`,
        productionYear: Math.max(gen.year_start, 2023)
      });
    expect(regMach.status).toBe(201);

    const engLogin = await request(srv.app)
      .post('/api/v1/auth/login')
      .send({ tenantCode, roleCode: 'ENGINEER', email: engEmail, password: 'RealEng#2026Strong!' });
    const engMachines = await request(srv.app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${engLogin.body.accessToken}`);
    expect(engMachines.status).toBe(200);
    expect(engMachines.body.machines).toHaveLength(1);
    expect(engMachines.body.machines[0].vin_or_serial).toBe(`REAL-P15-VIN-${suffix}`);

    // Cleanup test tenant cleanly
    await query('DELETE FROM activity_logs WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM digital_twins WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM registered_machines WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM location_history WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM tenant_locations WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM subscription_history WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM subscriptions WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM audit_logs WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM security_events WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM notifications WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM user_sessions WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM users WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM departments WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM institutions WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM developer_audit_logs WHERE target_tenant_id = $1', [tenantId]);
    await query('DELETE FROM tenants WHERE id = $1', [tenantId]);
  });
});
