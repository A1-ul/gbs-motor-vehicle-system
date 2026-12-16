'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');

describe('Phase 8 — AI Fault Response, Guided Repair, Spare Parts, Firmware Gate, Repair Verification, PDF Reports & Maintenance', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let mechTokenA;
  let engTokenB;

  let priusMachineId;
  let waterPumpId;
  let oemWaterPumpPartId;
  let catPressurePartId;
  let scanId;
  let faultId;
  let caseId;
  let workflowId;
  let verificationId;
  let createdPdfFiles = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    for (const code of ['GBS-REP8-A', 'GBS-REP8-B']) {
      await query('DELETE FROM service_history WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM maintenance_schedules WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM engineering_reports WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM firmware_update_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM firmware_versions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM replacement_decisions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM repair_verifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM repair_workflows WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM escalations WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM wrong_action_alerts WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM fault_response_cases WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM early_warnings WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM engine_health_assessments WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM detected_faults WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM diagnostic_scans WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM digital_twins WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM registered_machines WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM notifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM activity_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM user_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM tenants WHERE tenant_code = $1', [code]);
    }

    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-REP8A', 'GBS-REP8-A', 'INS-2026-REP8A', 'SUB-2026-REP8A', 'Phase 8 Repair Center A', 'ACTIVE_PAID')
       RETURNING id`
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-REP8B', 'GBS-REP8-B', 'INS-2026-REP8B', 'SUB-2026-REP8B', 'Phase 8 Workshop B', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const passHash = await hashPassword('Rep8Pass#2026');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'MECHANIC', 'Certified Mechanic A', 'mech-a@rep8.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Engineer B', 'eng-b@rep8.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantBId, passHash]
    );

    const priusMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id FROM machine_models mm JOIN machine_generations mg ON mg.model_id = mm.id WHERE mm.model_code = 'TOYOTA-PRIUS-XW60' LIMIT 1`
    );
    waterPumpId = (await query("SELECT id FROM components WHERE component_code = 'CMP-WATER-PUMP' LIMIT 1")).rows[0].id;
    oemWaterPumpPartId = (await query("SELECT id FROM spare_parts_catalog WHERE part_number = '161A0-29015' LIMIT 1")).rows[0].id;
    catPressurePartId = (await query("SELECT id FROM spare_parts_catalog WHERE part_number = '344-7391' LIMIT 1")).rows[0].id;

    const mPrius = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, operating_hours)
       VALUES ($1,$2,$3,'PRIUS-REP8-001',2024,1850) RETURNING id`,
      [tenantAId, priusMeta.rows[0].model_id, priusMeta.rows[0].gen_id]
    );
    priusMachineId = mPrius.rows[0].id;
    await query(
      `INSERT INTO digital_twins (tenant_id, machine_id, generation_id, component_states, active_fault_component_ids)
       VALUES ($1,$2,$3,$4,$5)`,
      [tenantAId, priusMachineId, priusMeta.rows[0].gen_id, JSON.stringify({ [waterPumpId]: { condition: 'CONFIRMED_FAULTY' } }), JSON.stringify([waterPumpId])]
    );

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    mechTokenA = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-REP8-A', roleCode: 'MECHANIC', email: 'mech-a@rep8.local', password: 'Rep8Pass#2026'
    })).body.accessToken;

    engTokenB = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-REP8-B', roleCode: 'ENGINEER', email: 'eng-b@rep8.local', password: 'Rep8Pass#2026'
    })).body.accessToken;

    // Seed an active scan & fault via API
    const scanRes = await request(srv.app)
      .post('/api/v1/diagnostics/scans/auto-full')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        machineId: priusMachineId,
        subsystems: [{ subsystemName: 'Cooling System', status: 'FAULT_DETECTED', evidence: { ectC: 118 } }],
        detectedFaults: [
          {
            componentId: waterPumpId,
            faultCode: 'P26CB',
            subsystem: 'Cooling System',
            title: 'Electric Water Pump Seized',
            simpleExplanation: 'Engine overheating because the electric water pump stopped circulating coolant.',
            technicalExplanation: 'PWM drive active; impeller speed 0 RPM; over-temperature threshold exceeded.',
            confirmationStatus: 'CONFIRMED_HARDWARE_FAULT',
            severity: 'CRITICAL'
          }
        ]
      });
    scanId = scanRes.body.scan.id;
    faultId = scanRes.body.detectedFaults[0].id;
  });

  afterAll(async () => {
    for (const id of [tenantAId, tenantBId]) {
      await query('DELETE FROM service_history WHERE tenant_id = $1', [id]);
      await query('DELETE FROM maintenance_schedules WHERE tenant_id = $1', [id]);
      await query('DELETE FROM engineering_reports WHERE tenant_id = $1', [id]);
      await query('DELETE FROM firmware_update_logs WHERE tenant_id = $1', [id]);
      await query('DELETE FROM firmware_versions WHERE tenant_id = $1', [id]);
      await query('DELETE FROM replacement_decisions WHERE tenant_id = $1', [id]);
      await query('DELETE FROM repair_verifications WHERE tenant_id = $1', [id]);
      await query('DELETE FROM repair_workflows WHERE tenant_id = $1', [id]);
      await query('DELETE FROM escalations WHERE tenant_id = $1', [id]);
      await query('DELETE FROM wrong_action_alerts WHERE tenant_id = $1', [id]);
      await query('DELETE FROM fault_response_cases WHERE tenant_id = $1', [id]);
      await query('DELETE FROM early_warnings WHERE tenant_id = $1', [id]);
      await query('DELETE FROM engine_health_assessments WHERE tenant_id = $1', [id]);
      await query('DELETE FROM detected_faults WHERE tenant_id = $1', [id]);
      await query('DELETE FROM diagnostic_scans WHERE tenant_id = $1', [id]);
      await query('DELETE FROM digital_twins WHERE tenant_id = $1', [id]);
      await query('DELETE FROM registered_machines WHERE tenant_id = $1', [id]);
      await query('DELETE FROM notifications WHERE tenant_id = $1', [id]);
      await query('DELETE FROM activity_logs WHERE tenant_id = $1', [id]);
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [id]);
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [id]);
      await query('DELETE FROM users WHERE tenant_id = $1', [id]);
      await query('DELETE FROM tenants WHERE id = $1', [id]);
    }
    for (const f of createdPdfFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    if (srv) await srv.shutdown();
  });

  test('REQ-028, REQ-029 & REQ-055: AI Fault Response repeats danger warning, builds non-disassembly repair workflow & tracks steps', async () => {
    const caseRes = await request(srv.app)
      .post('/api/v1/repair/cases')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({ faultId, recommendedSolutionType: 'REPLACE_COMPONENT' });
    expect(caseRes.status).toBe(201);
    expect(caseRes.body.faultCase.can_continue_safely).toBe(false);
    expect(caseRes.body.roleGuidance.guidance).toContain('unrestricted');
    caseId = caseRes.body.faultCase.id;

    // Attempting to keep driving with CRITICAL fault triggers repeated danger alert without autonomous control lock
    const driveAlert = await request(srv.app)
      .post(`/api/v1/repair/cases/${caseId}/protection-check`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({ attemptedAction: 'OPERATE_WITH_CRITICAL_FAULT' });
    expect(driveAlert.status).toBe(200);
    expect(driveAlert.body.warningMessage).toContain('REPEATED CRITICAL DANGER WARNING');

    // Generate AI Step-by-Step Repair Workflow -> selects DIRECT_FIX_NO_DISASSEMBLY & prevents unnecessary engine teardown
    const wfRes = await request(srv.app)
      .post(`/api/v1/repair/cases/${caseId}/workflows`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({});
    expect(wfRes.status).toBe(201);
    expect(wfRes.body.workflow.repair_method).toBe('DIRECT_FIX_NO_DISASSEMBLY');
    expect(wfRes.body.workflow.unnecessary_dismantling_prevented).toBe(true);
    expect(wfRes.body.steps.length).toBeGreaterThanOrEqual(4);
    workflowId = wfRes.body.workflow.id;

    // Track completed & skipped steps until workflow enters AWAITING_VERIFICATION
    for (let i = 0; i < wfRes.body.steps.length; i += 1) {
      const step = wfRes.body.steps[i];
      const st = await request(srv.app)
        .patch(`/api/v1/repair/workflows/${workflowId}/steps/${step.id}`)
        .set('Authorization', `Bearer ${mechTokenA}`)
        .send({
          stepStatus: i === 1 ? 'SKIPPED' : 'COMPLETED',
          technicianNotes: i === 1 ? 'Drained via pump port directly' : 'Verified per OEM spec'
        });
      expect(st.status).toBe(200);
    }
  });

  test('REQ-030 & REQ-031: Spare Parts Compatibility blocks mismatched CAT part, accepts Prius OEM pump; Firmware Gate blocks 11.1V flash & passes 13.4V', async () => {
    // Reject CAT hydraulic sensor as replacement for Toyota Prius water pump (422)
    const badPart = await request(srv.app)
      .post('/api/v1/parts/recommendations')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        faultId,
        componentId: waterPumpId,
        recommendedAction: 'SMALLEST_COMPONENT_REPLACEMENT',
        recommendedSparePartId: catPressurePartId,
        justification: 'Testing mismatched heavy-duty sensor guard'
      });
    expect(badPart.status).toBe(422);
    expect(badPart.body.error.code).toBe('INCOMPATIBLE_SPARE_PART_BLOCKED');

    // Approve compatible OEM Toyota electric water pump
    const okPart = await request(srv.app)
      .post('/api/v1/parts/recommendations')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        faultId,
        componentId: waterPumpId,
        recommendedAction: 'SMALLEST_COMPONENT_REPLACEMENT',
        recommendedSparePartId: oemWaterPumpPartId,
        estimatedLaborHours: 1.5,
        justification: 'Seized water pump confirmed; direct OEM pump replacement.'
      });
    expect(okPart.status).toBe(201);
    expect(Number(okPart.body.recommendation.estimated_parts_cost_usd)).toBe(245);

    // Firmware diagnostic check
    const fwCheck = await request(srv.app)
      .post(`/api/v1/firmware/machines/${priusMachineId}/check`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        ecuModuleName: 'Toyota Hybrid ECM',
        installedVersion: '89663-47510',
        latestOemVersion: '89663-47512'
      });
    expect(fwCheck.status).toBe(201);
    expect(fwCheck.body.firmwareVersion.update_available).toBe(true);

    // Low 11.1V battery voltage flash MUST be blocked (422 UNSAFE_FIRMWARE_UPDATE_BLOCKED)
    const lowVoltFlash = await request(srv.app)
      .post(`/api/v1/firmware/machines/${priusMachineId}/updates`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        ecuModuleName: 'Toyota Hybrid ECM',
        targetVersion: '89663-47512',
        precheckBatteryVoltageV: 11.1,
        compatibilityVerified: true
      });
    expect(lowVoltFlash.status).toBe(422);
    expect(lowVoltFlash.body.error.code).toBe('UNSAFE_FIRMWARE_UPDATE_BLOCKED');

    // Stabilized 13.4V battery maintainer + verified compatibility -> APPLIED_VERIFIED
    const okFlash = await request(srv.app)
      .post(`/api/v1/firmware/machines/${priusMachineId}/updates`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        ecuModuleName: 'Toyota Hybrid ECM',
        targetVersion: '89663-47512',
        precheckBatteryVoltageV: 13.4,
        compatibilityVerified: true,
        applyImmediately: true
      });
    expect(okFlash.status).toBe(201);
    expect(okFlash.body.updateLog.status).toBe('APPLIED_VERIFIED');
  });

  test('REQ-032, REQ-033 & REQ-034: Failed verification auto-reopens case; passing verification resolves & generates tamper-evident PDF report + maintenance history', async () => {
    // 1. Failing post-repair test measurement automatically REOPENS case & fault!
    const failVer = await request(srv.app)
      .post(`/api/v1/repair/cases/${caseId}/verify`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        workflowId,
        originalFaultCleared: false,
        relatedFaultsRemaining: true,
        newFaultsIntroduced: false,
        measurements: [
          { parameterName: 'Coolant Temp Steady State', beforeRepairValue: '118 C', afterRepairValue: '108 C', manufacturerSpec: '82-95 C', passed: false }
        ]
      });
    expect(failVer.status).toBe(201);
    expect(failVer.body.outcome).toBe('FAILED_REOPENED');
    expect(failVer.body.reopened).toBe(true);

    const reopenedCase = await request(srv.app)
      .get(`/api/v1/repair/cases/${caseId}`)
      .set('Authorization', `Bearer ${mechTokenA}`);
    expect(reopenedCase.body.faultCase.case_status).toBe('REOPENED');

    // 2. After air bleed completed, passing measurements resolve case, update Digital Twin & log service history!
    const passVer = await request(srv.app)
      .post(`/api/v1/repair/cases/${caseId}/verify`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        workflowId,
        originalFaultCleared: true,
        relatedFaultsRemaining: false,
        newFaultsIntroduced: false,
        calibrationVerified: true,
        partsReplaced: [{ partNumber: '161A0-29015', name: 'Electric Water Pump' }],
        totalCostUsd: 380,
        measurements: [
          { parameterName: 'Coolant Temp Steady State', beforeRepairValue: '118 C', afterRepairValue: '88 C', manufacturerSpec: '82-95 C', passed: true },
          { parameterName: 'Water Pump PWM Flow', beforeRepairValue: '0 L/min', afterRepairValue: '37.5 L/min', manufacturerSpec: '34-42 L/min', passed: true }
        ]
      });
    expect(passVer.status).toBe(201);
    expect(passVer.body.outcome).toBe('VERIFIED_RESOLVED');
    expect(passVer.body.reopened).toBe(false);
    verificationId = passVer.body.verification.id;

    // 3. Official PDFKit Engineering Report generation & binary download
    const rptRes = await request(srv.app)
      .post('/api/v1/reports/generate')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        machineId: priusMachineId,
        scanId,
        caseId,
        verificationId,
        reportType: 'FINAL_REPAIR_VERIFICATION_REPORT',
        recommendations: ['Inspect coolant level again after 500 km']
      });
    expect(rptRes.status).toBe(201);
    expect(rptRes.body.report.content_sha256).toHaveLength(64);
    createdPdfFiles.push(rptRes.body.report.file_path);
    expect(fs.existsSync(rptRes.body.report.file_path)).toBe(true);

    const dlRes = await request(srv.app)
      .get(`/api/v1/reports/${rptRes.body.report.id}/download`)
      .set('Authorization', `Bearer ${mechTokenA}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['content-type']).toContain('application/pdf');
    expect(dlRes.body.slice(0, 4).toString('utf8')).toBe('%PDF');

    // 4. Maintenance schedule & service history populated
    const schRes = await request(srv.app)
      .post('/api/v1/maintenance/schedules')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        machineId: priusMachineId,
        title: '500km Post-Repair Coolant Inspection',
        maintenanceType: 'PREVENTIVE',
        priority: 'MEDIUM',
        dueDate: new Date(Date.now() + 14 * 86400000).toISOString()
      });
    expect(schRes.status).toBe(201);

    const histRes = await request(srv.app)
      .get(`/api/v1/maintenance/machines/${priusMachineId}/service-history`)
      .set('Authorization', `Bearer ${mechTokenA}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.serviceHistory.some((h) => h.verified_resolved === true)).toBe(true);

    // Tenant B Engineer MUST NOT access Tenant A's case or PDF report
    const crossRpt = await request(srv.app)
      .get(`/api/v1/reports/${rptRes.body.report.id}`)
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(crossRpt.status).toBe(404);
  });
});
