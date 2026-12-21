'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');

describe('Phase 5 — Universal Connection, Visual Cable ID, Protocol Hub, Hardware Safety & Motherboard/Signal Intelligence', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let mechTokenA;
  let engTokenB;
  let priusMachineId;
  let catMachineId;
  let obdCableId;
  let j1939CableId;
  let hardwareDeviceId;
  let connectionId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    for (const code of ['GBS-DEV5-A', 'GBS-DEV5-B']) {
      await query('DELETE FROM signal_captures WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM motherboard_readings WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM active_test_authorizations WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM device_connections WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM hardware_devices WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM registered_machines WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM activity_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM security_events WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM user_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM tenants WHERE tenant_code = $1', [code]);
    }

    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-DEV5A', 'GBS-DEV5-A', 'INS-2026-DEV5A', 'SUB-2026-DEV5A', 'Phase 5 Diagnostic Garage A', 'ACTIVE_PAID')
       RETURNING id`
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-DEV5B', 'GBS-DEV5-B', 'INS-2026-DEV5B', 'SUB-2026-DEV5B', 'Phase 5 Heavy Fleet B', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const passHash = await hashPassword('DiagPass#2026');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'MECHANIC', 'Mechanic Alpha', 'mech-a@dev5.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Engineer Beta', 'eng-b@dev5.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantBId, passHash]
    );

    const priusMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id
       FROM machine_models mm
       JOIN machine_generations mg ON mg.model_id = mm.id
       WHERE mm.model_code = 'TOYOTA-PRIUS-XW60' LIMIT 1`
    );
    const catMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id
       FROM machine_models mm
       JOIN machine_generations mg ON mg.model_id = mm.id
       WHERE mm.model_code = 'CAT-336-GC' LIMIT 1`
    );

    const mPrius = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, registration_plate, production_year, operating_hours, odometer_km)
       VALUES ($1, $2, $3, 'JTDKARFP9P3000101', 'GR-5501-26', 2024, 920, 31400)
       RETURNING id`,
      [tenantAId, priusMeta.rows[0].model_id, priusMeta.rows[0].gen_id]
    );
    const mCat = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, operating_hours)
       VALUES ($1, $2, $3, 'CAT0336GCX009812', 2023, 2480)
       RETURNING id`,
      [tenantAId, catMeta.rows[0].model_id, catMeta.rows[0].gen_id]
    );
    priusMachineId = mPrius.rows[0].id;
    catMachineId = mCat.rows[0].id;

    const cablesRes = await query('SELECT id, cable_code FROM diagnostic_cables');
    obdCableId = cablesRes.rows.find((c) => c.cable_code === 'GBS-CBL-OBD2-16P').id;
    j1939CableId = cablesRes.rows.find((c) => c.cable_code === 'GBS-CBL-J1939-9P').id;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const loginA = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-DEV5-A',
      roleCode: 'MECHANIC',
      email: 'mech-a@dev5.local',
      password: 'DiagPass#2026'
    });
    mechTokenA = loginA.body.accessToken;

    const loginB = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-DEV5-B',
      roleCode: 'ENGINEER',
      email: 'eng-b@dev5.local',
      password: 'DiagPass#2026'
    });
    engTokenB = loginB.body.accessToken;
  });

  afterAll(async () => {
    for (const id of [tenantAId, tenantBId]) {
      await query('DELETE FROM signal_captures WHERE tenant_id = $1', [id]);
      await query('DELETE FROM motherboard_readings WHERE tenant_id = $1', [id]);
      await query('DELETE FROM active_test_authorizations WHERE tenant_id = $1', [id]);
      await query('DELETE FROM device_connections WHERE tenant_id = $1', [id]);
      await query('DELETE FROM hardware_devices WHERE tenant_id = $1', [id]);
      await query('DELETE FROM registered_machines WHERE tenant_id = $1', [id]);
      await query('DELETE FROM activity_logs WHERE tenant_id = $1', [id]);
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [id]);
      await query('DELETE FROM security_events WHERE tenant_id = $1', [id]);
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [id]);
      await query('DELETE FROM users WHERE tenant_id = $1', [id]);
      await query('DELETE FROM tenants WHERE id = $1', [id]);
    }
    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-014 / M01: Visual Diagnostic Cable & Vehicle Port matching distinguishes Prius OBD-II vs CAT J1939 and discloses undocumented ports', async () => {
    const priusMatch = await request(srv.app)
      .get(`/api/v1/devices/cables/match?machineId=${priusMachineId}`)
      .set('Authorization', `Bearer ${mechTokenA}`);
    expect(priusMatch.status).toBe(200);
    expect(priusMatch.body.portLocationDocumented).toBe(true);
    expect(priusMatch.body.compatibleCables.some((c) => c.cable_code === 'GBS-CBL-OBD2-16P')).toBe(true);
    expect(priusMatch.body.portLocations[0].port_zone).toContain('Footwell');

    const catMatch = await request(srv.app)
      .get(`/api/v1/devices/cables/match?machineId=${catMachineId}`)
      .set('Authorization', `Bearer ${mechTokenA}`);
    expect(catMatch.status).toBe(200);
    expect(catMatch.body.compatibleCables.some((c) => c.cable_code === 'GBS-CBL-J1939-9P')).toBe(true);
    expect(catMatch.body.compatibleCables.some((c) => c.cable_code === 'GBS-CBL-CAT-14P')).toBe(true);
    expect(catMatch.body.incompatibleCables.some((c) => c.cableCode === 'GBS-CBL-OBD2-16P')).toBe(true);

    // Generation without documented port image truthfully sets portLocationDocumented = false
    const siemensGen = await query("SELECT id FROM machine_generations WHERE generation_code = 'GEN-1LE1-IE4' LIMIT 1");
    const undocMatch = await request(srv.app)
      .get(`/api/v1/devices/cables/match?generationId=${siemensGen.rows[0].id}`)
      .set('Authorization', `Bearer ${mechTokenA}`);
    expect(undocMatch.status).toBe(200);
    expect(undocMatch.body.portLocationDocumented).toBe(false);
    expect(undocMatch.body.verificationNotice).toBeTruthy();
  });

  test('REQ-015 / M27: Protocol Adapter Hub lists all 7 standards, checks compatibility truthfully & expands OEM protocol packages', async () => {
    const hub = await request(srv.app)
      .get('/api/v1/devices/protocols')
      .set('Authorization', `Bearer ${mechTokenA}`);
    expect(hub.status).toBe(200);
    expect(hub.body.protocols.length).toBeGreaterThanOrEqual(10);

    const catJ1939 = await request(srv.app)
      .post('/api/v1/devices/protocols/compatibility')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({ machineId: catMachineId, protocolCode: 'SAE_J1939' });
    expect(catJ1939.status).toBe(200);
    expect(catJ1939.body.supported).toBe(true);
    expect(catJ1939.body.unsupportedFunctionsDisclosure.length).toBeGreaterThanOrEqual(1);

    // Expand Komatsu OEM package dynamically
    const komatsuMfr = await query("SELECT id FROM manufacturers WHERE code = 'KOMATSU' LIMIT 1");
    const pkgRes = await request(srv.app)
      .post('/api/v1/devices/protocols/packages')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        manufacturerId: komatsuMfr.rows[0].id,
        protocolCode: 'SAE_J1939',
        requiresOemLicense: false,
        supportedFunctions: ['Komatsu Engine SPN/FMI', 'VHMS Hydraulic Pressures'],
        unsupportedFunctionsDisclosure: ['Proprietary KOMTRAX Security Key'],
        packageVersion: '2026.2'
      });
    expect(pkgRes.status).toBe(201);
    expect(pkgRes.body.protocolPackage.package_version).toBe('2026.2');
  });

  test('REQ-016 / M35 & M01: Hardware registry defaults READ_ONLY, blocks wrong cable, handles truthful AWAITING_HANDSHAKE vs verified frame & unlocks active test with advisories', async () => {
    // Register Universal Diagnostic Interface in READ_ONLY mode
    const hwRes = await request(srv.app)
      .post('/api/v1/devices/hardware')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        hardwareCategory: 'UNIVERSAL_DIAGNOSTIC_INTERFACE',
        serialNumber: 'GBS-UDI-2026-0042',
        firmwareVersion: 'v4.8.1'
      });
    expect(hwRes.status).toBe(201);
    expect(hwRes.body.device.operation_mode).toBe('READ_ONLY');
    expect(hwRes.body.device.connection_state).toBe('AWAITING_HARDWARE_INTERFACE');
    hardwareDeviceId = hwRes.body.device.id;

    // Attempting to connect 16-pin passenger OBD-II cable to CAT 336 Excavator MUST be blocked (422)
    const wrongCable = await request(srv.app)
      .post('/api/v1/devices/connections/connect')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        machineId: catMachineId,
        cableId: obdCableId,
        hardwareDeviceId,
        protocolCode: 'SAE_J1939'
      });
    expect(wrongCable.status).toBe(422);
    expect(wrongCable.body.error.code).toBe('CABLE_MISMATCH_BLOCKED');

    // Correct CAT J1939 cable WITHOUT physical bridge/frame -> truthful AWAITING_HANDSHAKE (never fakes connected!)
    const awaitingConn = await request(srv.app)
      .post('/api/v1/devices/connections/connect')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        machineId: catMachineId,
        cableId: j1939CableId,
        hardwareDeviceId,
        protocolCode: 'SAE_J1939'
      });
    expect(awaitingConn.status).toBe(201);
    expect(awaitingConn.body.connection.connection_status).toBe('AWAITING_HANDSHAKE');
    expect(awaitingConn.body.connection.handshake_verified).toBe(false);

    // Correct OBD-II cable WITH verified hardware telemetry frame -> CONNECTED_READ_ONLY
    const verifiedConn = await request(srv.app)
      .post('/api/v1/devices/connections/connect')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        machineId: priusMachineId,
        cableId: obdCableId,
        hardwareDeviceId,
        protocolCode: 'CAN_FD',
        handshakeFrame: { busDetected: true, busVoltageV: 12.6 }
      });
    expect(verifiedConn.status).toBe(201);
    expect(verifiedConn.body.connection.connection_status).toBe('CONNECTED_READ_ONLY');
    expect(verifiedConn.body.connection.handshake_verified).toBe(true);
    connectionId = verifiedConn.body.connection.id;

    // Mechanic can authorize bidirectional active testing (REQ-055 unrestricted) and receives non-blocking safety advisories
    const activeRes = await request(srv.app)
      .post(`/api/v1/devices/hardware/${hardwareDeviceId}/authorize-active-test`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        machineId: priusMachineId,
        testProcedureCode: 'WATER_PUMP_PWM_SWEEP',
        oemProcedureReference: 'TOYOTA-M20A-COOLING-ACT-04',
        safetyIsolationConfirmed: true,
        durationMinutes: 15
      });
    expect(activeRes.status).toBe(201);
    expect(activeRes.body.device.operation_mode).toBe('AUTHORIZED_ACTIVE_TEST');
    expect(activeRes.body.safetyAdvisories.length).toBeGreaterThanOrEqual(1);

    // Revert cleanly back to READ_ONLY
    const revRes = await request(srv.app)
      .post(`/api/v1/devices/hardware/${hardwareDeviceId}/revert-read-only`)
      .set('Authorization', `Bearer ${mechTokenA}`);
    expect(revRes.status).toBe(200);
    expect(revRes.body.device.operation_mode).toBe('READ_ONLY');
  });

  test('REQ-017 / M02 & Tenant Isolation: Motherboard & Signal Analyzer Intelligence detect electrical/bus faults & isolate tenants', async () => {
    const mbRes = await request(srv.app)
      .post('/api/v1/devices/motherboard/readings')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        machineId: priusMachineId,
        connectionId,
        boardIdentifier: 'TOYOTA-ECM-MAIN-PCB',
        voltageV: 9.4,
        expectedVoltageMinV: 11.8,
        expectedVoltageMaxV: 14.7,
        currentA: 2.1,
        resistanceOhm: 0.4,
        boardTempC: 94.5,
        busIntegrityStatus: 'INTERMITTENT'
      });
    expect(mbRes.status).toBe(201);
    expect(mbRes.body.assessment.healthy).toBe(false);
    expect(mbRes.body.assessment.anomalyCount).toBe(3);

    const sigRes = await request(srv.app)
      .post('/api/v1/devices/signals/captures')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({
        machineId: priusMachineId,
        channelName: 'CAN_FD_HIGH_CH1',
        sampleRateHz: 5000000,
        peakVoltageV: 6.4,
        expectedMaxPeakVoltageV: 4.5,
        frequencyHz: 500000,
        waveformSummary: { ringingMv: 620 }
      });
    expect(sigRes.status).toBe(201);
    expect(sigRes.body.capture.anomaly_detected).toBe(true);

    // Tenant B Engineer MUST NOT access Tenant A's machine cables, readings, or signals
    const crossCable = await request(srv.app)
      .get(`/api/v1/devices/cables/match?machineId=${priusMachineId}`)
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(crossCable.status).toBe(404);

    const crossMb = await request(srv.app)
      .get(`/api/v1/devices/motherboard/${priusMachineId}/readings`)
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(crossMb.status).toBe(404);

    const discRes = await request(srv.app)
      .post(`/api/v1/devices/connections/${connectionId}/disconnect`)
      .set('Authorization', `Bearer ${mechTokenA}`);
    expect(discRes.status).toBe(200);
    expect(discRes.body.connection.connection_status).toBe('DISCONNECTED');
  });
});
