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
const { bootstrapDatabaseOnBoot } = require('../../../server');

function walkFiles(dir, ext = '.jsx') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, ext));
    } else if (entry.name.endsWith(ext) || entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

describe('Phase 23 — Mandatory Full Dashboard-by-Dashboard Cross-Check across all 8 Dashboards, 16 Detail Pages & Action Verbs (REQ-080)', () => {
  let srv;
  const devEmail = 'phase23-audit-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase23Audit#2026!';
  const deviceFp = 'DEV-PHASE23-CROSSCHECK-FP01';
  let totpSecret;
  let devToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await bootstrapDatabaseOnBoot();

    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const devInit = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      returnSecretForBootstrap: true
    });
    totpSecret = devInit.bootstrapTotpSecret;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
    const devLogin = await request(srv.app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        totpCode: generateCurrentTotpCode(totpSecret),
        deviceFingerprint: deviceFp,
        deviceLabel: 'Phase 23 Cross-Check Workstation',
        trustFirstDevice: true
      });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;
  });

  afterAll(async () => {
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});
    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-080 (Static Integrity): Zero mock data, zero leaked secrets, zero DEVELOPER links in public/tenant UI, and all 16 detail pages use DetailPageLayout', () => {
    const frontendSrc = path.resolve(__dirname, '../../../frontend/src');
    const allFiles = walkFiles(frontendSrc);
    expect(allFiles.length).toBeGreaterThanOrEqual(40);

    const mockRegex = /\b(MOCK_|DUMMY_|SAMPLE_DATA|FAKE_DATA|Lorem ipsum)\b/i;
    const secretRegex = /(postgresql:\/\/|sk_live_|AIza[0-9A-Za-z_-]{30,}|-----BEGIN PRIVATE KEY-----)/;

    for (const file of allFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(mockRegex.test(content)).toBe(false);
      expect(secretRegex.test(content)).toBe(false);

      const rel = path.relative(frontendSrc, file).replace(/\\/g, '/');
      const isDeveloperFile =
        rel === 'App.jsx' ||
        rel === 'pages/MainLoginPage.jsx' ||
        rel.includes('HiddenDeveloperPortal') ||
        rel.startsWith('pages/developer/') ||
        rel.startsWith('pages/details/Developer') ||
        rel === 'layouts/DetailPageLayout.jsx';

      if (!isDeveloperFile) {
        expect(content).not.toContain('/gbs-dev-portal');
      }
    }

    const detailsDir = path.join(frontendSrc, 'pages/details');
    const detailFiles = fs.readdirSync(detailsDir).filter((f) => f.endsWith('.jsx'));
    expect(detailFiles.length).toBeGreaterThanOrEqual(16);
    for (const f of detailFiles) {
      const src = fs.readFileSync(path.join(detailsDir, f), 'utf8');
      expect(src).toContain('DetailPageLayout');
    }
  });

  test('REQ-080 (Live API Parity across all 8 Dashboards): Public/Main Login, all 6 Role Dashboards (via Isolated Demo DB), and Hidden Developer Control Center execute all core action verbs with 0 errors', async () => {
    // 1. Public Portal & Main Login endpoints
    const [plans, guides, wtEng, covPub, demoStat, manifest, sw] = await Promise.all([
      request(srv.app).get('/api/v1/tenants/plans'),
      request(srv.app).get('/api/v1/guides'),
      request(srv.app).get('/api/v1/guides/walkthrough/ENGINEER'),
      request(srv.app).get('/api/v1/engineering/coverage-matrix/public'),
      request(srv.app).get('/api/v1/demo/status'),
      request(srv.app).get('/manifest.webmanifest'),
      request(srv.app).get('/sw.js')
    ]);
    expect(plans.status).toBe(200);
    expect(guides.status).toBe(200);
    expect(wtEng.status).toBe(200);
    expect(covPub.status).toBe(200);
    expect(demoStat.status).toBe(200);
    expect(manifest.status).toBe(200);
    expect(sw.status).toBe(200);

    // 2. Provision Isolated Demo Sandbox (runs strictly in Demo DB) & verify ALL 6 Role Dashboards
    const demoCreate = await request(srv.app).post('/api/v1/demo/sessions').send({});
    expect(demoCreate.status).toBe(201);
    const sessionId = demoCreate.body.demoSession.id;
    const tenantCode = demoCreate.body.demoSession.tenantCode;
    const accounts = demoCreate.body.roleAccounts;

    function getDemoToken(roleCode) {
      const acc = accounts.find((a) => a.roleCode === roleCode);
      expect(acc).toBeTruthy();
      expect(acc.accessToken).toBeTruthy();
      return acc.accessToken;
    }

    try {
      // Dashboard 1: Tenant Admin
      const adminToken = getDemoToken('TENANT_ADMIN');
      const [rc, uList, mList, sub, inv, aud, fleet, migs] = await Promise.all([
        request(srv.app).get('/api/v1/users/role-counts').set('Authorization', `Bearer ${adminToken}`),
        request(srv.app).get('/api/v1/users').set('Authorization', `Bearer ${adminToken}`),
        request(srv.app).get('/api/v1/machines').set('Authorization', `Bearer ${adminToken}`),
        request(srv.app).get('/api/v1/tenants/me/subscription').set('Authorization', `Bearer ${adminToken}`),
        request(srv.app).get('/api/v1/tenants/me/invoices').set('Authorization', `Bearer ${adminToken}`),
        request(srv.app).get('/api/v1/audit').set('Authorization', `Bearer ${adminToken}`),
        request(srv.app).get('/api/v1/engineering/fleet/history').set('Authorization', `Bearer ${adminToken}`),
        request(srv.app).get('/api/v1/migrations/jobs').set('Authorization', `Bearer ${adminToken}`)
      ]);
      for (const r of [rc, uList, mList, sub, inv, aud, fleet, migs]) {
        expect(r.status).toBe(200);
      }
      const machineId = mList.body.machines[0].id;
      const userId = uList.body.users[0].id;
      const userDetail = await request(srv.app).get(`/api/v1/users/${userId}`).set('Authorization', `Bearer ${adminToken}`);
      expect(userDetail.status).toBe(200);

      // Dashboard 2: Professional Engineer
      const engToken = getDemoToken('ENGINEER');
      const [cables, protos, faults, ptProtos, ff, docs, aiList, cons] = await Promise.all([
        request(srv.app).get('/api/v1/devices/cables').set('Authorization', `Bearer ${engToken}`),
        request(srv.app).get('/api/v1/devices/protocols').set('Authorization', `Bearer ${engToken}`),
        request(srv.app).get(`/api/v1/diagnostics/faults?machineId=${machineId}`).set('Authorization', `Bearer ${engToken}`),
        request(srv.app).get('/api/v1/engineering/physical-tests/protocols').set('Authorization', `Bearer ${engToken}`),
        request(srv.app).get('/api/v1/engineering/fault-families').set('Authorization', `Bearer ${engToken}`),
        request(srv.app).get('/api/v1/engineering/knowledge').set('Authorization', `Bearer ${engToken}`),
        request(srv.app).get(`/api/v1/ai-diagnostics?machineId=${machineId}`).set('Authorization', `Bearer ${engToken}`),
        request(srv.app).get('/api/v1/consultations').set('Authorization', `Bearer ${engToken}`)
      ]);
      for (const r of [cables, protos, faults, ptProtos, ff, docs, aiList, cons]) {
        expect(r.status).toBe(200);
      }
      if (docs.body.documents[0]) {
        const docDetail = await request(srv.app).get(`/api/v1/engineering/knowledge/${docs.body.documents[0].id}`).set('Authorization', `Bearer ${engToken}`);
        expect(docDetail.status).toBe(200);
      }
      if (faults.body.faults[0]) {
        const faultDetail = await request(srv.app).get(`/api/v1/diagnostics/faults/${faults.body.faults[0].id}`).set('Authorization', `Bearer ${engToken}`);
        expect(faultDetail.status).toBe(200);
      }

      // Dashboard 3: Certified Mechanic
      const mechToken = getDemoToken('MECHANIC');
      const [mechMatch, mechParts, mechWiring] = await Promise.all([
        request(srv.app).get(`/api/v1/devices/cables/match?machineId=${machineId}`).set('Authorization', `Bearer ${mechToken}`),
        request(srv.app).get('/api/v1/parts/catalog').set('Authorization', `Bearer ${mechToken}`),
        request(srv.app).get(`/api/v1/engineering/wiring-diagnostics?machineId=${machineId}`).set('Authorization', `Bearer ${mechToken}`)
      ]);
      for (const r of [mechMatch, mechParts, mechWiring]) {
        expect(r.status).toBe(200);
      }

      // Dashboard 4: Manufacturer Technician
      const oemToken = getDemoToken('MANUFACTURER_TECH');
      const [oemCov, oemFw] = await Promise.all([
        request(srv.app).get('/api/v1/engineering/coverage-matrix').set('Authorization', `Bearer ${oemToken}`),
        request(srv.app).get(`/api/v1/firmware/machines/${machineId}`).set('Authorization', `Bearer ${oemToken}`)
      ]);
      expect(oemCov.status).toBe(200);
      expect(oemFw.status).toBe(200);

      // Dashboard 5: Driver / Heavy Equipment Operator
      const opToken = getDemoToken('OPERATOR');
      const [opMach, opVoice] = await Promise.all([
        request(srv.app).get(`/api/v1/machines/${machineId}`).set('Authorization', `Bearer ${opToken}`),
        request(srv.app).post('/api/v1/guides/voice-assistant/ask').set('Authorization', `Bearer ${opToken}`).send({ question: 'How do I check cables safely?', machineId })
      ]);
      expect(opMach.status).toBe(200);
      expect(opVoice.status).toBe(200);

      // Dashboard 6: Vehicle / Device Owner
      const ownToken = getDemoToken('VEHICLE_OWNER');
      const [ownReps, ownHist, ownNotif] = await Promise.all([
        request(srv.app).get(`/api/v1/reports?machineId=${machineId}`).set('Authorization', `Bearer ${ownToken}`),
        request(srv.app).get(`/api/v1/maintenance/machines/${machineId}/service-history`).set('Authorization', `Bearer ${ownToken}`),
        request(srv.app).get('/api/v1/notifications').set('Authorization', `Bearer ${ownToken}`)
      ]);
      for (const r of [ownReps, ownHist, ownNotif]) {
        expect(r.status).toBe(200);
      }
    } finally {
      await request(srv.app).delete(`/api/v1/demo/sessions/${sessionId}`).set('X-GBS-Mode', 'demo');
    }

    // 3. Dashboard 7 & 8: Hidden Developer Control Center (strictly primary DB)
    const devEndpoints = [
      '/api/v1/dev-control/environment',
      '/api/v1/dev-control/tenants/summary',
      '/api/v1/dev-control/tenants',
      '/api/v1/dev-control/countdowns',
      '/api/v1/dev-control/analytics',
      '/api/v1/dev-control/locations',
      '/api/v1/dev-control/telemetry',
      '/api/v1/dev-control/remote/maintenance-mode',
      '/api/v1/dev-control/crash-reports',
      '/api/v1/dev-control/deployments',
      '/api/v1/dev-control/backups',
      '/api/v1/dev-control/data-audit',
      '/api/v1/dev-control/logs?limit=20',
      '/api/v1/dev-control/devices'
    ];
    for (const ep of devEndpoints) {
      const r = await request(srv.app).get(ep).set('Authorization', `Bearer ${devToken}`);
      expect(r.status).toBe(200);
    }
  });
});
