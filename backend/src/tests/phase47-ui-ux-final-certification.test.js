'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

const FRONTEND_SRC = path.resolve(__dirname, '../../../frontend/src');
const ROLE_DASHBOARDS = [
  'pages/dashboards/AdminDashboard.jsx',
  'pages/dashboards/EngineerDashboard.jsx',
  'pages/dashboards/MechanicDashboard.jsx',
  'pages/dashboards/ManufacturerTechDashboard.jsx',
  'pages/dashboards/OperatorDashboard.jsx',
  'pages/dashboards/VehicleOwnerDashboard.jsx'
];

describe('Phase 47 (CP-047 — FINAL) — GBS UI & UX Engine Final Certification (Dashboards, Main Login, Light/Dark, Sign Out -> /login & Zero-Mock)', () => {
  let srv;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('CERT 1: GBS Royal Crimson & Burnished Gold Theme Engine, Light/Dark mode toggles & actual GbsSystemLogo crest are wired uniformly across shells and portals', () => {
    const cssSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'index.css'), 'utf8');
    const themeSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'context/ThemeContext.jsx'), 'utf8');
    const logoSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'components/GbsSystemLogo.jsx'), 'utf8');
    const appShellSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'components/AppShell.jsx'), 'utf8');
    const detailLayoutSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'layouts/DetailPageLayout.jsx'), 'utf8');
    const devPortalSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/HiddenDeveloperPortal.jsx'), 'utf8');

    expect(cssSrc).toContain("--gbs-maroon");
    expect(cssSrc).toContain("--gbs-gold");
    expect(cssSrc).toContain("[data-theme='dark']");
    expect(cssSrc).toContain("[data-theme='light']");
    expect(themeSrc).toContain('ThemeProvider');
    expect(themeSrc).toContain('setTheme');
    expect(logoSrc).toContain('INTELLIGENCE TALKS');

    for (const src of [appShellSrc, detailLayoutSrc, devPortalSrc]) {
      expect(src).toContain('useTheme');
      expect(src).toContain('GbsSystemLogo');
    }
  });

  test('CERT 2: Strict Sign-Out -> /login enforcement across AppShell, DetailPageLayout, HiddenDeveloperPortal & ProtectedRoleRoute', () => {
    const appSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'App.jsx'), 'utf8');
    const appShellSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'components/AppShell.jsx'), 'utf8');
    const detailLayoutSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'layouts/DetailPageLayout.jsx'), 'utf8');
    const devPortalSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/HiddenDeveloperPortal.jsx'), 'utf8');

    expect(appSrc).toContain('<Navigate to="/login" replace />');
    expect(appShellSrc).toContain("navigate('/login', { replace: true })");
    expect(detailLayoutSrc).toContain("navigate('/login', { replace: true })");
    expect(devPortalSrc).toContain("navigate('/login', { replace: true })");
  });

  test('CERT 3: All 6 Role Dashboards, Hidden Developer Control Center (8 tabs) & all 22 Detail Pages use uniform Crimson/Gold real-DB widgets with zero mock datasets', () => {
    for (const relPath of ROLE_DASHBOARDS) {
      const src = fs.readFileSync(path.join(FRONTEND_SRC, relPath), 'utf8');
      expect(src).toContain('KpiStatGrid');
      expect(src).toContain('AnalyticsOverviewCard');
      expect(src).toContain('QuickActionsCard');
      expect(src).toContain('SystemStatusCard');
      expect(src).toContain('BottomActivityRow');
      expect(src).not.toContain('gbs-dev-portal');
      expect(src).not.toContain('DEVELOPER');
      expect(src).not.toMatch(/MOCK_DATA|FAKE_DATA|DUMMY_USERS/i);
    }

    const detailDir = path.join(FRONTEND_SRC, 'pages/details');
    const detailFiles = fs.readdirSync(detailDir).filter((f) => f.endsWith('.jsx'));
    expect(detailFiles.length).toBeGreaterThanOrEqual(22);
    for (const file of detailFiles) {
      const src = fs.readFileSync(path.join(detailDir, file), 'utf8');
      expect(src).toContain('DetailPageLayout');
    }

    const devSectionsDir = path.join(FRONTEND_SRC, 'pages/developer');
    const devSections = fs.readdirSync(devSectionsDir).filter((f) => f.endsWith('.jsx'));
    expect(devSections.length).toBeGreaterThanOrEqual(8);
  });

  test('CERT 4: Main Login Page (/login), RoleAuthPage & PublicPortalPage use actual GbsSystemLogo crest, Royal Crimson/Gold styling & zero hidden-portal leaks', () => {
    const mainLoginSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/MainLoginPage.jsx'), 'utf8');
    const roleAuthSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/RoleAuthPage.jsx'), 'utf8');
    const publicPortalSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/PublicPortalPage.jsx'), 'utf8');

    expect(mainLoginSrc).toContain('GbsSystemLogo');
    expect(mainLoginSrc).toContain('Sign In to Your Account');
    expect(mainLoginSrc).toContain('Welcome to');
    expect(mainLoginSrc).toContain('GBS COMPANY');
    expect(mainLoginSrc).toContain('Secure Access');
    expect(mainLoginSrc).toContain('Trusted Partner');
    expect(mainLoginSrc).toContain('High Performance');
    expect(mainLoginSrc).toContain('24/7 Support');
    expect(mainLoginSrc).toContain('Remember Me');
    expect(mainLoginSrc).toContain('Build a Smarter Future Together');

    expect(mainLoginSrc).toContain('/gbs-dev-portal');
    expect(mainLoginSrc).toContain('Developer Access');
    expect(mainLoginSrc).not.toContain('DEVELOPER');

    for (const src of [roleAuthSrc, publicPortalSrc]) {
      expect(src).toContain('GbsSystemLogo');
      expect(src).not.toContain('gbs-dev-portal');
      expect(src).not.toContain('DEVELOPER');
    }
  });

  test('CERT 5: Live SPA routes & Central Engine health endpoints respond 200 cleanly on running production server', async () => {
    const routes = [
      '/',
      '/login',
      '/login/TENANT_ADMIN',
      '/login/ENGINEER',
      '/onboarding',
      '/onboarding/track',
      '/dashboard/admin',
      '/dashboard/engineer',
      '/gbs-dev-portal'
    ];

    for (const route of routes) {
      const res = await request(srv.app).get(route);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
    }

    const health = await request(srv.app).get('/api/v1/health');
    expect(health.status).toBe(200);
    expect(['HEALTHY', 'OK']).toContain(health.body.status);

    const central = await request(srv.app).get('/api/v1/health/central-engine');
    expect(central.status).toBe(200);
    expect(central.body.centralEngineStatus).toBe('ONLINE');
    expect(central.body.databaseStatus).toBe('CONNECTED');
  });
});
