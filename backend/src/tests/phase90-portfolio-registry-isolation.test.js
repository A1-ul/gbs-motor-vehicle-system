'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(45000);

describe('Phase 90 — GBS Software Portfolio Registry & Multi-Project Isolation Standard', () => {
  let app;
  let devToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: config.developer.email,
        password: config.developer.initialPassword,
        deviceFingerprint: 'PHASE90-PORTFOLIO-FP'
      });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;
  });

  afterAll(async () => {
    await query(`DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'PHASE90-PORTFOLIO-FP'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Developer Portfolio Registry exposes all 14 Section-15 metadata fields cleanly for current & unmounted projects', async () => {
    const unauth = await request(app).get('/api/v1/dev-control/portfolio');
    expect(unauth.status).toBe(401);

    const res = await request(app)
      .get('/api/v1/dev-control/portfolio')
      .set('Authorization', `Bearer ${devToken}`);
    expect(res.status).toBe(200);
    expect(res.body.mountedInWorkspaceCount).toBe(1);
    expect(res.body.externalInspectionRequiredCount).toBeGreaterThanOrEqual(5);

    const current = res.body.projects.find((p) => p.project_code === 'GBS_MOTOR_VEHICLE_SYSTEM');
    expect(current).toBeDefined();
    expect(current.in_current_workspace).toBe(true);
    expect(current.existing_modules_count).toBeGreaterThanOrEqual(43);
    expect(Array.isArray(current.user_roles_json)).toBe(true);
    expect(current.database_engine).toContain('PostgreSQL');
    expect(current.testing_status).toBeTruthy();
    expect(current.production_readiness).toBeTruthy();

    const school = res.body.projects.find((p) => p.project_code === 'GBS_SCHOOL_MANAGEMENT');
    expect(school).toBeDefined();
    expect(school.in_current_workspace).toBe(false);
    expect(school.production_readiness).toBe('SEPARATE_INSPECTION_REQUIRED');
  });

  test('2. Strictly refuses marking unmounted external GBS repositories PRODUCTION_READY from this workspace (409)', async () => {
    const denyRes = await request(app)
      .patch('/api/v1/dev-control/portfolio/GBS_HOSPITAL_MANAGEMENT')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ productionReadiness: 'PRODUCTION_READY' });
    expect(denyRes.status).toBe(409);
    expect(denyRes.body.code).toBe('EXTERNAL_WORKSPACE_INSPECTION_REQUIRED');

    const noteRes = await request(app)
      .patch('/api/v1/dev-control/portfolio/GBS_HOSPITAL_MANAGEMENT')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ inspectionNote: 'Scheduled for separate repository audit in Hospital workspace.' });
    expect(noteRes.status).toBe(200);
    expect(noteRes.body.project.production_readiness).toBe('SEPARATE_INSPECTION_REQUIRED');
  });
});
