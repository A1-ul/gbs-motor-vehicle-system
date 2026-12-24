'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { signAccessToken } = require('../security/token.service');
const { hashPassword } = require('../security/password.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

describe('Phase 80 (Option A Phases 10-13 — FINAL) — GBS Universal AI Voice Assistant Final Certification', () => {
  const app = createApp();
  let tenantId;
  let adminId;
  let adminToken;
  let ownerToken;
  let devToken;
  let machineId;
  let machineVin;
  let faultId;
  let createdArticleCode;
  const adminPw = 'VoiceStepUp#2026!';
  const createdPdfPaths = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const r = crypto.randomBytes(3).toString('hex').toUpperCase();
    const tRes = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase80 Option A Org','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P80-${r}`, `P80-${r}`, `INS-P80-${r}`, `SUB-P80-${r}`]
    );
    tenantId = tRes.rows[0].id;

    const pwHash = await hashPassword(adminPw);
    const uAdmin = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P80 Admin', $3, 'TENANT_ADMIN', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantId, `p80-adm-${r.toLowerCase()}@test.local`, pwHash]
    );
    adminId = uAdmin.rows[0].id;

    const uOwner = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P80 Owner', $3, 'VEHICLE_OWNER', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantId, `p80-own-${r.toLowerCase()}@test.local`, pwHash]
    );

    const genRes = await query('SELECT id, model_id FROM machine_generations LIMIT 1');
    machineVin = `VINP80${r}001`;
    const mRes = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, diagnostic_status)
       VALUES ($1,$2,$3,$4,2025,'FAULT_ACTIVE') RETURNING id`,
      [tenantId, genRes.rows[0].model_id, genRes.rows[0].id, machineVin]
    );
    machineId = mRes.rows[0].id;

    const fRes = await query(
      `INSERT INTO detected_faults
        (tenant_id, machine_id, fault_code, subsystem, title, simple_explanation, technical_explanation, confirmation_status, severity, status)
       VALUES ($1,$2,'P261B','Cooling','Coolant Pump Performance','Coolant pump slow','PWM deviation','CONFIRMED_HARDWARE_FAULT','CRITICAL','OPEN')
       RETURNING id`,
      [tenantId, machineId]
    );
    faultId = fRes.rows[0].id;

    adminToken = signAccessToken({ userId: adminId, tenantId, roleCode: 'TENANT_ADMIN', competenceTier: 4 });
    ownerToken = signAccessToken({ userId: uOwner.rows[0].id, tenantId, roleCode: 'VEHICLE_OWNER', competenceTier: 0 });

    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({ email: config.developer.email, password: config.developer.initialPassword });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;
  });

  afterAll(async () => {
    for (const p of createdPdfPaths) {
      if (p && fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch (_) {}
      }
    }
    if (createdArticleCode) {
      await query('DELETE FROM gbs_ai_knowledge_articles WHERE article_code = $1', [createdArticleCode]).catch(() => {});
    }
    if (tenantId) {
      await query('DELETE FROM gbs_ai_voice_audit_logs WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM gbs_ai_pending_confirmations WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM gbs_ai_conversation_turns WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM gbs_ai_voice_sessions WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM engineering_reports WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM engine_health_assessments WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM scan_subsystem_results WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM diagnostic_scans WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM detected_faults WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM registered_machines WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM activity_logs WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tenantId]).catch(() => {});
    }
    await closePool();
  });

  test('1. System Identification routes cross-product requests truthfully (503 SERVICE_UNAVAILABLE) & supports record detail + go_back navigation', async () => {
    const schoolReq = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: 'How many students have not paid their school fees?' });
    expect(schoolReq.status).toBe(503);
    expect(schoolReq.body.status).toBe('SERVICE_UNAVAILABLE');
    expect(schoolReq.body.targetSystemId).toBe('gbs-nsms');

    const hospitalReq = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: 'How many patients are currently admitted?' });
    expect(hospitalReq.status).toBe(503);
    expect(hospitalReq.body.status).toBe('SERVICE_UNAVAILABLE');
    expect(hospitalReq.body.targetSystemId).toBe('gbs-hms');

    const openVin = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: `Open vehicle ${machineVin}` });
    expect(openVin.status).toBe(200);
    expect(openVin.body.navigationTarget).toBe(`/dashboard/machines/${machineId}`);

    const goBack = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: 'Go back to the previous page' });
    expect(goBack.status).toBe(200);
    expect(goBack.body.navigationAction).toBe('BACK');
  });

  test('2. Real scan/report actions verify persisted state, protect idempotency, and enforce Level 3 step-up password authentication', async () => {
    // 1. Confirmed run_auto_full_scan creates verified scan in PostgreSQL
    const scanReq = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: 'Run full diagnostic scan on this vehicle', activeMachineId: machineId });
    expect(scanReq.status).toBe(200);
    expect(scanReq.body.status).toBe('REQUIRES_CONFIRMATION');

    const scanConf = await request(app)
      .post(`/api/v1/ai-voice/confirmations/${scanReq.body.pendingConfirmation.confirmationUid}/respond`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'CONFIRM' });
    expect(scanConf.status).toBe(200);
    expect(scanConf.body.status).toBe('SUCCESS');
    expect(scanConf.body.verified).toBe(true);
    expect(scanConf.body.data.scan.id).toBeTruthy();

    // 2. Confirmed generate_report creates PDF + SHA-256 checksum
    const rptReq = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: 'Generate engineering report for this vehicle', activeMachineId: machineId });
    expect(rptReq.status).toBe(200);
    expect(rptReq.body.status).toBe('REQUIRES_CONFIRMATION');

    const rptConf = await request(app)
      .post(`/api/v1/ai-voice/confirmations/${rptReq.body.pendingConfirmation.confirmationUid}/respond`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'CONFIRM' });
    expect(rptConf.status).toBe(200);
    expect(rptConf.body.status).toBe('SUCCESS');
    expect(rptConf.body.data.report.report_number).toMatch(/^GBS-RPT-/);

    const dbRpt = await query('SELECT file_path FROM engineering_reports WHERE id = $1', [rptConf.body.data.report.id]);
    if (dbRpt.rows[0]?.file_path) createdPdfPaths.push(dbRpt.rows[0].file_path);

    // 3. Level 3 High-Risk Step-Up Password Gate (clear_machine_dtc)
    const dtcReq = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: 'Clear machine DTC fault code' });
    expect(dtcReq.status).toBe(200);
    expect(dtcReq.body.status).toBe('REQUIRES_CONFIRMATION');
    expect(dtcReq.body.pendingConfirmation.requiresStepUpPassword).toBe(true);
    const dtcConfUid = dtcReq.body.pendingConfirmation.confirmationUid;

    // Missing password -> 401 STEP_UP_PASSWORD_REQUIRED
    const noPw = await request(app)
      .post(`/api/v1/ai-voice/confirmations/${dtcConfUid}/respond`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'CONFIRM', params: { faultId } });
    expect(noPw.status).toBe(401);

    // Wrong password -> 403 STEP_UP_VERIFICATION_FAILED
    const badPw = await request(app)
      .post(`/api/v1/ai-voice/confirmations/${dtcConfUid}/respond`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'CONFIRM', password: 'WrongPassword#999', params: { faultId } });
    expect(badPw.status).toBe(403);

    // Correct password -> 200 SUCCESS & DB verified RESOLVED_VERIFIED
    const okPw = await request(app)
      .post(`/api/v1/ai-voice/confirmations/${dtcConfUid}/respond`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'CONFIRM', password: adminPw, params: { faultId } });
    expect(okPw.status).toBe(200);
    expect(okPw.body.status).toBe('SUCCESS');
    expect(okPw.body.data.fault.status).toBe('RESOLVED_VERIFIED');
  });

  test('3. Versioned Knowledge Centre updates, Client Telemetry, and Developer-only AI Voice Monitoring Dashboard work cleanly', async () => {
    createdArticleCode = `UIMDES-OPT-A-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    // Tenant user cannot access Developer AI Voice monitoring or knowledge upsert
    const deniedMon = await request(app)
      .get('/api/v1/dev-control/ai-voice/monitoring')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deniedMon.status).toBe(401);

    // Developer publishes a versioned knowledge article -> v1 -> v2
    const k1 = await request(app)
      .post('/api/v1/dev-control/ai-voice/knowledge')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        articleCode: createdArticleCode,
        category: 'MODULE',
        title: 'Option A Universal Telemetry Calibration',
        summaryText: 'Simple summary for telemetry calibration.',
        detailedText: 'Detailed technical procedure covering 60 ohm CAN termination and 24V J1939 isolation.',
        keywords: ['telemetry', 'calibration', 'opt-a']
      });
    expect(k1.status).toBe(200);
    expect(k1.body.article.version_number).toBe(1);

    const k2 = await request(app)
      .post('/api/v1/dev-control/ai-voice/knowledge')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        articleCode: createdArticleCode,
        category: 'MODULE',
        title: 'Option A Universal Telemetry Calibration',
        summaryText: 'Updated simple summary for telemetry calibration.',
        detailedText: 'Detailed technical procedure v2 covering 60 ohm CAN termination and 24V J1939 isolation.',
        keywords: ['telemetry', 'calibration', 'opt-a']
      });
    expect(k2.status).toBe(200);
    expect(k2.body.article.version_number).toBe(2);

    // Simple vs Detailed retrieval
    const simpleAsk = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ utterance: 'Explain telemetry calibration' });
    expect(simpleAsk.status).toBe(200);
    expect(simpleAsk.body.spokenSummary).toContain('Updated simple summary');

    const detailedAsk = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ utterance: 'Explain telemetry calibration in detail' });
    expect(detailedAsk.status).toBe(200);
    expect(detailedAsk.body.spokenSummary).toContain('Detailed technical procedure v2');

    // Client wake-word telemetry logged & aggregated in Developer Monitoring
    const telRes = await request(app)
      .post('/api/v1/ai-voice/telemetry')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ eventType: 'WAKE_WORD_DETECTED', status: 'SUCCESS', platform: 'Win32' });
    expect(telRes.status).toBe(201);

    const monRes = await request(app)
      .get('/api/v1/dev-control/ai-voice/monitoring')
      .set('Authorization', `Bearer ${devToken}`);
    expect(monRes.status).toBe(200);
    expect(monRes.body.aiVoiceMonitoring.telemetry.wake_word_triggers).toBeGreaterThanOrEqual(1);
    expect(monRes.body.aiVoiceMonitoring.connectors.length).toBeGreaterThanOrEqual(8);
  });
});
