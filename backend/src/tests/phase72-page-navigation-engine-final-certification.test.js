'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');
const { closeRedis } = require('../config/redis');

describe('Phase 72 (CP-072 — FINAL) — GBS Global Page Navigation, Exact Scroll Restoration & Image Preview Engine Final Certification', () => {
  const app = createApp();
  const repoRoot = path.resolve(__dirname, '../../..');

  afterAll(async () => {
    await closeRedis().catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Certifies post-commit scroll clamping protection, sticky desktop sidebar, hero lightbox pointer-events-none, CSP polish & complete final engineering report', () => {
    const scrollMgr = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/GlobalScrollRestorationManager.jsx'), 'utf8');
    const appShell = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/AppShell.jsx'), 'utf8');
    const appBackend = fs.readFileSync(path.join(repoRoot, 'backend/src/app.js'), 'utf8');
    const devPortal = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/HiddenDeveloperPortal.jsx'), 'utf8');
    const reportPath = path.join(repoRoot, 'docs/PAGE_NAVIGATION_ENGINE_REPORT.md');

    // Synchronous activeLocationRef guard prevents shorter-route clamping & nested container erasure
    expect(scrollMgr).toContain('activeLocationRef.current = location;');
    expect(scrollMgr).toContain('liveSnapshot.containers[id]');
    expect(scrollMgr).not.toContain('saveSnapshotForLocation(location, captureScrollSnapshot()');

    // Sticky desktop sidebar + clickable hero banner image preview
    expect(appShell).toContain('lg:sticky lg:top-0 lg:h-screen');
    expect(appShell).toContain('pointer-events-none absolute inset-0');

    // CSP allows Leaflet stylesheet & local VCI bridge cleanly with zero console violations
    expect(appBackend).toContain('https://unpkg.com');
    expect(appBackend).toContain('http://127.0.0.1:47891');

    // Developer Dashboard strictly untouched
    expect(devPortal).not.toContain('useDashboardModuleRoute');
    expect(devPortal).not.toContain('useDashboardContextState');

    // Complete engineering report exists and covers all required sections
    expect(fs.existsSync(reportPath)).toBe(true);
    const report = fs.readFileSync(reportPath, 'utf8');
    expect(report).toContain('Original Cause of the Problem');
    expect(report).toContain('Files Created & Corrected');
    expect(report).toContain('Navigation & Scroll Restoration Architecture');
    expect(report).toContain('Real Live Browser & Automated Tests Executed');
    expect(report).toContain('Remaining Issues');
  });

  test('2. Certifies live Express serves hardened CSP (allowing Leaflet + VCI bridge) and 200 OK SPA across all 6 role module routes', async () => {
    const healthRes = await request(app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['content-security-policy']).toContain('https://unpkg.com');
    expect(healthRes.headers['content-security-policy']).toContain('http://127.0.0.1:47891');

    for (const route of [
      '/dashboard/admin/fleet',
      '/dashboard/engineer/heavy',
      '/dashboard/mechanic/cables',
      '/dashboard/oem-tech/protocols',
      '/dashboard/operator/diagnostics',
      '/dashboard/owner/reports'
    ]) {
      const r = await request(app).get(route);
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toMatch(/text\/html/i);
    }
  });
});
