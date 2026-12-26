'use strict';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { closePool, query } = require('../config/database');
const {
  decodeJ1939Dm1Hex,
  enrichDtcMetadata
} = require('../../../workshop-bridge/obd2-protocol');

const ROOT = path.resolve(__dirname, '..', '..', '..');

describe('Phase 113 — Intelligent Heavy-Duty & Vehicle Fault Detector, Connected Channels, Guided Repair & All-Dashboard Feedback Audit', () => {
  let app;
  let adminToken;
  let tenantId;
  let machineId;
  let heavyMachineId;
  let detectedFaultId;

  beforeAll(async () => {
    app = createApp();
    // Use an existing active tenant + admin or create a clean isolated test tenant
    const tRes = await query(
      `SELECT t.id AS tenant_id, u.id AS user_id, u.email, u.role_code
       FROM tenants t
       JOIN users u ON u.tenant_id = t.id
       WHERE t.status IN ('ACTIVE_TRIAL', 'ACTIVE_PAID')
         AND u.role_code = 'TENANT_ADMIN'
         AND u.account_status = 'ACTIVE'
         AND u.approval_status = 'APPROVED'
       ORDER BY t.created_at DESC LIMIT 1`
    );

    if (tRes.rows.length > 0) {
      tenantId = tRes.rows[0].tenant_id;
      const { signAccessToken } = require('../security/token.service');
      adminToken = signAccessToken({
        userId: tRes.rows[0].user_id,
        tenantId,
        roleCode: 'TENANT_ADMIN',
        competenceTier: 4
      });
    } else {
      throw new Error('No active tenant admin available in database for verification.');
    }

    // Pick or register a light vehicle and a heavy-duty machine
    const mRes = await query(
      `SELECT rm.id, mm.machine_category
       FROM registered_machines rm
       JOIN machine_models mm ON mm.id = rm.model_id
       WHERE rm.tenant_id = $1`,
      [tenantId]
    );
    machineId = mRes.rows[0]?.id || null;
    heavyMachineId = mRes.rows.find((r) => ['HEAVY_EQUIPMENT', 'TRUCK', 'INDUSTRIAL'].includes(r.machine_category))?.id || null;

    if (!machineId || !heavyMachineId) {
      const catRes = await request(app)
        .get('/api/v1/machines/catalog')
        .set('Authorization', `Bearer ${adminToken}`);
      const gens = catRes.body.generations || [];
      if (!machineId && gens[0]) {
        const reg = await request(app)
          .post('/api/v1/machines')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ generationId: gens[0].id, vinOrSerial: `P113-LT-${Date.now().toString().slice(-6)}`, productionYear: 2024 });
        machineId = reg.body.machine?.id;
      }
      const heavyGen = gens.find((g) => ['HEAVY_EQUIPMENT', 'TRUCK', 'INDUSTRIAL'].includes(g.machine_category)) || gens[0];
      if (!heavyMachineId && heavyGen) {
        const regH = await request(app)
          .post('/api/v1/machines')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ generationId: heavyGen.id, vinOrSerial: `P113-HD-${Date.now().toString().slice(-6)}`, productionYear: 2024 });
        heavyMachineId = regH.body.machine?.id;
      }
    }
  });

  afterAll(async () => {
    await closePool();
  });

  test('1. SAE J1939 DM1 hex decoder & heavy-duty/OBD-II fault intelligence catalog resolve rich root causes & fix steps', () => {
    // DM1 payload: [Lamp1=0x04, Lamp2=0x00, SPN=110 (0x6E, 0x00), FMI=0 (0x00), OC=0x01]
    const decoded = decodeJ1939Dm1Hex('04006E000001');
    expect(decoded).toContain('SPN110-FMI0');

    const j1939Meta = enrichDtcMetadata('SPN110-FMI0');
    expect(j1939Meta.protocolFamily).toBe('SAE_J1939');
    expect(j1939Meta.severity).toBe('CRITICAL');
    expect(j1939Meta.fixSteps.length).toBeGreaterThanOrEqual(4);
    expect(j1939Meta.rootCauses.length).toBeGreaterThanOrEqual(3);

    const dynamicSpn = enrichDtcMetadata('SPN1761-FMI1');
    expect(dynamicSpn.protocolFamily).toBe('SAE_J1939');
    expect(dynamicSpn.fixSteps.length).toBeGreaterThanOrEqual(4);

    const catMeta = enrichDtcMetadata('CAT-CID0110-FMI03');
    expect(catMeta.protocolFamily).toBe('OEM_HEAVY_DUTY');
    expect(catMeta.fixSteps.length).toBeGreaterThanOrEqual(4);

    const railMeta = enrichDtcMetadata('P0087');
    expect(railMeta.subsystemName).toContain('Fuel');
    expect(railMeta.safetyInstruction).toContain('NEVER');
  });

  test('2. POST /api/v1/diagnostics/dtc-lookup returns instant intelligent root-cause & fix guidance for heavy-duty and vehicle codes', async () => {
    const res = await request(app)
      .post('/api/v1/diagnostics/dtc-lookup')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ faultCode: 'SPN3719-FMI0', machineId: heavyMachineId });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.guide.dtcCode).toBe('SPN3719-FMI0');
    expect(res.body.guide.fixSteps.length).toBeGreaterThanOrEqual(4);
    expect(res.body.guide.safetyInstruction).toBeTruthy();
  });

  test('3. VCI Hardware Bridge ingests heavy-duty J1939 DM1 + 24V telemetry and returns intelligent fix guides', async () => {
    const res = await request(app)
      .post('/api/v1/devices/vci-bridge/ingest-scan')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        machineId: heavyMachineId,
        transportType: 'LOCAL_BRIDGE_J1939',
        adapterName: 'Heavy-Duty J1939 9-Pin VCI Bridge',
        protocolDetected: 'SAE_J1939',
        busVoltageV: 21.4,
        activeDtcs: ['SPN5246-FMI0'],
        rawDtcHex: { j1939Dm1: '04006E000001' },
        liveSensors: [
          { pid: 'SPN110', sensorName: 'Engine Coolant Temperature', value: 112, unit: '°C', minNormal: 70, maxNormal: 102 }
        ]
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.vciBridgeSummary.activeDtcsCount).toBeGreaterThanOrEqual(2);
    expect(res.body.vciBridgeSummary.abnormalSensorsCount).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(res.body.intelligentFixGuides)).toBe(true);
    expect(res.body.intelligentFixGuides.length).toBeGreaterThanOrEqual(2);
    expect(res.body.detectedFaults.length).toBeGreaterThanOrEqual(2);
    detectedFaultId = res.body.detectedFaults[0].id;
  });

  test('4. GET /api/v1/diagnostics/faults/:faultId returns enriched intelligentGuide, workflows & verifications; repair workflow builds non-generic steps', async () => {
    expect(detectedFaultId).toBeTruthy();

    const caseRes = await request(app)
      .post('/api/v1/repair/cases')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ faultId: detectedFaultId });
    expect(caseRes.status).toBe(201);
    const caseId = caseRes.body.faultCase.id;

    const wfRes = await request(app)
      .post(`/api/v1/repair/cases/${caseId}/workflows`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(wfRes.status).toBe(201);
    expect(wfRes.body.steps.length).toBeGreaterThanOrEqual(4);
    expect(wfRes.body.steps.some((s) => /SPN|Coolant|SCR|Safety|Pinpoint/i.test(s.title))).toBe(true);

    const detailRes = await request(app)
      .get(`/api/v1/diagnostics/faults/${detectedFaultId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.intelligentGuide).toBeTruthy();
    expect(detailRes.body.intelligentGuide.fixSteps.length).toBeGreaterThanOrEqual(4);
    expect(detailRes.body.workflows.length).toBeGreaterThanOrEqual(1);
    expect(detailRes.body.workflows[0].steps.length).toBeGreaterThanOrEqual(4);
  });

  test('5. Frontend audit: zero hardcoded fake PASS scans, zero native title= tooltips, all 6 dashboards listen to live telemetry:scan-completed', () => {
    const cablePanel = fs.readFileSync(path.join(ROOT, 'frontend/src/components/CableAndDiagnosticsPanel.jsx'), 'utf8');
    expect(cablePanel).toContain('/devices/connections/connect');
    expect(cablePanel).toContain('/diagnostics/dtc-lookup');
    expect(cablePanel).toContain('engineHealth?.assessments?.[0]');
    expect(cablePanel).toContain('res.snapshotFaultCount');
    expect(cablePanel).not.toContain('res.clearedFaultCount');
    expect(cablePanel).not.toContain("subsystemName: 'Powertrain ECU', status: 'PASS', evidence: { voltageV: 13.7 }");

    const heavyPanel = fs.readFileSync(path.join(ROOT, 'frontend/src/components/HeavyDutyPanel.jsx'), 'utf8');
    expect(heavyPanel).toContain('/hydraulics');
    expect(heavyPanel).toContain('/wear');
    expect(heavyPanel).toContain('/load');
    expect(heavyPanel).toContain('/structural');
    expect(heavyPanel).toContain('/profile');

    const faultPage = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/details/FaultDetailPage.jsx'), 'utf8');
    expect(faultPage).toContain('Start Guided Fix Workflow');
    expect(faultPage).toContain('/repair/cases');
    expect(faultPage).toContain('/investigations');
    expect(faultPage).toContain('/verify');

    const dashboards = [
      'AdminDashboard.jsx',
      'EngineerDashboard.jsx',
      'MechanicDashboard.jsx',
      'ManufacturerTechDashboard.jsx',
      'OperatorDashboard.jsx',
      'VehicleOwnerDashboard.jsx'
    ];
    for (const file of dashboards) {
      const src = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/dashboards', file), 'utf8');
      expect(src).toContain('telemetry:scan-completed');
    }

    // Verify Admin & Mechanic dashboards now include HeavyDutyPanel
    const adminSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/dashboards/AdminDashboard.jsx'), 'utf8');
    const mechSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/dashboards/MechanicDashboard.jsx'), 'utf8');
    expect(adminSrc).toContain('HeavyDutyPanel');
    expect(mechSrc).toContain('HeavyDutyPanel');

    // Enforce zero native HTML title= tooltips across all modified frontend files
    const modifiedFrontend = [
      'frontend/src/components/CableAndDiagnosticsPanel.jsx',
      'frontend/src/components/WorkshopVciBridgePanel.jsx',
      'frontend/src/components/HeavyDutyPanel.jsx',
      'frontend/src/components/RepairAndVerificationPanel.jsx',
      'frontend/src/pages/details/FaultDetailPage.jsx',
      'frontend/src/pages/details/MachineDetailPage.jsx',
      ...dashboards.map((d) => `frontend/src/pages/dashboards/${d}`)
    ];
    for (const rel of modifiedFrontend) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(content).not.toMatch(/<[a-z][^>]*\stitle=/);
    }
  });
});
