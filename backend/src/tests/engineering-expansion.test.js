'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');

describe('Phase 18 — Blueprint Expansion I: Physical Tests, Instruments, J1708/J2534/ISO22900, Fault Families, Knowledge Centre, Wiring, Fleet History & OEM Coverage Matrix (REQ-081..086, REQ-089, REQ-090)', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let engTokenA;
  let engTokenB;
  let actrosMachineId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    for (const code of ['GBS-P18-A', 'GBS-P18-B']) {
      await query('DELETE FROM instrument_readings WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM physical_test_results WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM digital_twins WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM registered_machines WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM activity_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM user_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM tenants WHERE tenant_code = $1', [code]);
    }

    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P18A', 'GBS-P18-A', 'INS-2026-P18A', 'SUB-2026-P18A', 'Phase 18 Engineering Workshop A', 'ACTIVE_PAID')
       RETURNING id`
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P18B', 'GBS-P18-B', 'INS-2026-P18B', 'SUB-2026-P18B', 'Phase 18 Fleet B', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const passHash = await hashPassword('EngPhase18#2026');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Lead Engineer P18 A', 'eng-a@p18.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Lead Engineer P18 B', 'eng-b@p18.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantBId, passHash]
    );

    const mbMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id
       FROM machine_models mm
       JOIN machine_generations mg ON mg.model_id = mm.id
       WHERE mm.model_code = 'MB-ACTROS-MP5' LIMIT 1`
    );
    expect(mbMeta.rows.length).toBe(1);

    const mRes = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, registration_plate, production_year, odometer_km)
       VALUES ($1, $2, $3, 'W1T96340310998877', 'GT-963-26', 2023, 142500)
       RETURNING id`,
      [tenantAId, mbMeta.rows[0].model_id, mbMeta.rows[0].gen_id]
    );
    actrosMachineId = mRes.rows[0].id;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    engTokenA = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-P18-A', roleCode: 'ENGINEER', email: 'eng-a@p18.local', password: 'EngPhase18#2026'
    })).body.accessToken;

    engTokenB = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-P18-B', roleCode: 'ENGINEER', email: 'eng-b@p18.local', password: 'EngPhase18#2026'
    })).body.accessToken;
  });

  afterAll(async () => {
    for (const id of [tenantAId, tenantBId]) {
      await query('DELETE FROM instrument_readings WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM physical_test_results WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM digital_twins WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM registered_machines WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM activity_logs WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [id]).catch(() => {});
    }
    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-083 & REQ-090: Protocol Hub includes J1708/J1587, J2534 & ISO 22900, and OEM Coverage Matrix covers Mercedes-Benz, Nissan, Mitsubishi, Isuzu & MAN with truthful statuses', async () => {
    const protoRes = await request(srv.app)
      .get('/api/v1/devices/protocols')
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(protoRes.status).toBe(200);
    const codes = protoRes.body.protocols.map((p) => p.code);
    expect(codes).toContain('SAE_J1708_J1587');
    expect(codes).toContain('SAE_J2534');
    expect(codes).toContain('ISO_22900_MVCI');

    const covRes = await request(srv.app)
      .get('/api/v1/engineering/coverage-matrix')
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(covRes.status).toBe(200);
    const mfrCodes = covRes.body.matrix.map((m) => m.manufacturer_code);
    for (const requiredMfr of ['MERCEDES_BENZ', 'NISSAN', 'MITSUBISHI', 'ISUZU', 'MAN']) {
      expect(mfrCodes).toContain(requiredMfr);
    }
    expect(covRes.body.summary.testedVerified).toBeGreaterThanOrEqual(5);
    expect(covRes.body.summary.partiallyTested).toBeGreaterThanOrEqual(1);
    expect(covRes.body.summary.untestedPlanned).toBeGreaterThanOrEqual(1);
  });

  test('REQ-081 & REQ-082: Guided Physical Tests compare against OEM specs truthfully, Instrument Readings store manual/bridge measurements, and cross-tenant isolation returns 404', async () => {
    const protos = await request(srv.app)
      .get('/api/v1/engineering/physical-tests/protocols')
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(protos.status).toBe(200);
    expect(protos.body.protocols.length).toBeGreaterThanOrEqual(8);

    const dpfProto = protos.body.protocols.find((p) => p.test_code === 'PT-EMISS-DPF-DIFF');
    expect(dpfProto).toBeTruthy();

    // Out-of-spec DPF differential pressure (12.4 kPa vs 0.5-3.5 kPa) -> FAIL_CRITICAL
    const failRes = await request(srv.app)
      .post('/api/v1/engineering/physical-tests/results')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        machineId: actrosMachineId,
        protocolId: dpfProto.id,
        measuredValue: 12.4,
        technicianNotes: 'Severe soot backpressure confirmed on manometer'
      });
    expect(failRes.status).toBe(201);
    expect(failRes.body.specComparison.verdict).toBe('FAIL_CRITICAL');
    expect(failRes.body.specComparison.withinOemSpec).toBe(false);
    expect(failRes.body.linkedWiringDiagram.docCode).toBe('WD-MB-ACTROS-SCR');

    // In-spec DPF differential pressure (1.8 kPa) -> PASS
    const passRes = await request(srv.app)
      .post('/api/v1/engineering/physical-tests/results')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        machineId: actrosMachineId,
        protocolId: dpfProto.id,
        measuredValue: 1.8
      });
    expect(passRes.status).toBe(201);
    expect(passRes.body.specComparison.verdict).toBe('PASS');

    // Record Multimeter & Thermal Camera readings (manual + bridge) linked to wiring diagram
    const instrRes = await request(srv.app)
      .post('/api/v1/engineering/instruments/readings')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        machineId: actrosMachineId,
        instrumentType: 'MULTIMETER',
        captureMode: 'MANUAL_ENTRY',
        parameterName: 'ACM3 5V Reference Voltage',
        measuredValue: 5.01,
        unit: 'V',
        specMin: 4.85,
        specMax: 5.15,
        probeLocation: 'X2-DPF Pin 1',
        wiringDiagramId: failRes.body.linkedWiringDiagram.id
      });
    expect(instrRes.status).toBe(201);
    expect(instrRes.body.reading.within_spec).toBe(true);

    const thermalRes = await request(srv.app)
      .post('/api/v1/engineering/instruments/readings')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        machineId: actrosMachineId,
        instrumentType: 'THERMAL_CAMERA',
        captureMode: 'HARDWARE_BRIDGE',
        parameterName: 'DPF Outlet Shell Temperature',
        measuredValue: 385,
        unit: 'C',
        specMin: 180,
        specMax: 320,
        waveformOrThermalPayload: { hotspotC: 385, ambientC: 31 }
      });
    expect(thermalRes.status).toBe(201);
    expect(thermalRes.body.reading.within_spec).toBe(false);

    // Cross-tenant isolation: Tenant B CANNOT submit physical tests or instrument readings for Tenant A's Actros
    const crossTest = await request(srv.app)
      .post('/api/v1/engineering/physical-tests/results')
      .set('Authorization', `Bearer ${engTokenB}`)
      .send({ machineId: actrosMachineId, protocolId: dpfProto.id, measuredValue: 2.0 });
    expect(crossTest.status).toBe(404);
  });

  test('REQ-084, REQ-085, REQ-086 & REQ-089: Expanded Fault Families classify DTCs to wiring diagrams, Knowledge Centre returns full versioned docs, and Fleet History aggregates multi-machine records', async () => {
    const classifyRes = await request(srv.app)
      .post('/api/v1/engineering/fault-families/classify')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ dtcCode: 'P2002', machineId: actrosMachineId });
    expect(classifyRes.status).toBe(200);
    expect(classifyRes.body.matched).toBe(true);
    expect(classifyRes.body.faultFamily.family_category).toBe('EMISSIONS_DPF_EGR_SCR');
    expect(classifyRes.body.recommendedPhysicalTests.some((t) => t.test_code === 'PT-EMISS-DPF-DIFF')).toBe(true);
    expect(classifyRes.body.linkedWiringDocuments.some((d) => d.doc_code === 'WD-MB-ACTROS-SCR')).toBe(true);

    // Wiring diagnostics directly linked to Actros MP5 generation diagrams
    const wiringRes = await request(srv.app)
      .get(`/api/v1/engineering/wiring-diagnostics?machineId=${actrosMachineId}`)
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(wiringRes.status).toBe(200);
    expect(wiringRes.body.exactGenerationDiagramAvailable).toBe(true);
    expect(wiringRes.body.wiringDiagrams.some((d) => d.doc_code === 'WD-MB-ACTROS-SCR')).toBe(true);

    // Knowledge Centre document detail lookup
    const scrDocId = wiringRes.body.wiringDiagrams.find((d) => d.doc_code === 'WD-MB-ACTROS-SCR').id;
    const docDetail = await request(srv.app)
      .get(`/api/v1/engineering/knowledge/${scrDocId}`)
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(docDetail.status).toBe(200);
    expect(docDetail.body.document.circuit_pinouts.length).toBeGreaterThanOrEqual(3);

    // Fleet Management & Multi-Machine Diagnostic History Centre
    const fleetA = await request(srv.app)
      .get('/api/v1/engineering/fleet/history')
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(fleetA.status).toBe(200);
    expect(fleetA.body.summary.totalMachines).toBe(1);
    expect(fleetA.body.summary.totalPhysicalTests).toBe(2);
    expect(fleetA.body.summary.totalInstrumentReadings).toBe(2);

    // Tenant B Fleet History is strictly isolated (0 machines)
    const fleetB = await request(srv.app)
      .get('/api/v1/engineering/fleet/history')
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(fleetB.status).toBe(200);
    expect(fleetB.body.summary.totalMachines).toBe(0);
  });
});
