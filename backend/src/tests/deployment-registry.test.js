'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { generateDeploymentReport, listMigrationFiles } = require('../../../scripts/deploy-report');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');

const ROOT_DIR = path.resolve(__dirname, '../../..');

describe('Phase 24 — CI/CD Hardening, Automated Deployment Report, Rollback Runbook & Central GBS Systems Registry (REQ-070, REQ-071)', () => {
  let serverInstance;
  let devToken;
  const devEmail = 'phase24-registry-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase24Registry#2026!';
  const deviceFp = 'DEV-PHASE24-REGISTRY-FP01';

  beforeAll(async () => {
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const devInfo = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      fullName: 'Phase 24 Registry Auditor',
      returnSecretForBootstrap: true
    });
    const totpCode = generateCurrentTotpCode(devInfo.bootstrapTotpSecret);

    serverInstance = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const loginRes = await request(serverInstance.app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        totpCode,
        deviceFingerprint: deviceFp,
        deviceLabel: 'Phase 24 CI Verification Host',
        trustFirstDevice: true
      });
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);
    if (serverInstance) {
      await serverInstance.shutdown();
    }
  });

  test('REQ-070: scripts/deploy-report.js generates clean, secret-free Markdown & JSON deployment reports with paired migrations', async () => {
    const migrations = listMigrationFiles();
    expect(migrations.up.length).toBeGreaterThanOrEqual(13);
    expect(migrations.down.length).toBe(migrations.up.length);

    const { report, markdown } = await generateDeploymentReport({ writeFiles: true });
    expect(report.migrations.upCount).toBe(migrations.up.length);
    expect(report.migrations.pairedRollbackComplete).toBe(true);
    expect(report.system.renderServiceName).toBe('gbs-motor-vehicle-system');
    expect(report.system.liveUrl).toBe('https://gbs-motor-vehicle-system.onrender.com');
    expect(report.qualityAndTraceability.rollbackRunbookPath).toBe('docs/ROLLBACK.md');
    expect(report.registeredSystemsCount).toBeGreaterThanOrEqual(5);

    expect(fs.existsSync(path.join(ROOT_DIR, 'docs', 'DEPLOYMENT_REPORT.md'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT_DIR, '.build', 'last-deployment-report.json'))).toBe(true);
    expect(markdown).toContain('GBS UIMDES — Automated Deployment Verification Report');
    expect(markdown).toContain('docs/ROLLBACK.md');
    expect(markdown).not.toMatch(/postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/i);
  });

  test('REQ-070: docs/ROLLBACK.md and .github/workflows/ci-cd.yml enforce safe migrations, rollback procedures & automated reporting', () => {
    const rollbackDoc = fs.readFileSync(path.join(ROOT_DIR, 'docs', 'ROLLBACK.md'), 'utf8');
    expect(rollbackDoc).toContain('Render Dashboard Instant Rollback');
    expect(rollbackDoc).toContain('git revert');
    expect(rollbackDoc).toContain('npm run migrate:down');
    expect(rollbackDoc).toContain('backup-pre-stage2-20261220');
    expect(rollbackDoc).toContain('RESTORE PRODUCTION DATABASE');
    expect(rollbackDoc).toContain('Post-Rollback Verification Checklist');

    const ciYaml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'ci-cd.yml'), 'utf8');
    expect(ciYaml).toContain('postgres:18');
    expect(ciYaml).toContain('npm run startup:verify');
    expect(ciYaml).toContain('npm test');
    expect(ciYaml).toContain('npm run deploy:report');
    expect(ciYaml).toContain('actions/upload-artifact@v4');
    expect(ciYaml).toContain('GITHUB_STEP_SUMMARY');
    expect(ciYaml).toContain('RENDER_DEPLOY_HOOK_URL');
  });

  test('REQ-071: Central GBS Systems Registry tracks all systems with strict ACTIVE_TARGET isolation and zero secrets', () => {
    const registryPath = path.join(ROOT_DIR, '.build', 'gbs-systems-registry.json');
    const registryDocPath = path.join(ROOT_DIR, 'docs', 'GBS_SYSTEMS_REGISTRY.md');
    expect(fs.existsSync(registryPath)).toBe(true);
    expect(fs.existsSync(registryDocPath)).toBe(true);

    const raw = fs.readFileSync(registryPath, 'utf8');
    expect(raw).not.toMatch(/postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/i);
    expect(raw).not.toContain('sk_live_');

    const registry = JSON.parse(raw);
    expect(Array.isArray(registry.systems)).toBe(true);
    expect(registry.systems.length).toBeGreaterThanOrEqual(5);

    const activeTargets = registry.systems.filter((s) => s.managementScope === 'ACTIVE_TARGET');
    expect(activeTargets.length).toBe(1);
    expect(activeTargets[0].systemId).toBe('gbs-motor-vehicle-system');
    expect(activeTargets[0].renderServiceId).toBe('srv-dchiillg1s2s73ert8ug');
    expect(activeTargets[0].liveUrl).toBe('https://gbs-motor-vehicle-system.onrender.com');
    expect(activeTargets[0].databaseStatus.migrationsApplied).toBeGreaterThanOrEqual(13);

    for (const sys of registry.systems) {
      expect(sys.systemName).toBeTruthy();
      expect(sys.repository).toBeTruthy();
      expect(sys.renderService).toBeTruthy();
      expect(sys.liveUrl).toMatch(/^https:\/\//);
      expect(sys.status).toBeTruthy();
      expect(sys.databaseStatus).toBeTruthy();
      expect(sys.plan).toBeTruthy();
    }
  });

  test('REQ-070 & REQ-071: GET /api/v1/dev-control/deployments surfaces Central GBS Systems Registry, rollback runbook & deployment report', async () => {
    expect(devToken).toBeTruthy();
    const res = await request(serverInstance.app)
      .get('/api/v1/dev-control/deployments')
      .set('Authorization', `Bearer ${devToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.rollbackRunbook.available).toBe(true);
    expect(res.body.rollbackRunbook.path).toBe('docs/ROLLBACK.md');
    expect(res.body.lastDeploymentReport).toBeTruthy();
    expect(res.body.gbsSystemsRegistry.systems.length).toBeGreaterThanOrEqual(5);
    expect(res.body.migrationsAppliedCount).toBeGreaterThanOrEqual(13);
  });
});
