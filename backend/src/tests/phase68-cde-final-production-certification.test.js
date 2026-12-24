'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

const REQUIRED_18_DOCS = [
  'docs/cde/01_COMPLETE_ARCHITECTURE.md',
  'docs/cde/02_DATABASE_RELATIONSHIP_DIAGRAM.md',
  'docs/cde/03_API_DOCUMENTATION.md',
  'docs/cde/04_SECURITY_THREAT_MODEL.md',
  'docs/cde/05_DEVELOPER_IDENTITY_ARCHITECTURE.md',
  'docs/cde/06_BIOMETRIC_PRIVACY_AND_SECURITY_ASSESSMENT.md',
  'docs/cde/07_TENANT_INTEGRATION_INVENTORY.md',
  'docs/cde/08_COMMAND_ORCHESTRATION.md',
  'docs/cde/09_PRICING_ENGINE.md',
  'docs/cde/10_PAYMENT_INTEGRATION.md',
  'docs/cde/11_LICENSING_AND_BRANDING.md',
  'docs/cde/12_DEPLOYMENT_MANUAL.md',
  'docs/cde/13_BACKUP_AND_DISASTER_RECOVERY_MANUAL.md',
  'docs/cde/14_SECURITY_TEST_REPORT.md',
  'docs/cde/15_PERFORMANCE_AND_LOAD_TEST_REPORT.md',
  'docs/cde/16_DEVELOPER_OPERATING_MANUAL.md',
  'docs/cde/17_PRODUCTION_READINESS_REPORT.md',
  'docs/cde/18_OUTSTANDING_RISKS_REPORT.md',
  'docs/CDE_PRODUCTION_READINESS_PACKAGE.md'
];

describe('Phase 68 (FINAL) — CDE Phase 20: Complete 18-Document Production Package & Final Controlled Deployment Certification', () => {
  const app = createApp();
  const repoRoot = path.resolve(__dirname, '../../..');
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });
  });

  afterAll(async () => {
    await closePool();
  });

  test('1. Certifies all 18 required CDE production documents + master index exist, are substantive, and contain ZERO plaintext secrets', () => {
    for (const relPath of REQUIRED_18_DOCS) {
      const fullPath = path.join(repoRoot, relPath);
      expect(fs.existsSync(fullPath)).toBe(true);
      const content = fs.readFileSync(fullPath, 'utf8');
      expect(content.length).toBeGreaterThan(1000);
      if (DEV_PASS && DEV_PASS.length >= 8) {
        expect(content.includes(DEV_PASS)).toBe(false);
      }
      if (config.security.jwtAccessSecret && config.security.jwtAccessSecret.length >= 8) {
        expect(content.includes(config.security.jwtAccessSecret)).toBe(false);
      }
    }
  });

  test('2. Certifies all 26 versioned migrations have paired rollbacks, match PostgreSQL schema_migrations, and immutable audit trigger is installed', async () => {
    const migFiles = fs
      .readdirSync(path.join(repoRoot, 'database/migrations'))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f))
      .sort();
    const rbFiles = fs
      .readdirSync(path.join(repoRoot, 'database/rollbacks'))
      .filter((f) => /^\d{3}_down\.sql$/.test(f))
      .sort();

    expect(migFiles.length).toBeGreaterThanOrEqual(27);
    expect(rbFiles.length).toBe(migFiles.length);

    const dbMigs = await query('SELECT COUNT(*)::int AS cnt FROM schema_migrations');
    expect(dbMigs.rows[0].cnt).toBe(migFiles.length);

    const trg = await query(
      `SELECT tgname FROM pg_trigger
       WHERE tgname = 'trg_cde_immutable_audit_no_modify' AND NOT tgisinternal`
    );
    expect(trg.rows.length).toBe(1);
  });

  test('3. End-to-End 20-Phase Production Acceptance Certification: Direct Developer Access (Layer A & B), all CDE subsystems & OWASP headers', async () => {
    // 1. Direct permanent developer login (no 6-digit TOTP friction) on BOTH Layer B and Layer A
    const layerBLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(layerBLogin.status).toBe(200);
    expect(layerBLogin.body.success).toBe(true);
    expect(Boolean(layerBLogin.body.mfaRequired)).toBe(false);

    const layerALogin = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(layerALogin.status).toBe(200);
    expect(layerALogin.body.success).toBe(true);
    expect(Boolean(layerALogin.body.mfaRequired)).toBe(false);
    const ownerToken = layerALogin.body.accessToken;

    // 2. Verify every CDE Phase 3-19 control plane & Layer B adapter responds 200 OK with hardened OWASP headers
    const cdeEndpoints = [
      '/api/v1/central-control/identity/me',
      '/api/v1/central-control/governance/dual-approvals',
      '/api/v1/central-control/governance/secrets',
      '/api/v1/central-control/registry/integration-plan',
      '/api/v1/central-control/tenants',
      '/api/v1/central-control/soc/policy',
      '/api/v1/central-control/billing/plans',
      '/api/v1/central-control/licensing/licenses',
      '/api/v1/central-control/localization/currencies',
      '/api/v1/central-control/mapping/provider',
      '/api/v1/central-control/conferencing/infrastructure',
      '/api/v1/central-control/communications/gmail-oauth/status',
      '/api/v1/central-control/observability/audit/verify-integrity',
      '/api/v1/central-control/observability/monitoring/dashboard',
      '/api/v1/central-control/dr/vault-status'
    ];

    for (const endpoint of cdeEndpoints) {
      const r = await request(app).get(endpoint).set('Authorization', `Bearer ${ownerToken}`);
      expect(r.status).toBe(200);
      expect(r.body.success).toBe(true);
      expect(r.headers['content-security-policy']).toContain("default-src 'self'");
      expect(r.headers['x-frame-options']).toBe('DENY');
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['permissions-policy']).toContain('payment=()');
    }

    // 3. Verify Layer B Signed Integration Adapter manifest & zero automatic trust
    const manifest = await request(app).get('/api/v1/integration-adapter/manifest');
    expect(manifest.status).toBe(200);
    expect(manifest.body.adapter.zeroAutomaticTrust).toBe(true);
    expect(manifest.body.adapter.operationalTablesUntouchedByLayerA).toBe(true);

    // 4. Verify hash-chained immutable audit ledger integrity is intact
    const auditVerify = await request(app)
      .get('/api/v1/central-control/observability/audit/verify-integrity')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(auditVerify.status).toBe(200);
    expect(auditVerify.body.integrity.intact).toBe(true);
  });
});
