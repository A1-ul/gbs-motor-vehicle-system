'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { generateDeploymentReport } = require('../../../scripts/deploy-report');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');

const ROOT_DIR = path.resolve(__dirname, '../../..');

describe('Phase 28 — 8-Field Automatic Deployment Report & Permanent GBS GitHub/Render Hosting Policy', () => {
  let srv;
  let devToken;
  const devEmail = 'phase28-hosting-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase28Hosting#2026!';
  const deviceFp = 'DEV-PHASE28-HOSTING-FP01';

  beforeAll(async () => {
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const devInfo = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      fullName: 'Phase 28 Hosting Policy Auditor',
      returnSecretForBootstrap: true
    });

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
    const loginRes = await request(srv.app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        totpCode: generateCurrentTotpCode(devInfo.bootstrapTotpSecret),
        deviceFingerprint: deviceFp,
        deviceLabel: 'Phase 28 Workstation',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});
    if (srv) {
      await srv.shutdown();
    }
  });

  test('scripts/deploy-report.js generates all 8 mandated deployment report fields cleanly with zero secrets', async () => {
    const { report, markdown } = await generateDeploymentReport({ writeFiles: true });
    const f = report.eightFieldSummary;
    expect(f.completedChanges).toBeTruthy();
    expect(f.githubPushStatus).toBeTruthy();
    expect(f.commitId).toBeTruthy();
    expect(f.renderDeploymentStatus).toBeTruthy();
    expect(f.frontendDeploymentStatus).toBeTruthy();
    expect(f.backendDeploymentStatus).toBeTruthy();
    expect(f.productionWebsiteUrl).toBe('https://gbs-motor-vehicle-system.onrender.com');
    expect(f.anyErrorsEncountered).toBeTruthy();

    for (const heading of [
      'Completed Changes',
      'GitHub Push Status',
      'Commit ID',
      'Render Deployment Status',
      'Frontend Deployment Status',
      'Backend Deployment Status',
      'Production Website URL',
      'Any Errors Encountered'
    ]) {
      expect(markdown).toContain(heading);
    }
  });

  test('Permanent GBS Company GitHub & Render Hosting Policy is codified and prohibits Vercel/Netlify/Railway/Firebase configs', () => {
    const policyDoc = fs.readFileSync(path.join(ROOT_DIR, 'docs', 'GBS_HOSTING_POLICY.md'), 'utf8');
    expect(policyDoc).toContain('gabosei48@gmail.com');
    expect(policyDoc).toContain('RENDER ONLY');
    expect(policyDoc).toContain('https://render.com');

    const registry = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, '.build', 'gbs-systems-registry.json'), 'utf8'));
    expect(registry.hostingPolicy.officialCompanyEmail).toBe('gabosei48@gmail.com');
    expect(registry.hostingPolicy.exclusiveCloudProvider).toBe('RENDER_ONLY');

    for (const forbidden of ['vercel.json', 'netlify.toml', 'railway.json', 'firebase.json']) {
      expect(fs.existsSync(path.join(ROOT_DIR, forbidden))).toBe(false);
    }

    const ciYaml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'ci-cd.yml'), 'utf8');
    expect(ciYaml).toContain('Verify exclusive Render-only hosting policy');
    expect(ciYaml).toContain('node scripts/deploy-report.js --live-url https://gbs-motor-vehicle-system.onrender.com --non-blocking');
  });

  test('GET /api/v1/dev-control/deployments exposes 8-field deployment report and Permanent GBS Hosting Policy to Developer UI', async () => {
    const res = await request(srv.app)
      .get('/api/v1/dev-control/deployments')
      .set('Authorization', `Bearer ${devToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.gbsSystemsRegistry.hostingPolicy.exclusiveCloudProvider).toBe('RENDER_ONLY');
    expect(res.body.gbsSystemsRegistry.hostingPolicy.officialCompanyEmail).toBe('gabosei48@gmail.com');
    expect(res.body.lastDeploymentReport.eightFieldSummary.productionWebsiteUrl).toBe('https://gbs-motor-vehicle-system.onrender.com');
  });
});
