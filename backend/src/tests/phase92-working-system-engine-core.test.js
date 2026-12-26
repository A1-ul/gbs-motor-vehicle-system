'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(45000);

describe('Phase 92 (Working System Engine Phase 1) — Times New Roman Typography, Deeper Ink Contrast, PWA Upgrade & Working System Audit API', () => {
  let app;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();
  });

  afterAll(async () => {
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. GET /api/v1/health/working-system verifies all 12 Phases, 20 Layers, 13 Response Conditions & Step 4 Completeness Areas', async () => {
    const res = await request(app).get('/api/v1/health/working-system');
    expect(res.status).toBe(200);
    expect(res.body.overallWorkingStatus).toBe('VERIFIED_WORKING_MANAGEMENT_SYSTEM');
    expect(res.body.layersCount).toBe(20);
    expect(res.body.twelvePhasesVerified).toBe(12);
    expect(res.body.twelvePhasesTotal).toBe(12);
    expect(res.body.supportedResponseConditions).toHaveLength(13);
    expect(res.body.readinessLevels.level1_technicalCorrectness).toBe(true);
    expect(res.body.readinessLevels.level2_operationalCorrectness).toBe(true);
    expect(res.body.readinessLevels.level3_userResponseCorrectness).toBe(true);
    expect(res.body.step4CompletenessAreas.requirementsTraceability).toBe(true);
    expect(res.body.step4CompletenessAreas.independentVerification).toBe(true);
  });

  test('2. Frontend enforces Times New Roman typography, deeper ink contrast & PWA SW auto-upgrade listener', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../../frontend/src/index.css'), 'utf8');
    expect(css).toContain("font-family: 'Times New Roman'");
    expect(css).toContain('--gbs-text: #120709');
    expect(css).toContain('--gbs-text: #fffaf2');

    const sw = fs.readFileSync(path.join(__dirname, '../../../frontend/public/sw.js'), 'utf8');
    expect(sw).toContain('SKIP_WAITING');

    const syncBar = fs.readFileSync(path.join(__dirname, '../../../frontend/src/components/OfflineSyncBar.jsx'), 'utf8');
    expect(syncBar).toContain('updatefound');
    expect(syncBar).toContain('Upgrade App Ready');
    expect(syncBar).not.toMatch(/\btitle\s*=/);
  });
});
