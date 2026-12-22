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

describe('Phase 17 — Universal Page Navigation, Dedicated Detail Pages & Top-Left Back Button (REQ-065, REQ-066, REQ-067, REQ-068, REQ-078)', () => {
  let srv;
  const devEmail = 'phase17-nav-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase17Pass#2026!';
  const deviceFp = 'DEV-PHASE17-NAV-FP01';
  let totpSecret;
  let devToken;
  let createdTenantIds = [];
  let createdBackupIds = [];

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
        deviceLabel: 'Phase 17 Navigation Test Console',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    for (const bkId of createdBackupIds) {
      await query('DELETE FROM recovery_validations WHERE backup_id = $1', [bkId]).catch(() => {});
      await query('DELETE FROM restore_operations WHERE backup_id = $1', [bkId]).catch(() => {});
      await query('DELETE FROM backup_archives WHERE backup_id = $1', [bkId]).catch(() => {});
      await query('DELETE FROM backup_records WHERE id = $1', [bkId]).catch(() => {});
    }
    for (const tId of createdTenantIds) {
      await query('DELETE FROM engine_health_assessments WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM detected_faults WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM scan_subsystem_results WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM diagnostic_scans WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM digital_twins WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM registered_machines WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM notifications WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM activity_logs WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [tId]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tId]).catch(() => {});
    }
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});

    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-065, REQ-066, REQ-067, REQ-068, REQ-078: All 14 dedicated detail routes, BackButton, DetailPageLayout & useListState are wired consistently', () => {
    const frontendSrc = path.resolve(__dirname, '../../../frontend/src');
    const appSrc = fs.readFileSync(path.join(frontendSrc, 'App.jsx'), 'utf8');
    const backBtnSrc = fs.readFileSync(path.join(frontendSrc, 'components/BackButton.jsx'), 'utf8');
    const detailLayoutSrc = fs.readFileSync(path.join(frontendSrc, 'layouts/DetailPageLayout.jsx'), 'utf8');
    const listStateSrc = fs.readFileSync(path.join(frontendSrc, 'hooks/useListState.js'), 'utf8');
    const appShellSrc = fs.readFileSync(path.join(frontendSrc, 'components/AppShell.jsx'), 'utf8');

    // BackButton supports location.state.from -> navigate(-1) -> safe fallbackTo
    expect(backBtnSrc).toContain('location.state.from');
    expect(backBtnSrc).toContain('navigate(-1)');
    expect(backBtnSrc).toContain('fallbackTo');

    // DetailPageLayout renders top-left BackButton, breadcrumbs, scroll-to-top, and Operating Guide
    expect(detailLayoutSrc).toContain('<BackButton');
    expect(detailLayoutSrc).toContain('/dashboard/guides');
    expect(detailLayoutSrc).toContain('window.scrollTo');

    // useListState persists URL params and scroll position
    expect(listStateSrc).toContain('useSearchParams');
    expect(listStateSrc).toContain('sessionStorage');

    // AppShell provides consistent Operating Guide, Notifications link, and Scroll-to-Top
    expect(appShellSrc).toContain('/dashboard/guides');
    expect(appShellSrc).toContain('/dashboard/notifications');
    expect(appShellSrc).toContain('window.scrollTo');

    // All 14 dedicated URL routes exist in App.jsx
    const expectedRoutes = [
      '/dashboard/users/:userId',
      '/dashboard/machines/:machineId',
      '/dashboard/faults/:faultId',
      '/dashboard/reports/:reportId',
      '/dashboard/notifications',
      '/dashboard/subscription',
      '/dashboard/audit',
      '/dashboard/consultations/:consultationId',
      '/dashboard/migrations/:jobId',
      '/dashboard/guides',
      '/dashboard/knowledge/:docId',
      '/dashboard/ai-diagnostics/:analysisId',
      '/gbs-dev-portal/tenants/:tenantId',
      '/gbs-dev-portal/backups/:backupId',
      '/gbs-dev-portal/logs',
      '/gbs-dev-portal/data-audit'
    ];
    for (const route of expectedRoutes) {
      expect(appSrc).toContain(`path="${route}"`);
    }
    expect(appSrc).toContain('ProtectedDeveloperRoute');

    // Every single one of the 14 detail pages uses DetailPageLayout (ensuring top-left Back button on all)
    const detailsDir = path.join(frontendSrc, 'pages/details');
    const detailFiles = fs.readdirSync(detailsDir).filter((f) => f.endsWith('.jsx'));
    expect(detailFiles.length).toBeGreaterThanOrEqual(16);
    for (const f of detailFiles) {
      const content = fs.readFileSync(path.join(detailsDir, f), 'utf8');
      expect(content).toContain('DetailPageLayout');
    }

    // All 6 tenant dashboards use dedicated URL module routing (useDashboardModuleRoute) while HiddenDeveloperPortal keeps useListState untouched
    const dashboardsDir = path.join(frontendSrc, 'pages/dashboards');
    const dashboardFiles = fs.readdirSync(dashboardsDir).filter((f) => f.endsWith('.jsx'));
    expect(dashboardFiles.length).toBe(6);
    for (const f of dashboardFiles) {
      const content = fs.readFileSync(path.join(dashboardsDir, f), 'utf8');
      expect(content.includes('useDashboardModuleRoute') || content.includes('useListState')).toBe(true);
    }
    const devPortalSrc = fs.readFileSync(path.join(frontendSrc, 'pages/HiddenDeveloperPortal.jsx'), 'utf8');
    expect(devPortalSrc).toContain('useListState');
  });

  test('REQ-065 & REQ-067: GET /api/v1/diagnostics/faults/:faultId returns tenant-scoped fault details and enforces cross-tenant 404 isolation', async () => {
    const suffix = Date.now().toString().slice(-5);

    async function createApprovedTenantAndToken(tag) {
      const orgEmail = `p17-${tag}-${suffix}@nav.local`;
      const adminEmail = `p17-admin-${tag}-${suffix}@nav.local`;
      const adminPass = `NavPass!${tag}#2026Strong`;
      const regRes = await request(srv.app)
        .post('/api/v1/tenants/register')
        .send({
          institutionName: `Nav Motors ${tag} ${suffix}`,
          institutionType: 'FLEET_OPERATOR',
          country: 'Ghana',
          region: 'Greater Accra',
          city: 'Accra',
          physicalAddress: '12 Independence Ave',
          officialEmail: orgEmail,
          officialPhone: '+233-30-211-1122',
          registrationNumber: `REG-P17-${tag}-${suffix}`,
          businessLicenseNumber: `LIC-P17-${tag}-${suffix}`,
          taxIdNumber: `TAX-P17-${tag}-${suffix}`,
          repFullName: `Rep ${tag}`,
          repPosition: 'Director',
          repEmail: orgEmail,
          repPhone: '+233-30-211-1122',
          administratorName: `Admin ${tag}`,
          administratorEmail: adminEmail,
          administratorPhone: '+233-24-555-0011',
          adminPassword: adminPass,
          confirmPassword: adminPass,
          termsAccepted: true,
          privacyAccepted: true,
          dataProcessingConsent: true
        });
      expect(regRes.status).toBe(201);
      const tenantId = regRes.body.tenantId;
      const tenantCode = regRes.body.tenantCode;
      createdTenantIds.push(tenantId);

      const appRes = await request(srv.app)
        .post(`/api/v1/dev-control/tenants/${tenantId}/approve`)
        .set('Authorization', `Bearer ${devToken}`)
        .send({ trialDays: 30 });
      expect(appRes.status).toBe(200);

      const loginRes = await request(srv.app)
        .post('/api/v1/auth/login')
        .send({
          tenantCode,
          roleCode: 'TENANT_ADMIN',
          email: adminEmail,
          password: adminPass
        });
      expect(loginRes.status).toBe(200);
      return { tenantId, token: loginRes.body.accessToken };
    }

    const tenantA = await createApprovedTenantAndToken('A');
    const tenantB = await createApprovedTenantAndToken('B');

    const catRes = await request(srv.app)
      .get('/api/v1/machines/catalog')
      .set('Authorization', `Bearer ${tenantA.token}`);
    expect(catRes.status).toBe(200);
    const gen = catRes.body.generations[0];
    const generationId = gen.id;

    const mRes = await request(srv.app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${tenantA.token}`)
      .send({
        generationId,
        vinOrSerial: `VIN-P17-${suffix}`,
        productionYear: gen.year_start
      });
    expect(mRes.status).toBe(201);
    const machineId = mRes.body.machine.id;

    const scanRes = await request(srv.app)
      .post('/api/v1/diagnostics/scans/auto-full')
      .set('Authorization', `Bearer ${tenantA.token}`)
      .send({
        machineId,
        subsystems: [{ subsystemName: 'Cooling System', status: 'FAULT_DETECTED' }],
        detectedFaults: [
          {
            faultCode: 'P0217',
            title: 'Engine Coolant Over Temperature Condition',
            subsystem: 'Cooling System',
            severity: 'CRITICAL',
            simpleExplanation: 'Engine temperature rose above safe operating limit.',
            technicalExplanation: 'ECT sensor reading exceeded 118C threshold for >10s.',
            confirmationStatus: 'CONFIRMED_HARDWARE_FAULT'
          }
        ]
      });
    expect(scanRes.status).toBe(201);
    const faultsRes = await request(srv.app)
      .get(`/api/v1/diagnostics/faults?machineId=${machineId}`)
      .set('Authorization', `Bearer ${tenantA.token}`);
    expect(faultsRes.status).toBe(200);
    const faultId = faultsRes.body.faults[0].id;

    // Owning tenant fetches full fault detail
    const detailA = await request(srv.app)
      .get(`/api/v1/diagnostics/faults/${faultId}`)
      .set('Authorization', `Bearer ${tenantA.token}`);
    expect(detailA.status).toBe(200);
    expect(detailA.body.fault.id).toBe(faultId);
    expect(detailA.body.fault.fault_code).toBe('P0217');
    expect(Array.isArray(detailA.body.investigations)).toBe(true);
    expect(Array.isArray(detailA.body.responseCases)).toBe(true);

    // Cross-tenant isolation: Tenant B MUST receive 404
    const detailB = await request(srv.app)
      .get(`/api/v1/diagnostics/faults/${faultId}`)
      .set('Authorization', `Bearer ${tenantB.token}`);
    expect(detailB.status).toBe(404);
  });

  test('REQ-065: GET /api/v1/dev-control/backups/:backupId requires developer auth and returns backup + validations + restoreOperations', async () => {
    const createRes = await request(srv.app)
      .post('/api/v1/dev-control/backups')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ backupType: 'DATABASE', triggerMode: 'MANUAL' });
    expect(createRes.status).toBe(201);
    const backupId = createRes.body.backup.id;
    createdBackupIds.push(backupId);

    // Unauthenticated must be 401
    const unauthRes = await request(srv.app).get(`/api/v1/dev-control/backups/${backupId}`);
    expect(unauthRes.status).toBe(401);

    // Authenticated developer receives full detail record
    const detailRes = await request(srv.app)
      .get(`/api/v1/dev-control/backups/${backupId}`)
      .set('Authorization', `Bearer ${devToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.backup.id).toBe(backupId);
    expect(Array.isArray(detailRes.body.validations)).toBe(true);
    expect(Array.isArray(detailRes.body.restoreOperations)).toBe(true);
  });

  test('REQ-067: SPA deep-link routes return 200 text/html for browser refresh and direct URL opening', async () => {
    const distIndex = path.resolve(__dirname, '../../../frontend/dist/index.html');
    expect(fs.existsSync(distIndex)).toBe(true);

    for (const deepUrl of [
      '/dashboard/machines/00000000-0000-0000-0000-000000000001',
      '/dashboard/faults/00000000-0000-0000-0000-000000000001',
      '/dashboard/notifications',
      '/dashboard/guides',
      '/gbs-dev-portal/tenants/00000000-0000-0000-0000-000000000001',
      '/gbs-dev-portal/logs'
    ]) {
      const res = await request(srv.app).get(deepUrl);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.text).toContain('<!doctype html>');
    }
  });
});
