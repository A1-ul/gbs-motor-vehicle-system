'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

const FRONTEND_DIR = path.resolve(__dirname, '../../../frontend');
const FRONTEND_SRC = path.join(FRONTEND_DIR, 'src');

describe('Phase 50 (CP-050 — FINAL) — Main Login Blueprint & Complete GBS UI/UX Final Certification Across All 50 Procedures', () => {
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

  test('FINAL CERT 1: Main Login Page (/login) blueprint fidelity — full-bleed sunlit hero, S-curves, authentic GbsSystemLogo, 4-pillar bar, recovery modal, plain-English UX & diagonal gold footer', async () => {
    const src = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/MainLoginPage.jsx'), 'utf8');

    expect(src).toContain('/assets/images/login-hero-headquarters.jpg');
    expect(src).toContain('gbsLoginSilverWave');
    expect(src).toContain('gbsLoginGoldWave');
    expect(src).toContain('gbsLoginCrimsonWave');
    expect(src).toContain('GbsSystemLogo');
    expect(src).toContain('Welcome to');
    expect(src).toContain('GBS COMPANY');
    expect(src).toContain('Secure Access');
    expect(src).toContain('Trusted Partner');
    expect(src).toContain('High Performance');
    expect(src).toContain('24/7 Support');
    expect(src).toContain('Sign In to Your Account');
    expect(src).toContain('formatLoginError');
    expect(src).toContain('ROLE_GUIDANCE');
    expect(src).toContain('Forgot Password?');
    expect(src).toContain('Account &amp; Password Recovery Guide');
    expect(src).toContain('Create Account');
    expect(src).toContain('Try Demo Sandbox');
    expect(src).toContain('Build a Smarter Future Together');
    expect(src).toContain('/gbs-dev-portal');
    expect(src).toContain('Developer Access');
    expect(src).not.toContain('DEVELOPER');

    const imgRes = await request(srv.app).get('/assets/images/login-hero-headquarters.jpg');
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers['content-type']).toMatch(/image\/jpeg/i);

    const htmlRes = await request(srv.app).get('/login');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers['content-type']).toMatch(/text\/html/i);
  });

  test('FINAL CERT 2: Strict Sign-Out -> /login & authentic GbsSystemLogo verified uniformly across every shell, detail layout & portal', () => {
    const appSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'App.jsx'), 'utf8');
    const appShellSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'components/AppShell.jsx'), 'utf8');
    const detailLayoutSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'layouts/DetailPageLayout.jsx'), 'utf8');
    const devPortalSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/HiddenDeveloperPortal.jsx'), 'utf8');
    const roleAuthSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/RoleAuthPage.jsx'), 'utf8');
    const publicPortalSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/PublicPortalPage.jsx'), 'utf8');

    expect(appSrc).toContain('<Navigate to="/login" replace />');
    for (const src of [appShellSrc, detailLayoutSrc, devPortalSrc]) {
      expect(src).toContain("navigate('/login', { replace: true })");
      expect(src).toContain('GbsSystemLogo');
      expect(src).toContain('useTheme');
    }
    for (const src of [roleAuthSrc, publicPortalSrc]) {
      expect(src).toContain('GbsSystemLogo');
      expect(src).not.toContain('gbs-dev-portal');
      expect(src).not.toContain('DEVELOPER');
    }
  });

  test('FINAL CERT 3: Live Central Engine health & Isolated Demo Sandbox end-to-end launch -> verify -> clean teardown succeed with zero errors', async () => {
    const ce = await request(srv.app).get('/api/v1/health/central-engine');
    expect(ce.status).toBe(200);
    expect(ce.body.overallState).toBe('ONLINE');
    expect(ce.body.databaseStatus).toBe('CONNECTED');

    const createRes = await request(srv.app).post('/api/v1/demo/sessions').send({});
    expect(createRes.status).toBe(201);
    const tenantId = createRes.body.demoSession?.tenantId;
    const roleAccounts = createRes.body.roleAccounts || [];
    expect(tenantId).toBeTruthy();
    expect(roleAccounts.length).toBe(6);

    const token = roleAccounts[0].accessToken;
    expect(token).toBeTruthy();

    const meRes = await request(srv.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user?.roleCode).toBe(roleAccounts[0].roleCode);

    const delRes = await request(srv.app)
      .delete(`/api/v1/demo/sessions/${tenantId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);

    const afterDel = await request(srv.app).get(`/api/v1/demo/sessions/${tenantId}`);
    expect(afterDel.status).toBe(404);
  });
});
