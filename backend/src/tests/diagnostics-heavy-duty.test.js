'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');
const { EXCAVATOR_15_POINTS } = require('../heavy_duty/heavy-duty.service');

describe('Phase 7 — Deep Diagnostics, Auto Full-Scan, Sensor/Root-Cause Intelligence, Predictive Failure & All 8 Heavy-Duty Engines', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let engTokenA;
  let opTokenA;
  let engTokenB;

  let priusMachineId;
  let catMachineId;
  let waterPumpId;
  let faultId;
  let investigationId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    for (const code of ['GBS-DIAG7-A', 'GBS-DIAG7-B']) {
      await query('DELETE FROM component_lifespan_estimates WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM predictive_assessments WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM structural_inspections WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM load_profiles WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM wear_assessments WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM hydraulic_diagnostics WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM excavator_checklists WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM heavy_equipment_profiles WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM root_cause_investigations WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM early_warnings WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM sensor_readings WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM engine_health_assessments WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM detected_faults WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM scan_subsystem_results WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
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
       VALUES ('TEN-2026-DIAG7A', 'GBS-DIAG7-A', 'INS-2026-DIAG7A', 'SUB-2026-DIAG7A', 'Phase 7 Mining & Auto Diag A', 'ACTIVE_PAID')
       RETURNING id`
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-DIAG7B', 'GBS-DIAG7-B', 'INS-2026-DIAG7B', 'SUB-2026-DIAG7B', 'Phase 7 Fleet B', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const passHash = await hashPassword('Diag7Pass#2026');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Lead Diag Engineer A', 'eng-a@diag7.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );
    const opRes = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'OPERATOR', 'CAT Operator A', 'op-a@diag7.local', $2, TRUE, 'APPROVED', 'ACTIVE')
       RETURNING id`,
      [tenantAId, passHash]
    );
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Engineer B', 'eng-b@diag7.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantBId, passHash]
    );

    const priusMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id FROM machine_models mm JOIN machine_generations mg ON mg.model_id = mm.id WHERE mm.model_code = 'TOYOTA-PRIUS-XW60' LIMIT 1`
    );
    const catMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id FROM machine_models mm JOIN machine_generations mg ON mg.model_id = mm.id WHERE mm.model_code = 'CAT-336-GC' LIMIT 1`
    );
    const wpRes = await query("SELECT id FROM components WHERE component_code = 'CMP-WATER-PUMP' LIMIT 1");
    waterPumpId = wpRes.rows[0].id;

    const mPrius = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, operating_hours)
       VALUES ($1,$2,$3,'PRIUS-DIAG7-001',2024,1400) RETURNING id`,
      [tenantAId, priusMeta.rows[0].model_id, priusMeta.rows[0].gen_id]
    );
    const mCat = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, operating_hours, assigned_operator_id)
       VALUES ($1,$2,$3,'CAT336-DIAG7-009',2024,4200,$4) RETURNING id`,
      [tenantAId, catMeta.rows[0].model_id, catMeta.rows[0].gen_id, opRes.rows[0].id]
    );
    priusMachineId = mPrius.rows[0].id;
    catMachineId = mCat.rows[0].id;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    engTokenA = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-DIAG7-A', roleCode: 'ENGINEER', email: 'eng-a@diag7.local', password: 'Diag7Pass#2026'
    })).body.accessToken;

    opTokenA = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-DIAG7-A', roleCode: 'OPERATOR', email: 'op-a@diag7.local', password: 'Diag7Pass#2026'
    })).body.accessToken;

    engTokenB = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-DIAG7-B', roleCode: 'ENGINEER', email: 'eng-b@diag7.local', password: 'Diag7Pass#2026'
    })).body.accessToken;
  });

  afterAll(async () => {
    for (const id of [tenantAId, tenantBId]) {
      await query('DELETE FROM component_lifespan_estimates WHERE tenant_id = $1', [id]);
      await query('DELETE FROM predictive_assessments WHERE tenant_id = $1', [id]);
      await query('DELETE FROM structural_inspections WHERE tenant_id = $1', [id]);
      await query('DELETE FROM load_profiles WHERE tenant_id = $1', [id]);
      await query('DELETE FROM wear_assessments WHERE tenant_id = $1', [id]);
      await query('DELETE FROM hydraulic_diagnostics WHERE tenant_id = $1', [id]);
      await query('DELETE FROM excavator_checklists WHERE tenant_id = $1', [id]);
      await query('DELETE FROM heavy_equipment_profiles WHERE tenant_id = $1', [id]);
      await query('DELETE FROM root_cause_investigations WHERE tenant_id = $1', [id]);
      await query('DELETE FROM early_warnings WHERE tenant_id = $1', [id]);
      await query('DELETE FROM sensor_readings WHERE tenant_id = $1', [id]);
      await query('DELETE FROM engine_health_assessments WHERE tenant_id = $1', [id]);
      await query('DELETE FROM detected_faults WHERE tenant_id = $1', [id]);
      await query('DELETE FROM scan_subsystem_results WHERE tenant_id = $1', [id]);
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
    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-022 / M03: Never marks machine healthy when tests remain/unsupported; detects faults & restores engine health truthfully', async () => {
    // Incomplete + unsupported subsystem scan -> PARTIALLY_SCANNED_TESTS_REMAINING (never false healthy!)
    const partialScan = await request(srv.app)
      .post('/api/v1/diagnostics/scans/auto-full')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        machineId: priusMachineId,
        incompleteTests: ['Fuel Injector Balance Test'],
        unsupportedSystems: ['Immobilizer Cryptographic Security Module'],
        subsystems: [
          { subsystemName: 'Cooling System', status: 'PASS' },
          { subsystemName: 'Lubrication System', status: 'PASS' }
        ]
      });
    expect(partialScan.status).toBe(201);
    expect(partialScan.body.scan.all_supported_tests_completed).toBe(false);
    expect(partialScan.body.scan.overall_status).toBe('PARTIALLY_SCANNED_TESTS_REMAINING');
    expect(partialScan.body.engineHealth.restoration_verified_healthy).toBe(false);

    // Complete scan detecting engine overheating (suspected fault, NOT prematurely confirmed)
    const fullScan = await request(srv.app)
      .post('/api/v1/diagnostics/scans/auto-full')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        machineId: priusMachineId,
        subsystems: [
          { subsystemName: 'Cooling System', status: 'FAULT_DETECTED', evidence: { ectC: 116 } },
          { subsystemName: 'Fuel System', status: 'PASS' },
          { subsystemName: 'Lubrication System', status: 'PASS' },
          { subsystemName: 'Electrical System', status: 'PASS' },
          { subsystemName: 'Sensors', status: 'WARNING' },
          { subsystemName: 'Mechanical Condition', status: 'PASS' }
        ],
        detectedFaults: [
          {
            componentId: waterPumpId,
            faultCode: 'P26CB',
            subsystem: 'Engine Cooling System',
            title: 'Coolant Pump Actuator Stuck / Abnormal Flow',
            simpleExplanation: 'Engine temperature is rising above normal operating range because coolant flow is reduced.',
            technicalExplanation: 'P26CB indicates electric water pump speed deviation vs ECM duty command.',
            confirmationStatus: 'SUSPECTED_FAULT',
            severity: 'CRITICAL'
          }
        ]
      });
    expect(fullScan.status).toBe(201);
    expect(fullScan.body.scan.overall_status).toBe('FULLY_DIAGNOSED_FAULTS_FOUND');
    expect(fullScan.body.safetyNotice).toContain('CRITICAL FAULT');
    faultId = fullScan.body.detectedFaults[0].id;

    // Operator can clear DTCs without blockage (REQ-055), while immutable snapshot preserves unresolved fault
    const dtcClear = await request(srv.app)
      .post(`/api/v1/diagnostics/machines/${priusMachineId}/clear-dtc`)
      .set('Authorization', `Bearer ${opTokenA}`)
      .send({ reason: 'Resetting ECU code after coolant top-up check' });
    expect(dtcClear.status).toBe(200);
    expect(dtcClear.body.clearedOnHardwareBus).toBe(true);
    expect(dtcClear.body.snapshotFaultCount).toBeGreaterThanOrEqual(1);
    expect(dtcClear.body.safetyAdvisories.length).toBeGreaterThanOrEqual(1);
  });

  test('REQ-023 & REQ-024: Sensor cross-consistency detects cooling mismatch & Root-Cause Matrix blocks premature replacement until tested', async () => {
    // High ECT (115C) vs cold Radiator Outlet (38C) -> cross-sensor inconsistency + early warning
    const sensorRes = await request(srv.app)
      .post(`/api/v1/diagnostics/machines/${priusMachineId}/sensors/readings`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        readings: [
          { sensorName: 'Engine Coolant Temp (ECT)', sensorCategory: 'TEMPERATURE', measuredValue: 115, unit: 'C', specMin: 80, specMax: 98 },
          { sensorName: 'Radiator Outlet Temp', sensorCategory: 'TEMPERATURE', measuredValue: 38, unit: 'C', specMin: 60, specMax: 90 }
        ]
      });
    expect(sensorRes.status).toBe(201);
    expect(sensorRes.body.readings.every((r) => r.cross_sensor_inconsistency === true)).toBe(true);
    expect(sensorRes.body.warnings.some((w) => w.warning_type === 'CROSS_SENSOR_COOLING_INCONSISTENCY')).toBe(true);

    // Attempting to approve replacement WITHOUT physicalTestConfirmed MUST fail (422)
    const prematureReplace = await request(srv.app)
      .post(`/api/v1/diagnostics/faults/${faultId}/investigations`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        confirmedComponentId: waterPumpId,
        physicalTestConfirmed: false,
        replacementApproved: true,
        conclusion: 'Attempting immediate replacement without physical inspection'
      });
    expect(prematureReplace.status).toBe(422);
    expect(prematureReplace.body.error.code).toBe('PHYSICAL_TEST_REQUIRED_BEFORE_REPLACEMENT');

    // Structured multi-component investigation -> NOT_YET_CONFIRMED
    const invRes = await request(srv.app)
      .post(`/api/v1/diagnostics/faults/${faultId}/investigations`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        physicalTestConfirmed: false,
        replacementApproved: false,
        conclusion: 'Water pump flow abnormal; physical connector and impeller check required before replacement.',
        nextRequiredChecks: ['Verify 12V supply at Connector A24', 'Test PWM command response'],
        evidenceItems: [
          { componentName: 'Radiator', inspectionResult: 'REQUIRES_INSPECTION', notes: 'Lower hose cold compared to block' },
          { componentName: 'Cooling Fan', inspectionResult: 'NORMAL', notes: 'Fan spins at commanded RPM' },
          { componentName: 'Water Pump', inspectionResult: 'ABNORMAL_READINGS', notes: 'Zero RPM feedback despite 85% PWM duty' },
          { componentName: 'Thermostat', inspectionResult: 'REQUIRES_TESTING', notes: 'Check opening at 82C' }
        ]
      });
    expect(invRes.status).toBe(201);
    expect(invRes.body.replacementDecisionStatus).toBe('NOT_YET_CONFIRMED');
    investigationId = invRes.body.investigation.id;

    // Physical test confirms seized water pump -> approves replacement
    const confRes = await request(srv.app)
      .patch(`/api/v1/diagnostics/investigations/${investigationId}/confirm-evidence`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        originCategory: 'COMPONENT_FAILURE',
        confirmedComponentId: waterPumpId,
        physicalTestConfirmed: true,
        approveReplacement: true,
        conclusion: '12V/PWM present at connector A24; water pump rotor confirmed seized mechanically.'
      });
    expect(confRes.status).toBe(200);
    expect(confRes.body.investigation.replacement_approved).toBe(true);
  });

  test('REQ-025, REQ-026 & REQ-027: Heavy-Duty 15-Point CAT Excavator, Hydraulics, Wear, Load, Structural & Predictive Lifespan', async () => {
    const profRes = await request(srv.app)
      .post(`/api/v1/heavy-duty/machines/${catMachineId}/profile`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        equipmentCategory: 'EXCAVATION',
        ratedHydraulicPressureBar: 350,
        ratedLoadTonnes: 36.5,
        undercarriageType: 'Heavy Steel Triple-Grouser Track'
      });
    expect(profRes.status).toBe(201);

    // 15-Point CAT Excavator Investigation isolating DAMAGED_HOSE / HYDRAULIC_PUMP
    const items15 = EXCAVATOR_15_POINTS.map((pointCode) => {
      if (pointCode === 'HYDRAULIC_CYLINDERS') {
        return { pointCode, status: 'FAULT_DETECTED', severity: 'HIGH', notes: 'High-pressure hose weeping oil at boom cylinder junction' };
      }
      return { pointCode, status: 'NORMAL', severity: 'LOW', notes: 'Within Caterpillar operational tolerances' };
    });

    const excRes = await request(srv.app)
      .post(`/api/v1/heavy-duty/machines/${catMachineId}/excavator-15pt`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ items: items15 });
    expect(excRes.status).toBe(201);
    expect(excRes.body.isolatedSource).toBe('DAMAGED_HOSE');

    // Hydraulics critical pressure loss + oil overheating -> CRITICAL safety notification sent to assigned operator
    const hydRes = await request(srv.app)
      .post(`/api/v1/heavy-duty/machines/${catMachineId}/hydraulics`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        mainPumpPressureBar: 145,
        pilotPressureBar: 24,
        oilTempC: 98,
        flowRateLpm: 160,
        filterDifferentialBar: 4.1,
        cylinderLeakDetected: true
      });
    expect(hydRes.status).toBe(201);
    expect(hydRes.body.diagnostic.severity).toBe('CRITICAL');

    // Assigned CAT Operator receives critical alert notification
    const opNotif = await request(srv.app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${opTokenA}`);
    expect(opNotif.status).toBe(200);
    expect(opNotif.body.notifications.some((n) => n.category === 'CRITICAL_FAULT')).toBe(true);

    // Mechanical Wear + Load Overload + Structural Crack
    const wearRes = await request(srv.app)
      .post(`/api/v1/heavy-duty/machines/${catMachineId}/wear`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ componentGroup: 'TRACK_CHAINS', wearPercent: 78, vibrationMmS: 8.4, notes: 'Pin & bushing pitch elongation 78%' });
    expect(wearRes.status).toBe(201);
    expect(wearRes.body.wearAssessment.severity).toBe('HIGH');

    const loadRes = await request(srv.app)
      .post(`/api/v1/heavy-duty/machines/${catMachineId}/load`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ measuredLoadTonnes: 41.2, ratedCapacityTonnes: 36.5 });
    expect(loadRes.status).toBe(201);
    expect(loadRes.body.overloaded).toBe(true);

    const structRes = await request(srv.app)
      .post(`/api/v1/heavy-duty/machines/${catMachineId}/structural`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ structureZone: 'Boom Lower Weld Foot', crackDetected: true, corrosionLevel: 'MODERATE', findings: '45mm hairline fatigue crack near pivot lug' });
    expect(structRes.status).toBe(201);
    expect(structRes.body.structuralInspection.severity).toBe('CRITICAL');

    // Predictive Failure & Component Lifespan Evaluation (M09 + M30)
    const predRes = await request(srv.app)
      .post(`/api/v1/diagnostics/machines/${catMachineId}/predictive/evaluate`)
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(predRes.status).toBe(201);
    expect(predRes.body.predictions.length).toBeGreaterThanOrEqual(1);
    expect(predRes.body.componentLifespans.length).toBeGreaterThanOrEqual(3);

    // Tenant B isolation verification
    const crossDiag = await request(srv.app)
      .get(`/api/v1/heavy-duty/machines/${catMachineId}/dashboard`)
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(crossDiag.status).toBe(404);
  });
});
