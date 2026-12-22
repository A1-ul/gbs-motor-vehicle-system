'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { signAccessToken } = require('../security/token.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

describe('Phase 75 — GBS Universal AI Voice Assistant Phase 4: Universal AI System & Module Registry', () => {
  const app = createApp();
  let tenantId;
  let adminToken;
  let ownerToken;
  let devToken;
  let createdConnectorSystemId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const r = crypto.randomBytes(3).toString('hex').toUpperCase();
    const tRes = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase75 Registry Org','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P75-${r}`, `P75-${r}`, `INS-P75-${r}`, `SUB-P75-${r}`]
    );
    tenantId = tRes.rows[0].id;

    const uAdmin = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P75 Admin', 'hash', 'TENANT_ADMIN', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantId, `p75-adm-${r.toLowerCase()}@test.local`]
    );
    const uOwner = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P75 Owner', 'hash', 'VEHICLE_OWNER', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantId, `p75-own-${r.toLowerCase()}@test.local`]
    );

    adminToken = signAccessToken({ userId: uAdmin.rows[0].id, tenantId, roleCode: 'TENANT_ADMIN', competenceTier: 4 });
    ownerToken = signAccessToken({ userId: uOwner.rows[0].id, tenantId, roleCode: 'VEHICLE_OWNER', competenceTier: 0 });

    const devLogin = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: config.developer.email, password: config.developer.initialPassword });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;
  });

  afterAll(async () => {
    if (createdConnectorSystemId) {
      await query('DELETE FROM gbs_ai_system_connectors WHERE system_id = $1', [createdConnectorSystemId]).catch(() => {});
      await query('DELETE FROM gbs_ai_voice_audit_logs WHERE active_system_id = $1', [createdConnectorSystemId]).catch(() => {});
    }
    if (tenantId) {
      await query('DELETE FROM users WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tenantId]).catch(() => {});
    }
    await closePool();
  });

  test('1. Lists all registered GBS products, enforces role-specific navigation maps (excluding Developer Portal), and reports truthful live vs external health', async () => {
    const sysRes = await request(app)
      .get('/api/v1/ai-voice/registry/systems')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(sysRes.status).toBe(200);
    expect(sysRes.body.count).toBeGreaterThanOrEqual(8);
    const uimdes = sysRes.body.systems.find((s) => s.systemId === 'gbs-motor-vehicle-system');
    expect(uimdes.adapterStatus).toBe('LIVE_CONNECTED');

    // Admin navigation map includes billing, migration, fleet, diagnostics, etc.
    const adminMap = await request(app)
      .get('/api/v1/ai-voice/registry/navigation-map')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminMap.status).toBe(200);
    const adminModIds = adminMap.body.navigationMap.modules.map((m) => m.moduleId);
    expect(adminModIds).toContain('fleet');
    expect(adminModIds).toContain('billing');
    expect(adminModIds).toContain('migration');
    expect(JSON.stringify(adminMap.body)).not.toContain('dev-portal');

    // Vehicle Owner map MUST NOT contain billing, migration, or audit
    const ownerMap = await request(app)
      .get('/api/v1/ai-voice/registry/navigation-map')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerMap.status).toBe(200);
    const ownerModIds = ownerMap.body.navigationMap.modules.map((m) => m.moduleId);
    expect(ownerModIds).toContain('reports');
    expect(ownerModIds).not.toContain('billing');
    expect(ownerModIds).not.toContain('migration');
    expect(ownerModIds).not.toContain('audit');

    // Truthful live health probe vs external connector status
    const liveHealth = await request(app)
      .get('/api/v1/ai-voice/registry/systems/gbs-motor-vehicle-system/health')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(liveHealth.status).toBe(200);
    expect(liveHealth.body.health.healthStatus).toBe('HEALTHY');
    expect(liveHealth.body.health.databaseReachable).toBe(true);

    const extHealth = await request(app)
      .get('/api/v1/ai-voice/registry/systems/gbs-nsms/health')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(extHealth.status).toBe(200);
    expect(extHealth.body.health.healthStatus).toBe('EXTERNAL_CONNECTOR_NOT_MOUNTED');
    expect(extHealth.body.health.databaseReachable).toBe(false);
  });

  test('2. Pluggable future GBS system registration requires Central Developer RBAC and starts in truthful REGISTERED_EXTERNAL_CONNECTOR_READY', async () => {
    createdConnectorSystemId = `gbs-ams-${crypto.randomBytes(2).toString('hex')}`;

    // Tenant admin MUST be rejected (401/403)
    const denied = await request(app)
      .post('/api/v1/central-control/registry/ai-connectors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        systemId: createdConnectorSystemId,
        systemName: 'GBS Agricultural Management System',
        productCategory: 'AGRICULTURE'
      });
    expect([401, 403]).toContain(denied.status);

    // Central Developer registers future system cleanly without touching core AI code
    const created = await request(app)
      .post('/api/v1/central-control/registry/ai-connectors')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        systemId: createdConnectorSystemId,
        systemName: 'GBS Agricultural Management System',
        productCategory: 'AGRICULTURE',
        supportedModules: ['farms', 'harvests', 'equipment'],
        supportedOperations: ['get_dashboard_summary', 'navigate_to_module']
      });
    expect(created.status).toBe(201);
    expect(created.body.connector.system_id).toBe(createdConnectorSystemId);
    expect(created.body.connector.adapter_status).toBe('REGISTERED_EXTERNAL_CONNECTOR_READY');
  });
});
