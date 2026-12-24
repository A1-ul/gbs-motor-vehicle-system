'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { generateDeploymentReport, listMigrationFiles } = require('../../../scripts/deploy-report');

const ROOT_DIR = path.resolve(__dirname, '../../..');

describe('Phase 29 (FINAL) — Full Second Command & Production Readiness Certification', () => {
  let srv;

  beforeAll(async () => {
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('All 21 dedicated detail routes, Main Login (/login), Public Portal (/) & Hidden Developer Portal serve 200 SPA HTML for desktop/mobile deep-links & browser Back/Forward', async () => {
    const sampleId = '11111111-1111-4111-8111-111111111111';
    const routes = [
      '/',
      '/login',
      '/register-institution',
      '/gbs-dev-portal',
      `/gbs-dev-portal/tenants/${sampleId}`,
      `/gbs-dev-portal/users/${sampleId}`,
      `/gbs-dev-portal/subscriptions/${sampleId}`,
      `/gbs-dev-portal/backups/${sampleId}`,
      '/gbs-dev-portal/logs',
      `/gbs-dev-portal/logs/${sampleId}`,
      `/gbs-dev-portal/crashes/${sampleId}`,
      '/gbs-dev-portal/data-audit',
      `/dashboard/users/${sampleId}`,
      `/dashboard/machines/${sampleId}`,
      `/dashboard/faults/${sampleId}`,
      `/dashboard/reports/${sampleId}`,
      '/dashboard/notifications',
      '/dashboard/subscription',
      `/dashboard/invoices/${sampleId}`,
      '/dashboard/audit',
      `/dashboard/consultations/${sampleId}`,
      `/dashboard/migrations/${sampleId}`,
      '/dashboard/guides',
      `/dashboard/knowledge/${sampleId}`,
      `/dashboard/ai-diagnostics/${sampleId}`
    ];

    for (const r of routes) {
      const res = await request(srv.app).get(r);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/i);
      expect(res.text).toContain('id="root"');
      expect(res.text).toContain('viewport-fit=cover');
    }
  });

  test('All 21 detail pages, 7 Developer sections, BackButton, DetailPageLayout, useListState, Render-only policy, 13 paired migrations & 8-field report are certified', async () => {
    const detailsDir = path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'details');
    const detailFiles = fs.readdirSync(detailsDir).filter((f) => f.endsWith('.jsx'));
    expect(detailFiles.length).toBeGreaterThanOrEqual(21);
    for (const f of detailFiles) {
      const src = fs.readFileSync(path.join(detailsDir, f), 'utf8');
      expect(src).toContain('DetailPageLayout');
    }

    const devDir = path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'developer');
    const devSections = fs.readdirSync(devDir).filter((f) => f.endsWith('.jsx'));
    expect(devSections.length).toBeGreaterThanOrEqual(7);

    const migrations = listMigrationFiles();
    expect(migrations.up.length).toBeGreaterThanOrEqual(14);
    expect(migrations.down.length).toBe(migrations.up.length);

    const { report } = await generateDeploymentReport({ writeFiles: false });
    expect(report.hostingPolicy.exclusiveCloudProvider).toBe('RENDER_ONLY');
    expect(report.hostingPolicy.officialCompanyEmail).toBe('gabosei48@gmail.com');
    expect(report.eightFieldSummary.productionWebsiteUrl).toBe('https://gbs-motor-vehicle-system.onrender.com');
    expect(report.qualityAndTraceability.requirementsComplete).toBeGreaterThanOrEqual(93);
    expect(report.qualityAndTraceability.requirementsComplete).toBe(report.qualityAndTraceability.requirementsTotal);
    expect(report.qualityAndTraceability.requirementsPending).toBe(0);

    // Zero prohibited third-party hosting config files
    for (const forbidden of ['vercel.json', 'netlify.toml', 'railway.json', 'firebase.json']) {
      expect(fs.existsSync(path.join(ROOT_DIR, forbidden))).toBe(false);
    }
  });
});
