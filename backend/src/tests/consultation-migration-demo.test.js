'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');
const { getSocketServer } = require('../realtime/socket.server');

describe('Phase 9 — Live Video Mesh Consultation, 12-Stage Enterprise Data Migration, Guides/AI Voice & Isolated Demo Sandbox', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let adminTokenA;
  let engTokenA;
  let mechTokenA;
  let ownerTokenA;
  let engTokenB;

  let mechUserAId;
  let engUserBId;
  let existingPriusId;
  let activeFaultId;
  let demoTenantId;

  const createdFiles = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    for (const code of ['GBS-P9-A', 'GBS-P9-B']) {
      await query('DELETE FROM consultation_artifacts WHERE consultation_id IN (SELECT id FROM consultations WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1))', [code]);
      await query('DELETE FROM consultation_participants WHERE consultation_id IN (SELECT id FROM consultations WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1))', [code]);
      await query('DELETE FROM consultations WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM migration_row_logs WHERE job_id IN (SELECT id FROM migration_jobs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1))', [code]);
      await query('DELETE FROM migration_jobs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM migration_templates WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM detected_faults WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM diagnostic_scans WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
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
    }

    const planRes = await query(`SELECT id FROM subscription_plans WHERE is_active = TRUE ORDER BY monthly_price_usd DESC LIMIT 1`);
    const planId = planRes.rows[0].id;

    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P9A', 'GBS-P9-A', 'INS-2026-P9A', 'SUB-2026-P9A', 'Phase 9 Operations A', 'ACTIVE_PAID')
       RETURNING id`
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P9B', 'GBS-P9-B', 'INS-2026-P9B', 'SUB-2026-P9B', 'Phase 9 Operations B', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    await query(
      `INSERT INTO subscriptions (tenant_id, subscription_uid, plan_id, status, billing_cycle)
       VALUES ($1, 'SUB-2026-P9A', $2, 'ACTIVE_PAID', 'ANNUAL'), ($3, 'SUB-2026-P9B', $2, 'ACTIVE_PAID', 'ANNUAL')`,
      [tenantAId, planId, tenantBId]
    );

    const passHash = await hashPassword('Phase9Pass#2026');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES
         ($1, 'TENANT_ADMIN', 'Admin A', 'admin-a@p9.local', $2, TRUE, 'APPROVED', 'ACTIVE'),
         ($1, 'ENGINEER', 'Engineer A', 'eng-a@p9.local', $2, TRUE, 'APPROVED', 'ACTIVE'),
         ($1, 'VEHICLE_OWNER', 'Owner A', 'owner-a@p9.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );
    const mechRes = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'MECHANIC', 'Mechanic A', 'mech-a@p9.local', $2, TRUE, 'APPROVED', 'ACTIVE')
       RETURNING id`,
      [tenantAId, passHash]
    );
    mechUserAId = mechRes.rows[0].id;

    const engBRes = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Engineer B', 'eng-b@p9.local', $2, TRUE, 'APPROVED', 'ACTIVE')
       RETURNING id`,
      [tenantBId, passHash]
    );
    engUserBId = engBRes.rows[0].id;

    const priusMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id FROM machine_models mm JOIN machine_generations mg ON mg.model_id = mm.id WHERE mm.model_code = 'TOYOTA-PRIUS-XW60' LIMIT 1`
    );
    const mRes = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, odometer_km)
       VALUES ($1,$2,$3,'PRIUS-P9-EXISTING',2023,24000) RETURNING id`,
      [tenantAId, priusMeta.rows[0].model_id, priusMeta.rows[0].gen_id]
    );
    existingPriusId = mRes.rows[0].id;
    await query(
      `INSERT INTO digital_twins (tenant_id, machine_id, generation_id) VALUES ($1,$2,$3)`,
      [tenantAId, existingPriusId, priusMeta.rows[0].gen_id]
    );

    const fRes = await query(
      `INSERT INTO detected_faults
        (tenant_id, machine_id, fault_code, subsystem, title, simple_explanation, technical_explanation, confirmation_status, severity, status)
       VALUES ($1,$2,'P261B','Cooling System','Water Pump B Performance Deviation',
               'Electric cooling pump is running too slowly and engine temperature is rising.',
               'ECM PWM duty vs tachometer speed mismatch exceeding 18% threshold.',
               'CONFIRMED_HARDWARE_FAULT','CRITICAL','OPEN')
       RETURNING id`,
      [tenantAId, existingPriusId]
    );
    activeFaultId = fRes.rows[0].id;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const login = async (tenantCode, roleCode, email) => {
      const r = await request(srv.app).post('/api/v1/auth/login').send({
        tenantCode, roleCode, email, password: 'Phase9Pass#2026'
      });
      return r.body.accessToken;
    };

    adminTokenA = await login('GBS-P9-A', 'TENANT_ADMIN', 'admin-a@p9.local');
    engTokenA = await login('GBS-P9-A', 'ENGINEER', 'eng-a@p9.local');
    mechTokenA = await login('GBS-P9-A', 'MECHANIC', 'mech-a@p9.local');
    ownerTokenA = await login('GBS-P9-A', 'VEHICLE_OWNER', 'owner-a@p9.local');
    engTokenB = await login('GBS-P9-B', 'ENGINEER', 'eng-b@p9.local');
  });

  afterAll(async () => {
    for (const relOrAbs of createdFiles) {
      const full = relOrAbs.startsWith('/storage/')
        ? path.resolve(__dirname, '../../..', relOrAbs.slice(1))
        : relOrAbs;
      if (full && fs.existsSync(full)) {
        fs.unlinkSync(full);
      }
    }
    if (demoTenantId) {
      await request(srv.app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    if (srv) await srv.shutdown();
  });

  test('REQ-035 / M34: Live Video & Voice Mesh Consultation lifecycle, artifact upload, invite & tenant isolation', async () => {
    // 1. Socket.IO /consultation namespace active
    const io = getSocketServer();
    expect(io._nsps.has('/consultation')).toBe(true);

    // 2. Owner requests live video mesh consultation
    const reqRes = await request(srv.app)
      .post('/api/v1/consultations')
      .set('Authorization', `Bearer ${ownerTokenA}`)
      .send({
        machineId: existingPriusId,
        consultationMode: 'VIDEO_VOICE_MESH',
        guidanceNotes: 'Engine warning light and overheating noise near radiator.'
      });
    expect(reqRes.statusCode).toBe(201);
    expect(reqRes.body.consultation.status).toBe('REQUESTED');
    expect(reqRes.body.consultation.shared_diagnostic_snapshot.activeFaults.length).toBeGreaterThanOrEqual(1);
    expect(reqRes.body.webrtcConfig.signalingNamespace).toBe('/consultation');
    const consultationId = reqRes.body.consultation.id;

    // 3. Engineer starts session -> ACTIVE
    const startRes = await request(srv.app)
      .post(`/api/v1/consultations/${consultationId}/start`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({});
    expect(startRes.statusCode).toBe(200);
    expect(startRes.body.consultation.status).toBe('ACTIVE');

    // 4. Engineer invites same-tenant Mechanic -> succeeds; external Tenant B user rejected!
    const badInvite = await request(srv.app)
      .post(`/api/v1/consultations/${consultationId}/invite`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ userId: engUserBId, roleInCall: 'INVITED_TECHNICIAN' });
    expect(badInvite.statusCode).toBe(404);

    const invRes = await request(srv.app)
      .post(`/api/v1/consultations/${consultationId}/invite`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ userId: mechUserAId, roleInCall: 'INVITED_TECHNICIAN' });
    expect(invRes.statusCode).toBe(200);

    // 5. Mechanic joins and uploads HD camera image artifact
    await request(srv.app)
      .post(`/api/v1/consultations/${consultationId}/join`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .send({});

    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const artRes = await request(srv.app)
      .post(`/api/v1/consultations/${consultationId}/artifacts`)
      .set('Authorization', `Bearer ${mechTokenA}`)
      .field('artifactType', 'HD_CAMERA_IMAGE')
      .field('caption', 'Electric water pump connector close-up')
      .attach('file', fakePng, { filename: 'pump-connector.png', contentType: 'image/png' });
    expect(artRes.statusCode).toBe(201);
    expect(artRes.body.artifact.file_url).toMatch(/^\/storage\/uploads\/consultations\//);
    createdFiles.push(artRes.body.artifact.file_url);

    // 6. Tenant B cannot access Tenant A consultation
    const isoRes = await request(srv.app)
      .get(`/api/v1/consultations/${consultationId}`)
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(isoRes.statusCode).toBe(404);

    // 7. Complete consultation -> COMPLETED
    const endRes = await request(srv.app)
      .post(`/api/v1/consultations/${consultationId}/complete`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ guidanceNotes: 'Replace faulty pump 161A0-29015 and verify coolant bleed.' });
    expect(endRes.statusCode).toBe(200);
    expect(endRes.body.consultation.status).toBe('COMPLETED');
  });

  test('REQ-013 / M41: 12-Stage BullMQ/Durable Excel Data Migration -> dry-run preview -> approval -> import -> rollback', async () => {
    // Build real Excel workbook in memory with 2 valid rows, 1 duplicate VIN, 1 wrong-generation year
    const rows = [
      { vin_col: 'MIG9-PRIUS-001', yr_col: 2024, gen_col: 'GEN-2023-XW60', plate_col: 'GBS-901' },
      { vin_col: 'MIG9-PRIUS-002', yr_col: 2024, gen_col: 'GEN-2023-XW60', plate_col: 'GBS-902' },
      { vin_col: 'PRIUS-P9-EXISTING', yr_col: 2023, gen_col: 'GEN-2023-XW60', plate_col: 'DUP-01' },
      { vin_col: 'MIG9-BAD-YEAR', yr_col: 2010, gen_col: 'GEN-2023-XW60', plate_col: 'BAD-01' }
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'FleetImport');
    const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    // Non-admin Mechanic cannot run tenant migration
    const denied = await request(srv.app)
      .post('/api/v1/migrations/jobs')
      .set('Authorization', `Bearer ${mechTokenA}`)
      .field('sourceFormat', 'EXCEL')
      .field('targetEntity', 'MACHINES')
      .attach('file', xlsxBuf, {
        filename: 'fleet-2026.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
    expect(denied.statusCode).toBe(403);

    // Stage 1-2: Upload & parse Excel file
    const uploadRes = await request(srv.app)
      .post('/api/v1/migrations/jobs')
      .set('Authorization', `Bearer ${adminTokenA}`)
      .field('sourceFormat', 'EXCEL')
      .field('targetEntity', 'MACHINES')
      .attach('file', xlsxBuf, {
        filename: 'fleet-2026.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
    expect(uploadRes.statusCode).toBe(201);
    expect(uploadRes.body.job.stage).toBe('VALIDATED');
    expect(uploadRes.body.job.total_rows).toBe(4);
    expect(uploadRes.body.detectedColumns).toEqual(expect.arrayContaining(['vin_col', 'yr_col', 'gen_col']));
    const jobId = uploadRes.body.job.id;
    createdFiles.push(uploadRes.body.job.stored_file_path);

    // Stage 3-4: Configure column mapping & reusable template
    const mapRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/map`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        saveTemplateName: 'Excel Fleet Mapping Template v1',
        fieldMapping: {
          vinOrSerial: 'vin_col',
          productionYear: 'yr_col',
          generationCode: 'gen_col',
          registrationPlate: 'plate_col'
        }
      });
    expect(mapRes.statusCode).toBe(200);
    expect(mapRes.body.job.stage).toBe('MAPPED');

    // Stage 5-7: Dry-run validation & preview (must NOT mutate registered_machines yet)
    const preCountBefore = (await query('SELECT COUNT(*)::int AS cnt FROM registered_machines WHERE tenant_id = $1', [tenantAId])).rows[0].cnt;
    const prevRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/preview`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({});
    expect(prevRes.statusCode).toBe(200);
    expect(prevRes.body.job.stage).toBe('PREVIEW_READY');
    expect(prevRes.body.previewSummary).toEqual({
      totalRows: 4,
      validRows: 2,
      duplicateRows: 1,
      invalidRows: 1
    });
    const preCountAfter = (await query('SELECT COUNT(*)::int AS cnt FROM registered_machines WHERE tenant_id = $1', [tenantAId])).rows[0].cnt;
    expect(preCountAfter).toBe(preCountBefore);

    // Stage 8-11: Human Approval & Queue Execution -> exactly 2 valid rows imported with Digital Twins
    const appRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/approve`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({ executeImmediately: true });
    expect(appRes.statusCode).toBe(200);
    expect(appRes.body.job.stage).toBe('COMPLETED_VERIFIED');
    expect(appRes.body.job.imported_count).toBe(2);
    expect(appRes.body.job.failed_count).toBe(2);

    const postImportCount = (await query('SELECT COUNT(*)::int AS cnt FROM registered_machines WHERE tenant_id = $1', [tenantAId])).rows[0].cnt;
    expect(postImportCount).toBe(preCountBefore + 2);

    // Stage 12: Exact Transactional Rollback removes ONLY the 2 imported machines + twins
    const rbRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/rollback`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({});
    expect(rbRes.statusCode).toBe(200);
    expect(rbRes.body.job.stage).toBe('ROLLED_BACK');
    expect(rbRes.body.rolledBackCount).toBe(2);

    const postRollbackCount = (await query('SELECT COUNT(*)::int AS cnt FROM registered_machines WHERE tenant_id = $1', [tenantAId])).rows[0].cnt;
    expect(postRollbackCount).toBe(preCountBefore);
  });

  test('REQ-037 & REQ-038 / M43: Guides exclude DEVELOPER, AI Voice adapts per role, Isolated Demo Sandbox never pollutes production DB', async () => {
    // 1. Operating guides hide DEVELOPER from public listing & direct lookup
    const pubGuides = await request(srv.app).get('/api/v1/guides');
    expect(pubGuides.statusCode).toBe(200);
    expect(pubGuides.body.guides.length).toBeGreaterThanOrEqual(6);
    expect(pubGuides.body.guides.some((g) => g.role_code === 'DEVELOPER')).toBe(false);

    const devGuideBlocked = await request(srv.app).get('/api/v1/guides/role/DEVELOPER');
    expect(devGuideBlocked.statusCode).toBe(404);

    // 2. AI Voice Assistant adapts explanation to role & grounded machine fault context
    const ownerVoice = await request(srv.app)
      .post('/api/v1/guides/voice-assistant/ask')
      .set('Authorization', `Bearer ${ownerTokenA}`)
      .send({ question: 'Why is my engine temperature warning on?', machineId: existingPriusId, faultId: activeFaultId });
    expect(ownerVoice.statusCode).toBe(200);
    expect(ownerVoice.body.roleCode).toBe('VEHICLE_OWNER');
    expect(ownerVoice.body.spokenAnswer).toMatch(/P261B/);
    expect(ownerVoice.body.voiceSynthesis.deliveryMode).toBe('BROWSER_WEB_SPEECH_SYNTHESIS_AND_TRANSCRIPT');

    const engVoice = await request(srv.app)
      .post('/api/v1/guides/voice-assistant/ask')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({ question: 'Summarize PWM fault and verification plan', machineId: existingPriusId, faultId: activeFaultId });
    expect(engVoice.statusCode).toBe(200);
    expect(engVoice.body.spokenAnswer).toMatch(/18% threshold/);

    // 3. Record production Tenant A role counts & non-demo tenant count BEFORE demo launch
    const beforeRoleCounts = (await request(srv.app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${adminTokenA}`)).body.totals.totalRegisteredUsers;
    const beforeProdTenants = (await query('SELECT COUNT(*)::int AS cnt FROM tenants WHERE is_demo_sandbox = FALSE')).rows[0].cnt;

    // 4. Provision Isolated Demo Sandbox
    const demoRes = await request(srv.app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.statusCode).toBe(201);
    expect(demoRes.body.demoSession.isDemoSandbox).toBe(true);
    expect(demoRes.body.roleAccounts.length).toBe(6);
    expect(demoRes.body.roleAccounts.some((a) => a.roleCode === 'DEVELOPER')).toBe(false);
    demoTenantId = demoRes.body.demoSession.tenantId;

    // Role switcher Engineer token inside Demo Sandbox sees its own demo fleet
    const demoEng = demoRes.body.roleAccounts.find((a) => a.roleCode === 'ENGINEER');
    const demoMachines = await request(srv.app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${demoEng.accessToken}`);
    expect(demoMachines.statusCode).toBe(200);
    expect(demoMachines.body.machines.length).toBe(2);

    // Zero production pollution!
    const afterRoleCounts = (await request(srv.app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${adminTokenA}`)).body.totals.totalRegisteredUsers;
    const afterProdTenants = (await query('SELECT COUNT(*)::int AS cnt FROM tenants WHERE is_demo_sandbox = FALSE')).rows[0].cnt;
    expect(afterRoleCounts).toBe(beforeRoleCounts);
    expect(afterProdTenants).toBe(beforeProdTenants);

    // Attempting to delete a real production tenant via /demo endpoint is strictly forbidden
    const blockProdDelete = await request(srv.app).delete(`/api/v1/demo/sessions/${tenantAId}`);
    expect(blockProdDelete.statusCode).toBe(403);

    // Teardown demo session cleanly
    const delDemo = await request(srv.app).delete(`/api/v1/demo/sessions/${demoTenantId}`);
    expect(delDemo.statusCode).toBe(200);
    expect(delDemo.body.destroyed).toBe(true);
    demoTenantId = null;
  });
});
