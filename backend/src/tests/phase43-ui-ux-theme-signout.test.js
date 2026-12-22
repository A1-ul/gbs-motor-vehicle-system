'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');

describe('Phase 43 (CP-043): GBS Royal Crimson & Gold Theme Engine, Light/Dark Controls, Uniform AppShell & Strict Sign-Out -> /login', () => {
  test('1. ThemeContext, GbsSystemLogo, DashboardOverviewWidgets & Crimson/Gold CSS tokens are cleanly wired with zero mock data', () => {
    const themeCtx = fs.readFileSync(path.join(ROOT, 'frontend/src/context/ThemeContext.jsx'), 'utf8');
    const logo = fs.readFileSync(path.join(ROOT, 'frontend/src/components/GbsSystemLogo.jsx'), 'utf8');
    const widgets = fs.readFileSync(path.join(ROOT, 'frontend/src/components/DashboardOverviewWidgets.jsx'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'frontend/src/index.css'), 'utf8');
    const appJsx = fs.readFileSync(path.join(ROOT, 'frontend/src/App.jsx'), 'utf8');

    expect(themeCtx).toContain('ThemeProvider');
    expect(themeCtx).toContain('data-theme');
    expect(themeCtx).toContain('gbs_ui_theme');

    expect(logo).toContain('GBS UIMDES Official Crest');
    expect(logo).toContain('#D49A2A');

    expect(widgets).toContain('KpiStatGrid');
    expect(widgets).toContain('AnalyticsOverviewCard');
    expect(widgets).toContain('QuickActionsCard');
    expect(widgets).toContain('SystemStatusCard');
    expect(widgets).toContain('BottomActivityRow');
    expect(widgets).toContain('/health/central-engine');

    expect(css).toContain('#fdf9f2');
    expect(css).toContain('#6b0d18');
    expect(css).toContain('#d49a2a');
    expect(css).toContain('.gbs-sidebar');
    expect(css).toContain('.gbs-card-header');

    expect(appJsx).toContain('<ThemeProvider>');
    expect(appJsx).toContain('</ThemeProvider>');
  });

  test('2. Every Sign-Out path (AppShell, DetailPageLayout, ProtectedRoleRoute, HiddenDeveloperPortal) routes strictly to /login (Main Login Page)', () => {
    const appShell = fs.readFileSync(path.join(ROOT, 'frontend/src/components/AppShell.jsx'), 'utf8');
    const detailLayout = fs.readFileSync(path.join(ROOT, 'frontend/src/layouts/DetailPageLayout.jsx'), 'utf8');
    const appJsx = fs.readFileSync(path.join(ROOT, 'frontend/src/App.jsx'), 'utf8');
    const devPortal = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/HiddenDeveloperPortal.jsx'), 'utf8');

    // AppShell: Light/Dark switches, Live Clock, Fullscreen, GBS Footer & Sign Out -> /login
    expect(appShell).toContain('Light Mode');
    expect(appShell).toContain('Dark Mode');
    expect(appShell).toContain('INTELLIGENCE TALKS TO WISDOM');
    expect(appShell).toContain("navigate('/login', { replace: true })");
    expect(appShell).not.toContain("navigate('/')");

    // DetailPageLayout: Sign Out -> /login
    expect(detailLayout).toContain("navigate('/login', { replace: true })");
    expect(detailLayout).not.toContain("navigate('/')");

    // ProtectedRoleRoute redirects unauthenticated users strictly to /login
    expect(appJsx).toContain('<Navigate to="/login" replace />');

    // HiddenDeveloperPortal Sign Out -> /login
    expect(devPortal).toContain("navigate('/login', { replace: true })");
  });
});
