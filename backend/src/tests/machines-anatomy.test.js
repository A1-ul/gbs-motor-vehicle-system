'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');

describe('Phase 6 — Machine Registry, Versioned Generations, MAAIE Anatomy, 3D Exploded Twin & Sequences', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let adminTokenA;
  let engTokenA;
  let engTokenB;

  let priusGenId;
  let audiGenId;
  let siemensGenId;
  let priusMachineId;
  let siemensMachineId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    for (const code of ['GBS-MAAIE-A', 'GBS-MAAIE-B']) {
      await query('DELETE FROM component_failure_history WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM digital_twins WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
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
       VALUES ('TEN-2026-MAAIEA', 'GBS-MAAIE-A', 'INS-2026-MAAIEA', 'SUB-2026-MAAIEA', 'MAAIE Engineering Center A', 'ACTIVE_PAID')
       RETURNING id`
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-MAAIEB', 'GBS-MAAIE-B', 'INS-2026-MAAIEB', 'SUB-2026-MAAIEB', 'MAAIE Fleet B', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const passHash = await hashPassword('MaaiePass#2026');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'TENANT_ADMIN', 'Admin MAAIE A', 'adm-a@maaie.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Engineer MAAIE A', 'eng-a@maaie.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Engineer MAAIE B', 'eng-b@maaie.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantBId, passHash]
    );

    const gens = await query(
      `SELECT id, generation_code FROM machine_generations
       WHERE generation_code IN ('GEN-2023-XW60', 'GEN-2026-MLBEVO', 'GEN-1LE1-IE4')`
    );
    priusGenId = gens.rows.find((g) => g.generation_code === 'GEN-2023-XW60').id;
    audiGenId = gens.rows.find((g) => g.generation_code === 'GEN-2026-MLBEVO').id;
    siemensGenId = gens.rows.find((g) => g.generation_code === 'GEN-1LE1-IE4').id;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const loginAdmA = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-MAAIE-A',
      roleCode: 'TENANT_ADMIN',
      email: 'adm-a@maaie.local',
      password: 'MaaiePass#2026'
    });
    adminTokenA = loginAdmA.body.accessToken;

    const loginEngA = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-MAAIE-A',
      roleCode: 'ENGINEER',
      email: 'eng-a@maaie.local',
      password: 'MaaiePass#2026'
    });
    engTokenA = loginEngA.body.accessToken;

    const loginEngB = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-MAAIE-B',
      roleCode: 'ENGINEER',
      email: 'eng-b@maaie.local',
      password: 'MaaiePass#2026'
    });
    engTokenB = loginEngB.body.accessToken;
  });

  afterAll(async () => {
    for (const id of [tenantAId, tenantBId]) {
      await query('DELETE FROM component_failure_history WHERE tenant_id = $1', [id]);
      await query('DELETE FROM digital_twins WHERE tenant_id = $1', [id]);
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

  test('REQ-018: Version-controlled machine registration rejects mismatched generation year and auto-provisions Digital Twin', async () => {
    const catRes = await request(srv.app)
      .get('/api/v1/machines/catalog')
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(catRes.status).toBe(200);
    expect(catRes.body.manufacturers.length).toBeGreaterThanOrEqual(15);

    // Registering a 2012 vehicle against GEN-2023-XW60 (2023-2026) MUST fail with 422 GENERATION_YEAR_MISMATCH
    const badYear = await request(srv.app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        generationId: priusGenId,
        vinOrSerial: 'JTDKN3DU0C0000099',
        productionYear: 2012,
        operatingHours: 3200
      });
    expect(badYear.status).toBe(422);
    expect(badYear.body.error.code).toBe('GENERATION_YEAR_MISMATCH');

    // Valid year inside generation succeeds and creates Digital Machine Twin automatically
    const regPrius = await request(srv.app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        generationId: priusGenId,
        vinOrSerial: 'JTDKARFP9P3999001',
        registrationPlate: 'GW-2026-GBS',
        productionYear: 2024,
        operatingHours: 450,
        odometerKm: 18500
      });
    expect(regPrius.status).toBe(201);
    expect(regPrius.body.machine.generation_id).toBe(priusGenId);
    expect(regPrius.body.digitalTwin).toBeTruthy();
    priusMachineId = regPrius.body.machine.id;

    // Also register Siemens Industrial Induction Motor for smallest-part bearing localization test
    const regSiemens = await request(srv.app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        generationId: siemensGenId,
        vinOrSerial: 'SIEMENS-1LE1-IND-004',
        productionYear: 2024,
        operatingHours: 6400
      });
    expect(regSiemens.status).toBe(201);
    siemensMachineId = regSiemens.body.machine.id;
  });

  test('REQ-019: Generation anatomy overview reveals hierarchical systems, blueprints & truthful missing OEM disclosures', async () => {
    const priusOverview = await request(srv.app)
      .get(`/api/v1/anatomy/generations/${priusGenId}/overview`)
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(priusOverview.status).toBe(200);
    expect(priusOverview.body.documentationStatus).toBe('VERIFIED_COMPLETE');
    expect(priusOverview.body.totalComponents).toBeGreaterThanOrEqual(5);
    expect(priusOverview.body.totalConnections).toBeGreaterThanOrEqual(3);

    // Audi MLB Evo blueprint is PARTIAL_DISCLOSED and must expose missing OEM specifications truthfully
    const audiOverview = await request(srv.app)
      .get(`/api/v1/anatomy/generations/${audiGenId}/overview`)
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(audiOverview.status).toBe(200);
    expect(audiOverview.body.documentationStatus).toBe('PARTIAL_DISCLOSED');
    expect(audiOverview.body.missingSpecificationDisclosures.length).toBeGreaterThanOrEqual(1);
  });

  test('REQ-020 & REQ-021: 3D Exploded View, Component Digital Identity, Connection Graph & Dependency-Locked Sequences', async () => {
    const model3d = await request(srv.app)
      .get(`/api/v1/anatomy/machines/${priusMachineId}/3d-model`)
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(model3d.status).toBe(200);
    expect(model3d.body.components.length).toBeGreaterThanOrEqual(5);
    expect(model3d.body.components[0].position).toHaveLength(3);
    expect(model3d.body.components[0].explodedPosition).toHaveLength(3);
    expect(model3d.body.connections.length).toBeGreaterThanOrEqual(3);
    expect(model3d.body.sequences.disassembly.length).toBeGreaterThanOrEqual(2);
    expect(model3d.body.sequences.assembly.length).toBeGreaterThanOrEqual(2);

    const waterPump = model3d.body.components.find((c) => c.component_code === 'CMP-WATER-PUMP');
    const compIdentity = await request(srv.app)
      .get(`/api/v1/anatomy/components/${waterPump.id}?machineId=${priusMachineId}`)
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(compIdentity.status).toBe(200);
    expect(compIdentity.body.component.oem_part_number).toBe('161A0-29015');
    expect(compIdentity.body.connections.length).toBeGreaterThanOrEqual(2);
    expect(compIdentity.body.compatibleSpareParts.length).toBeGreaterThanOrEqual(2);

    // Dependency-locked sequence check: Assembly Step 2 (refill coolant) BEFORE Step 1 (mount pump) -> 422!
    const assemblyStep2 = model3d.body.sequences.assembly.find((s) => s.step_number === 2);
    const outOfOrder = await request(srv.app)
      .post('/api/v1/anatomy/sequences/validate-step')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ stepId: assemblyStep2.id, completedStepNumbers: [] });
    expect(outOfOrder.status).toBe(422);
    expect(outOfOrder.body.error.code).toBe('ASSEMBLY_DEPENDENCY_ORDER_VIOLATION');

    // Executing Step 1 first -> allowed with torque specs (21 Nm)
    const assemblyStep1 = model3d.body.sequences.assembly.find((s) => s.step_number === 1);
    const step1Ok = await request(srv.app)
      .post('/api/v1/anatomy/sequences/validate-step')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ stepId: assemblyStep1.id, completedStepNumbers: [] });
    expect(step1Ok.status).toBe(200);
    expect(step1Ok.body.allowed).toBe(true);
    expect(step1Ok.body.torqueSpecifications[0].torque_stage2_nm).toBe('21.00');

    // Now Step 2 succeeds cleanly
    const step2Ok = await request(srv.app)
      .post('/api/v1/anatomy/sequences/validate-step')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ stepId: assemblyStep2.id, completedStepNumbers: [1] });
    expect(step2Ok.status).toBe(200);
    expect(step2Ok.body.allowed).toBe(true);
  });

  test('M22 / M12 & Isolation: Part-Level Fault Localization pinpoints smallest replaceable bearing/pump, updates Digital Twin & isolates tenants', async () => {
    // Siemens motor bearing localization: must pinpoint Drive-End Bearing (6308-2Z) rather than replacing entire motor stator
    const locMotor = await request(srv.app)
      .post(`/api/v1/anatomy/machines/${siemensMachineId}/localize-fault`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        symptom: 'High vibration and bearing heat on output shaft drive-end shield',
        subsystemKeyword: 'ENGINE_MOTOR',
        physicalTestConfirmed: true
      });
    expect(locMotor.status).toBe(200);
    expect(locMotor.body.localized).toBe(true);
    expect(locMotor.body.smallestReplaceableUnit).toBe(true);
    expect(locMotor.body.preventedWholeAssemblyReplacement).toBe(true);
    expect(locMotor.body.primaryComponent.component_code).toBe('CMP-DE-BEARING');

    // Digital Machine Twin now highlights CMP-DE-BEARING
    const twinRes = await request(srv.app)
      .get(`/api/v1/anatomy/machines/${siemensMachineId}/digital-twin`)
      .set('Authorization', `Bearer ${engTokenA}`);
    expect(twinRes.status).toBe(200);
    expect(twinRes.body.digitalTwin.activeFaultComponentIds).toContain(locMotor.body.primaryComponent.id);

    // Record failure history on the localized bearing
    const histRes = await request(srv.app)
      .post(`/api/v1/machines/${siemensMachineId}/failure-history`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        componentId: locMotor.body.primaryComponent.id,
        failureMode: 'Bearing raceway spalling at 6400 hours',
        confirmed: true,
        resolutionSummary: 'Replaced 6308-2Z-C3 drive-end bearing'
      });
    expect(histRes.status).toBe(201);

    // Tenant B Engineer MUST NOT inspect Tenant A's machines, 3D model, or Digital Twin
    const crossMachine = await request(srv.app)
      .get(`/api/v1/machines/${priusMachineId}`)
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(crossMachine.status).toBe(404);

    const cross3d = await request(srv.app)
      .get(`/api/v1/anatomy/machines/${priusMachineId}/3d-model`)
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(cross3d.status).toBe(404);
  });
});
