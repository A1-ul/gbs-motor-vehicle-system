'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

describe('Phase 21 — Main Login Page (/login), Role Presentational Walkthroughs & Synchronized AI Voice Assistant (REQ-077)', () => {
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

  test('REQ-077: Interactive role walkthrough presentations serve all 6 visible roles with chapters, real photo assets & narration while strictly hiding DEVELOPER (404)', async () => {
    const visibleRoles = [
      'TENANT_ADMIN',
      'ENGINEER',
      'MECHANIC',
      'MANUFACTURER_TECH',
      'OPERATOR',
      'VEHICLE_OWNER'
    ];

    for (const roleCode of visibleRoles) {
      const res = await request(srv.app).get(`/api/v1/guides/walkthrough/${roleCode}`);
      expect(res.status).toBe(200);
      expect(res.body.walkthrough.roleCode).toBe(roleCode);
      expect(res.body.walkthrough.chapters.length).toBeGreaterThanOrEqual(2);
      expect(res.body.walkthrough.totalDurationSec).toBeGreaterThan(0);
      expect(res.body.walkthrough.chapters[0].imageUrl).toMatch(/^\/assets\/images\/.+\.png$/);
      expect(res.body.walkthrough.voiceSynthesis.clientWebSpeechSupported).toBe(true);
    }

    // Hidden DEVELOPER walkthrough MUST NEVER be exposed publicly
    const devRes = await request(srv.app).get('/api/v1/guides/walkthrough/DEVELOPER');
    expect(devRes.status).toBe(404);
  });

  test('Main Login Page (/login) and RoleWalkthroughPlayer are wired cleanly with zero DEVELOPER exposure and 200 SPA deep-link support', async () => {
    const frontendSrc = path.resolve(__dirname, '../../../frontend/src');
    const appSrc = fs.readFileSync(path.join(frontendSrc, 'App.jsx'), 'utf8');
    const mainLoginSrc = fs.readFileSync(path.join(frontendSrc, 'pages/MainLoginPage.jsx'), 'utf8');
    const publicPortalSrc = fs.readFileSync(path.join(frontendSrc, 'pages/PublicPortalPage.jsx'), 'utf8');
    const guidesPageSrc = fs.readFileSync(path.join(frontendSrc, 'pages/details/OperatingGuidesPage.jsx'), 'utf8');
    const drawerSrc = fs.readFileSync(path.join(frontendSrc, 'components/GuideAndVoiceDrawer.jsx'), 'utf8');
    const voiceAssistantSrc = fs.readFileSync(path.join(frontendSrc, 'components/ai_voice/HeyGbsVoiceAssistant.jsx'), 'utf8');

    expect(appSrc).toContain('path="/login"');
    expect(appSrc).toContain('MainLoginPage');
    expect(publicPortalSrc).toContain('to="/login"');
    expect(publicPortalSrc).toContain('RoleWalkthroughPlayer');
    expect(mainLoginSrc).toContain('/gbs-dev-portal');
    expect(mainLoginSrc).toContain('For authorised developers only');
    expect(mainLoginSrc).not.toContain('DEVELOPER');
    expect(guidesPageSrc).toContain('RoleWalkthroughPlayer');
    expect(guidesPageSrc).toContain('/guides/voice-assistant/ask');
    expect(drawerSrc).toContain('HeyGbsVoiceAssistant');
    expect(voiceAssistantSrc).toContain('RoleWalkthroughPlayer');

    // Direct browser open / refresh of /login returns 200 text/html
    const loginSpa = await request(srv.app).get('/login');
    expect(loginSpa.status).toBe(200);
    expect(loginSpa.headers['content-type']).toMatch(/text\/html/);
  });
});
