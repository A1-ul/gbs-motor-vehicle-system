'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { closePool } = require('../config/database');

describe('Phase 70 (CP-070) — Page Navigation Engine Phase 2: Dedicated Per-Module Page Routes Across All 6 User Dashboards (Excludes Developer Portal)', () => {
  const app = createApp();
  const repoRoot = path.resolve(__dirname, '../../..');

  afterAll(async () => {
    await closePool();
  });

  test('1. All 6 institutional user dashboards wire useDashboardModuleRoute with PUSH history and dedicated AppShell module header (Developer Dashboard untouched)', () => {
    const appJsx = fs.readFileSync(path.join(repoRoot, 'frontend/src/App.jsx'), 'utf8');
    const appShell = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/AppShell.jsx'), 'utf8');
    const hookSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/hooks/useDashboardModuleRoute.js'), 'utf8');
    const devPortal = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/HiddenDeveloperPortal.jsx'), 'utf8');

    // Dedicated :moduleId routes for all 6 user roles in App.jsx
    for (const routePattern of [
      '/dashboard/admin/:moduleId',
      '/dashboard/engineer/:moduleId',
      '/dashboard/mechanic/:moduleId',
      '/dashboard/oem-tech/:moduleId',
      '/dashboard/operator/:moduleId',
      '/dashboard/owner/:moduleId'
    ]) {
      expect(appJsx).toContain(routePattern);
    }

    // Hook pushes real history entries (NEVER replace: true)
    expect(hookSrc).toContain('useParams');
    expect(hookSrc).toContain('navigate(targetPath');
    expect(hookSrc).not.toContain('replace: true');

    // AppShell renders dedicated module navigation bar (Back, Forward, Breadcrumb, Scroll Down) & sidebar scroll container
    expect(appShell).toContain('Dedicated Module Page Navigation Bar');
    expect(appShell).toContain('<BackButton');
    expect(appShell).toContain('navigate(1)');
    expect(appShell).toContain('data-scroll-container="gbs-sidebar-nav"');

    // All 6 institutional user dashboards wired
    const userDashboards = [
      ['AdminDashboard.jsx', '/dashboard/admin'],
      ['EngineerDashboard.jsx', '/dashboard/engineer'],
      ['MechanicDashboard.jsx', '/dashboard/mechanic'],
      ['ManufacturerTechDashboard.jsx', '/dashboard/oem-tech'],
      ['OperatorDashboard.jsx', '/dashboard/operator'],
      ['VehicleOwnerDashboard.jsx', '/dashboard/owner']
    ];
    for (const [fileName, basePath] of userDashboards) {
      const src = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/dashboards', fileName), 'utf8');
      expect(src).toContain('useDashboardModuleRoute');
      expect(src).toContain(basePath);
      expect(src).toContain('homeTabId={homeTab}');
      expect(src).toContain('homePath={homePath}');
    }

    // Developer Dashboard strictly excluded & untouched
    expect(devPortal).not.toContain('useDashboardModuleRoute');
    expect(appJsx).not.toContain('/gbs-dev-portal/:moduleId');
  });

  test('2. Live Express SPA serves 200 text/html cleanly for direct URL access and browser refresh across all 6 role module routes', async () => {
    const sampleModuleRoutes = [
      '/dashboard/admin/fleet',
      '/dashboard/admin/diagnostics',
      '/dashboard/admin/billing',
      '/dashboard/admin/migration',
      '/dashboard/engineer/heavy',
      '/dashboard/engineer/anatomy',
      '/dashboard/engineer/repair',
      '/dashboard/mechanic/cables',
      '/dashboard/mechanic/repair',
      '/dashboard/oem-tech/protocols',
      '/dashboard/oem-tech/firmware',
      '/dashboard/operator/diagnostics',
      '/dashboard/operator/heavy',
      '/dashboard/owner/reports',
      '/dashboard/owner/consultation'
    ];

    for (const route of sampleModuleRoutes) {
      const res = await request(app).get(route);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/i);
      expect(res.text).toMatch(/<div id="root"/i);
    }
  });
});
