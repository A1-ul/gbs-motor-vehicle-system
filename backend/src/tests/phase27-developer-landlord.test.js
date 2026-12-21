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

describe('Phase 27 — Developer Dashboard Landlord Command Perfection', () => {
  let srv;
  let devToken;
  let devId;
  let pendingDeviceId;
  let approvedTenantId;
  let rejectedTenantId;
  const devEmail = 'phase27-landlord-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase27Landlord#2026!';
  const deviceFp = 'DEV-PHASE27-LANDLORD-FP01';

  beforeAll(async () => {
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const devInfo = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      fullName: 'Phase 27 Landlord Auditor',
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
        deviceLabel: 'Phase 27 Primary Workstation',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;
    devId = loginRes.body.developer.id;

    // Insert a pending second workstation device for Approve Device command verification
    const pendDev = await query(
      `INSERT INTO public.developer_devices (developer_id, device_fingerprint, device_label, is_verified)
       VALUES ($1, 'DEV-PHASE27-PENDING-WS02', 'Field Tablet Workstation', FALSE)
       RETURNING id`,
      [devId]
    );
    pendingDeviceId = pendDev.rows[0].id;
  });

  afterAll(async () => {
    for (const tid of [approvedTenantId, rejectedTenantId].filter(Boolean)) {
      await query('DELETE FROM public.notifications WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM public.audit_logs WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM public.subscription_history WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM public.subscriptions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM public.user_sessions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM public.users WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM public.departments WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM public.institutions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM public.tenants WHERE id = $1', [tid]).catch(() => {});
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

  test('Frontend Developer Control Center wires System Users tab, clickable KPI cards, custom Approve/Reject controls & Approve Device action', () => {
    const portal = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'HiddenDeveloperPortal.jsx'), 'utf8');
    const usersSec = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'developer', 'DeveloperUsersSection.jsx'), 'utf8');
    const tenantsSec = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'developer', 'DeveloperTenantsSection.jsx'), 'utf8');
    const auditSec = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'developer', 'DeveloperDataAuditSection.jsx'), 'utf8');

    expect(portal).toContain('DeveloperUsersSection');
    expect(portal).toContain("id: 'users'");
    expect(usersSec).toContain('/gbs-dev-portal/users/');
    expect(tenantsSec).toContain('handleConfirmApprove');
    expect(tenantsSec).toContain('handleConfirmReject');
    expect(tenantsSec).toContain('setStatusFilter(k.filterValue)');
    expect(auditSec).toContain('handleApproveDevice');
    expect(auditSec).toContain('/approve');
  });

  test('Developer can approve pending workstation device with verified live DB feedback', async () => {
    const res = await request(srv.app)
      .patch(`/api/v1/dev-control/devices/${pendingDeviceId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.device.is_verified).toBe(true);
  });

  test('Developer custom Approve (45-day trial), custom Reject reason & filtered System Users directory all work end-to-end', async () => {
    const suffix = Date.now().toString().slice(-6);
    const makePayload = (label, emailTag) => ({
      institutionName: `Phase 27 ${label} Workshop ${suffix}`,
      institutionType: 'FLEET_OPERATOR',
      country: 'Ghana',
      region: 'Greater Accra',
      city: 'Accra',
      physicalAddress: 'Industrial Area Plot 27',
      officialEmail: `${emailTag}-${suffix}@example.com`,
      officialPhone: '+233200002700',
      registrationNumber: `REG-27-${emailTag}-${suffix}`,
      businessLicenseNumber: `LIC-27-${emailTag}-${suffix}`,
      taxIdNumber: `TIN-27-${emailTag}-${suffix}`,
      repFullName: `Rep ${label}`,
      repPosition: 'Director',
      repEmail: `rep-${emailTag}-${suffix}@example.com`,
      repPhone: '+233200002701',
      administratorName: `Admin ${label} ${suffix}`,
      administratorEmail: `admin-${emailTag}-${suffix}@example.com`,
      administratorPhone: '+233200002702',
      adminPassword: 'StrongPassword#2026',
      confirmPassword: 'StrongPassword#2026',
      termsAccepted: true,
      privacyAccepted: true,
      dataProcessingConsent: true
    });

    // 1. Register & Approve with custom 45-day trial
    const regA = await request(srv.app).post('/api/v1/tenants/register').send(makePayload('Approve', 'p27app'));
    expect(regA.status).toBe(201);
    approvedTenantId = regA.body.tenantId;

    const appRes = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${approvedTenantId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ trialDays: 45 });
    expect(appRes.status).toBe(200);
    expect(appRes.body.success).toBe(true);

    // 2. Confirm new Tenant Admin appears in filtered GET /api/v1/dev-control/users & /:userId
    const usersRes = await request(srv.app)
      .get(`/api/v1/dev-control/users?role=TENANT_ADMIN&search=${encodeURIComponent(`admin-p27app-${suffix}@example.com`)}`)
      .set('Authorization', `Bearer ${devToken}`);
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.users.length).toBe(1);
    const createdAdminId = usersRes.body.users[0].id;

    const userDetailRes = await request(srv.app)
      .get(`/api/v1/dev-control/users/${createdAdminId}`)
      .set('Authorization', `Bearer ${devToken}`);
    expect(userDetailRes.status).toBe(200);
    expect(userDetailRes.body.user.id).toBe(createdAdminId);
    expect(userDetailRes.body.user.tenant_id).toBe(approvedTenantId);

    // 3. Register & Reject with custom landlord reason
    const regR = await request(srv.app).post('/api/v1/tenants/register').send(makePayload('Reject', 'p27rej'));
    expect(regR.status).toBe(201);
    rejectedTenantId = regR.body.tenantId;

    const rejRes = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${rejectedTenantId}/reject`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ reason: 'Incomplete business license documentation provided' });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.success).toBe(true);
  });
});
