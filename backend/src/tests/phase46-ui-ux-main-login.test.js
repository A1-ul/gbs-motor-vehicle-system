'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

const FRONTEND_SRC = path.resolve(__dirname, '../../../frontend/src');

describe('Phase 46 (CP-046) — Main Login Page Redesign Matching GBS Blueprint With Actual System Logo & Harmonized Auth/Public Pages', () => {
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

  test('MainLoginPage.jsx matches the GBS Main Login blueprint with actual GBS system logo (GbsSystemLogo), 4-pillar trust bar, Remember Me, password toggle & zero hidden-portal exposure', () => {
    const src = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/MainLoginPage.jsx'), 'utf8');

    // Uses actual GBS system logo crest (not the blueprint globe)
    expect(src).toContain('GbsSystemLogo');

    // Blueprint hero, pillars, card header, form controls & footer
    expect(src).toContain('Welcome to');
    expect(src).toContain('GBS COMPANY');
    expect(src).toContain('Secure');
    expect(src).toContain('Reliable');
    expect(src).toContain('Innovative');
    expect(src).toContain('Sign In to Your Account');
    expect(src).toContain('Secure Access');
    expect(src).toContain('Trusted Partner');
    expect(src).toContain('High Performance');
    expect(src).toContain('24/7 Support');
    expect(src).toContain('Remember Me');
    expect(src).toContain('showPassword');
    expect(src).toContain('to="/onboarding"');
    expect(src).toContain('Build a Smarter Future Together');

    // Royal Crimson & Gold palette
    expect(src).toMatch(/#5B0812|#6B0D18|#7A1220/i);
    expect(src).toMatch(/#D49A2A|#F3C969/i);

    // Blueprint Developer Access button (protected by Password + TOTP MFA + Device Verification)
    expect(src).toContain('/gbs-dev-portal');
    expect(src).toContain('Developer Access');
    expect(src).not.toContain('DEVELOPER');
  });

  test('RoleAuthPage.jsx and PublicPortalPage.jsx are harmonized in Royal Crimson & Gold with GbsSystemLogo, Light/Dark controls, /login navigation & zero hidden-portal exposure', () => {
    const roleAuthSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/RoleAuthPage.jsx'), 'utf8');
    const publicPortalSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/PublicPortalPage.jsx'), 'utf8');

    for (const src of [roleAuthSrc, publicPortalSrc]) {
      expect(src).toContain('GbsSystemLogo');
      expect(src).toContain('useTheme');
      expect(src).toContain('to="/login"');
      expect(src).toContain('INTELLIGENCE TALKS TO WISDOM');
      expect(src).not.toContain('gbs-dev-portal');
      expect(src).not.toContain('DEVELOPER');
    }

    expect(roleAuthSrc).toContain('showPassword');
    expect(publicPortalSrc).toContain('RoleWalkthroughPlayer');
    expect(publicPortalSrc).toContain('to="/onboarding"');
  });

  test('Direct SPA routes (/login, /login/ENGINEER, /) serve 200 text/html cleanly on the running server', async () => {
    for (const route of ['/login', '/login/ENGINEER', '/']) {
      const res = await request(srv.app).get(route);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
    }
  });
});
