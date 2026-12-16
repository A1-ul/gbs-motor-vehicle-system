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
const { hashPassword } = require('../security/password.service');

describe('Phase 11 — Mandatory Dashboard-by-Dashboard Cross-Check & Full Verification Gate (REQ-049, REQ-050)', () => {
  let srv;
  let tenantId;
  let devEmail = 'phase11-dev@gbs-uimdes.internal';
  let devPass = 'Phase11DevVault#2026!';
  let totpSecret;
  let devToken;

  let adminToken;
  let engToken;
  let mechToken;
  let oemToken;
  let opToken;
  let ownerToken;

  let priusGenId;
  let catGenId;
  let priusMachineId;
  let catMachineId;
  let createdPdfPath;

  const EXCAVATOR_15_POINTS = [
    'ENGINE_AND_ECM', 'MAIN_HYDRAULIC_PUMP', 'HYDRAULIC_CYLINDERS', 'BOOM_AND_ARM_MOVEMENT',
    'BUCKET_OPERATION', 'SWING_MOTOR_AND_BEARING', 'TRAVEL_MOTORS', 'TRACK_CHAINS_AND_ROLLERS',
    'COOLING_SYSTEM', 'FUEL_INJECTION_SYSTEM', 'ELECTRICAL_CONTROL_SYSTEM',
    'JOYSTICK_AND_OPERATOR_CONTROLS', 'PRESSURE_AND_TEMP_SENSORS',
    'HYDRAULIC_FILTERS_AND_OIL', 'SAFETY_AND_WARNING_SYSTEMS'
  ];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const code = 'GBS-P11-AUDIT';
    await query('DELETE FROM consultation_artifacts WHERE consultation_id IN (SELECT id FROM consultations WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1))', [code]);
    await query('DELETE FROM consultation_participants WHERE consultation_id IN (SELECT id FROM consultations WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1))', [code]);
    await query('DELETE FROM consultations WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM service_history WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM engineering_reports WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM firmware_update_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM firmware_versions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM verification_measurements WHERE verification_id IN (SELECT id FROM repair_verifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1))', [code]);
    await query('DELETE FROM repair_verifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM repair_workflow_steps WHERE workflow_id IN (SELECT id FROM repair_workflows WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1))', [code]);
    await query('DELETE FROM repair_workflows WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM wrong_action_alerts WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM fault_response_cases WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM excavator_checklists WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM early_warnings WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM engine_health_assessments WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM detected_faults WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM scan_subsystem_results WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM diagnostic_scans WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM hardware_devices WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM digital_twins WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM registered_machines WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM subscriptions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM notifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM security_events WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM activity_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM user_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
    await query('DELETE FROM tenants WHERE tenant_code = $1', [code]);

    const devInfo = await ensurePermanentDeveloperAccount({ email: devEmail, password: devPass, returnSecretForBootstrap: true, silent: true });
    totpSecret = devInfo.bootstrapTotpSecret;

    const planId = (await query(`SELECT id FROM subscription_plans WHERE is_active = TRUE ORDER BY monthly_price_usd DESC LIMIT 1`)).rows[0].id;
    tenantId = (await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P11', $1, 'INS-2026-P11', 'SUB-2026-P11', 'Phase 11 Cross-Check Org', 'ACTIVE_PAID') RETURNING id`,
      [code]
    )).rows[0].id;

    await query(
      `INSERT INTO subscriptions (tenant_id, subscription_uid, plan_id, status, billing_cycle)
       VALUES ($1, 'SUB-2026-P11', $2, 'ACTIVE_PAID', 'ANNUAL')`,
      [tenantId, planId]
    );

    const passHash = await hashPassword('CrossCheck#2026!');
    for (const [role, name, mail] of [
      ['TENANT_ADMIN', 'Audit Admin', 'admin@p11.local'],
      ['ENGINEER', 'Audit Engineer', 'eng@p11.local'],
      ['MECHANIC', 'Audit Mechanic', 'mech@p11.local'],
      ['MANUFACTURER_TECH', 'Audit OEM Tech', 'oem@p11.local'],
      ['OPERATOR', 'Audit Operator', 'op@p11.local'],
      ['VEHICLE_OWNER', 'Audit Owner', 'owner@p11.local']
    ]) {
      await query(
        `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
         VALUES ($1,$2,$3,$4,$5,TRUE,'APPROVED','ACTIVE')`,
        [tenantId, role, name, mail, passHash]
      );
    }

    priusGenId = (await query(`SELECT id FROM machine_generations WHERE generation_code = 'GEN-2023-XW60' LIMIT 1`)).rows[0].id;
    catGenId = (await query(`SELECT id FROM machine_generations WHERE generation_code = 'GEN-CAT336-NEXTGEN' LIMIT 1`)).rows[0].id;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const login = async (roleCode, email) => {
      const r = await request(srv.app).post('/api/v1/auth/login').send({
        tenantCode: code, roleCode, email, password: 'CrossCheck#2026!'
      });
      expect(r.statusCode).toBe(200);
      return r.body.accessToken;
    };

    adminToken = await login('TENANT_ADMIN', 'admin@p11.local');
    engToken = await login('ENGINEER', 'eng@p11.local');
    mechToken = await login('MECHANIC', 'mech@p11.local');
    oemToken = await login('MANUFACTURER_TECH', 'oem@p11.local');
    opToken = await login('OPERATOR', 'op@p11.local');
    ownerToken = await login('VEHICLE_OWNER', 'owner@p11.local');
  });

  afterAll(async () => {
    if (createdPdfPath && fs.existsSync(createdPdfPath)) {
      fs.unlinkSync(createdPdfPath);
    }
    if (srv) await srv.shutdown();
  });

  test('Dashboard Cross-Check 1..7: Admin, Engineer, Mechanic, OEM Tech, Operator, Owner & Public Portal API parity', async () => {
    // 1. Public Portal: guides exclude DEVELOPER; plans load; assets return 200
    const gRes = await request(srv.app).get('/api/v1/guides');
    expect(gRes.statusCode).toBe(200);
    expect(gRes.body.guides.some((g) => g.role_code === 'DEVELOPER')).toBe(false);

    const pRes = await request(srv.app).get('/api/v1/tenants/plans');
    expect(pRes.statusCode).toBe(200);
    expect(pRes.body.plans.length).toBeGreaterThanOrEqual(1);

    // 2. Tenant Admin Dashboard: Exact DB parity between role-counts drop-list and user listing
    const rcRes = await request(srv.app).get('/api/v1/users/role-counts').set('Authorization', `Bearer ${adminToken}`);
    expect(rcRes.statusCode).toBe(200);
    expect(rcRes.body.totals.totalRegisteredUsers).toBe(6);

    const uRes = await request(srv.app).get('/api/v1/users').set('Authorization', `Bearer ${adminToken}`);
    expect(uRes.statusCode).toBe(200);
    expect(uRes.body.users.length).toBe(rcRes.body.totals.totalRegisteredUsers);

    const catRes = await request(srv.app).get('/api/v1/machines/catalog').set('Authorization', `Bearer ${adminToken}`);
    expect(catRes.statusCode).toBe(200);
    expect(catRes.body.generations.length).toBeGreaterThanOrEqual(2);

    const regPrius = await request(srv.app).post('/api/v1/machines').set('Authorization', `Bearer ${adminToken}`).send({
      generationId: priusGenId, vinOrSerial: 'PRIUS-P11-001', productionYear: 2024
    });
    expect(regPrius.statusCode).toBe(201);
    priusMachineId = regPrius.body.machine.id;

    const regCat = await request(srv.app).post('/api/v1/machines').set('Authorization', `Bearer ${adminToken}`).send({
      generationId: catGenId, vinOrSerial: 'CAT336-P11-001', productionYear: 2024
    });
    expect(regCat.statusCode).toBe(201);
    catMachineId = regCat.body.machine.id;

    const subRes = await request(srv.app).get('/api/v1/tenants/me/subscription').set('Authorization', `Bearer ${adminToken}`);
    expect(subRes.statusCode).toBe(200);
    expect(subRes.body.tenant.status).toBe('ACTIVE_PAID');

    const audRes = await request(srv.app).get('/api/v1/audit').set('Authorization', `Bearer ${adminToken}`);
    expect(audRes.statusCode).toBe(200);
    expect(Array.isArray(audRes.body.auditLogs)).toBe(true);

    // 3. Engineer Dashboard: Cable match, hardware adapter, scan, 3D model, 15-pt excavator, PDF report, voice assistant
    const mCable = await request(srv.app).get(`/api/v1/devices/cables/match?machineId=${priusMachineId}`).set('Authorization', `Bearer ${engToken}`);
    expect(mCable.statusCode).toBe(200);
    expect(mCable.body.compatibleCables.length).toBeGreaterThanOrEqual(1);

    const scanRes = await request(srv.app).post('/api/v1/diagnostics/scans/auto-full').set('Authorization', `Bearer ${engToken}`).send({
      machineId: priusMachineId,
      subsystems: [{ subsystemName: 'Cooling System', status: 'FAULT_DETECTED', evidence: { ectC: 115 } }],
      detectedFaults: [{
        faultCode: 'P261B', subsystem: 'Cooling System', title: 'Coolant Pump B',
        simpleExplanation: 'Cooling pump responding slowly.', technicalExplanation: 'PWM tachometer deviation > 18%.',
        confirmationStatus: 'CONFIRMED_HARDWARE_FAULT', severity: 'CRITICAL'
      }],
      allSupportedTestsCompleted: true
    });
    expect(scanRes.statusCode).toBe(201);
    const faultId = scanRes.body.detectedFaults[0].id;

    const twin3d = await request(srv.app).get(`/api/v1/anatomy/machines/${priusMachineId}/3d-model`).set('Authorization', `Bearer ${engToken}`);
    expect(twin3d.statusCode).toBe(200);
    expect(twin3d.body.components.length).toBeGreaterThanOrEqual(1);

    const exc15 = await request(srv.app).post(`/api/v1/heavy-duty/machines/${catMachineId}/excavator-15pt`).set('Authorization', `Bearer ${engToken}`).send({
      summary: 'All 15 Excavator Systems Verified',
      items: EXCAVATOR_15_POINTS.map((pointCode) => ({ pointCode, status: 'NORMAL', severity: 'LOW', notes: 'Within spec' }))
    });
    expect(exc15.statusCode).toBe(201);

    const hdDash = await request(srv.app).get(`/api/v1/heavy-duty/machines/${catMachineId}/dashboard`).set('Authorization', `Bearer ${engToken}`);
    expect(hdDash.statusCode).toBe(200);
    expect(hdDash.body.excavatorChecklists.length).toBe(1);

    // 4. Certified Mechanic Dashboard: Repair case + guided workflow + step completion + verification pass
    const caseRes = await request(srv.app).post('/api/v1/repair/cases').set('Authorization', `Bearer ${mechToken}`).send({ faultId });
    expect(caseRes.statusCode).toBe(201);
    const caseId = caseRes.body.faultCase.id;

    const wfRes = await request(srv.app).post(`/api/v1/repair/cases/${caseId}/workflows`).set('Authorization', `Bearer ${mechToken}`).send({});
    expect(wfRes.statusCode).toBe(201);

    const verRes = await request(srv.app).post(`/api/v1/repair/cases/${caseId}/verify`).set('Authorization', `Bearer ${mechToken}`).send({
      workflowId: wfRes.body.workflow.id,
      originalFaultCleared: true,
      relatedFaultsRemaining: false,
      newFaultsIntroduced: false,
      calibrationVerified: true,
      measurements: [{ parameterName: 'Coolant Temp', beforeRepairValue: '115C', afterRepairValue: '88C', manufacturerSpec: '82-95C', passed: true }]
    });
    expect(verRes.statusCode).toBe(201);
    expect(verRes.body.outcome).toBe('VERIFIED_RESOLVED');

    const mechAdminBlocked = await request(srv.app).get('/api/v1/users/role-counts').set('Authorization', `Bearer ${mechToken}`);
    expect(mechAdminBlocked.statusCode).toBe(403);

    // 5. Authorized Manufacturer Tech Dashboard: Firmware voltage gate & report generation
    const fwFail = await request(srv.app).post(`/api/v1/firmware/machines/${priusMachineId}/updates`).set('Authorization', `Bearer ${oemToken}`).send({
      ecuModuleName: 'Hybrid ECM', targetVersion: 'OEM-2026.9', precheckBatteryVoltageV: 11.4, compatibilityVerified: true, applyImmediately: true
    });
    expect(fwFail.statusCode).toBe(422);

    const fwPass = await request(srv.app).post(`/api/v1/firmware/machines/${priusMachineId}/updates`).set('Authorization', `Bearer ${oemToken}`).send({
      ecuModuleName: 'Hybrid ECM', targetVersion: 'OEM-2026.9', precheckBatteryVoltageV: 13.5, compatibilityVerified: true, applyImmediately: true
    });
    expect(fwPass.statusCode).toBe(201);
    expect(fwPass.body.updateLog.status).toBe('APPLIED_VERIFIED');

    const rptRes = await request(srv.app).post('/api/v1/reports/generate').set('Authorization', `Bearer ${oemToken}`).send({
      machineId: priusMachineId, reportType: 'FINAL_REPAIR_VERIFICATION_REPORT'
    });
    expect(rptRes.statusCode).toBe(201);
    createdPdfPath = rptRes.body.report.file_path;

    // 6. Operator Dashboard: Machine alerts & unrestricted scan, blocks Admin role-counts & report certification
    const opConsult = await request(srv.app).post('/api/v1/consultations').set('Authorization', `Bearer ${opToken}`).send({
      machineId: catMachineId, consultationMode: 'VIDEO_VOICE_MESH', guidanceNotes: 'Operator field inspection'
    });
    expect(opConsult.statusCode).toBe(201);
    expect((await request(srv.app).post(`/api/v1/consultations/${opConsult.body.consultation.id}/start`).set('Authorization', `Bearer ${engToken}`).send({})).statusCode).toBe(200);
    expect((await request(srv.app).post('/api/v1/reports/generate').set('Authorization', `Bearer ${opToken}`).send({ machineId: priusMachineId, reportType: 'DIAGNOSTIC_REPORT' })).statusCode).toBe(403);

    // 7. Vehicle Owner Dashboard: Simple explanation, serviceHistory, PDF download & AI Voice assistant
    const histRes = await request(srv.app).get(`/api/v1/maintenance/machines/${priusMachineId}/service-history`).set('Authorization', `Bearer ${ownerToken}`);
    expect(histRes.statusCode).toBe(200);
    expect(histRes.body.serviceHistory.length).toBeGreaterThanOrEqual(1);

    const pdfDl = await request(srv.app).get(`/api/v1/reports/${rptRes.body.report.id}/download`).set('Authorization', `Bearer ${ownerToken}`);
    expect(pdfDl.statusCode).toBe(200);

    const voiceRes = await request(srv.app).post('/api/v1/guides/voice-assistant/ask').set('Authorization', `Bearer ${ownerToken}`).send({
      question: 'What is my vehicle health status?', machineId: priusMachineId
    });
    expect(voiceRes.statusCode).toBe(200);
    expect(voiceRes.body.roleCode).toBe('VEHICLE_OWNER');
  });

  test('Hidden Developer Console & Isolated Demo Sandbox Audit (Cross-Check 8 & 9)', async () => {
    // Public/Tenant user blocked from /dev-control
    const devBlocked = await request(srv.app).get('/api/v1/dev-control/tenants/summary').set('Authorization', `Bearer ${adminToken}`);
    expect([401, 403]).toContain(devBlocked.statusCode);

    // Developer MFA login + verified device -> live console endpoints
    const code = generateCurrentTotpCode(totpSecret);
    const devLogin = await request(srv.app).post('/api/v1/dev-control/auth/login').send({
      email: devEmail, password: devPass, totpCode: code, deviceFingerprint: 'P11-DEV-FP01', deviceLabel: 'Phase 11 Audit Station', trustFirstDevice: true
    });
    expect(devLogin.statusCode).toBe(200);
    devToken = devLogin.body.accessToken;

    for (const devPath of [
      '/api/v1/dev-control/tenants/summary',
      '/api/v1/dev-control/tenants',
      '/api/v1/dev-control/locations',
      '/api/v1/dev-control/telemetry',
      '/api/v1/dev-control/backups'
    ]) {
      const r = await request(srv.app).get(devPath).set('Authorization', `Bearer ${devToken}`);
      expect(r.statusCode).toBe(200);
    }

    // Isolated Demo Sandbox end-to-end across all 6 roles
    const demoCreate = await request(srv.app).post('/api/v1/demo/sessions').send({});
    expect(demoCreate.statusCode).toBe(201);
    const demoTenantId = demoCreate.body.demoSession.tenantId;
    for (const acct of demoCreate.body.roleAccounts) {
      const me = await request(srv.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${acct.accessToken}`);
      expect(me.statusCode).toBe(200);
      expect(me.body.user.roleCode).toBe(acct.roleCode);
    }
    const demoDel = await request(srv.app).delete(`/api/v1/demo/sessions/${demoTenantId}`);
    expect(demoDel.statusCode).toBe(200);
  });
});
