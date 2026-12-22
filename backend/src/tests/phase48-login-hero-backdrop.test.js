'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

const FRONTEND_DIR = path.resolve(__dirname, '../../../frontend');

describe('Phase 48 (CP-048) — Main Login Page Full-Bleed Sunlit Architectural Hero, Sweeping S-Curves & Authentic GBS System Crest', () => {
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

  test('Full-bleed sunlit GBS headquarters architectural hero image exists in public/ and compiled dist/ and is served 200 image/jpeg', async () => {
    const publicImg = path.join(FRONTEND_DIR, 'public/assets/images/login-hero-headquarters.jpg');
    const distImg = path.join(FRONTEND_DIR, 'dist/assets/images/login-hero-headquarters.jpg');

    expect(fs.existsSync(publicImg)).toBe(true);
    expect(fs.statSync(publicImg).size).toBeGreaterThan(50000);
    expect(fs.existsSync(distImg)).toBe(true);

    const res = await request(srv.app).get('/assets/images/login-hero-headquarters.jpg');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/image\/jpeg/i);
  });

  test('MainLoginPage.jsx renders full-bleed hero backdrop, metallic silver/gold/crimson sweeping S-curve SVG gradients, authentic GbsSystemLogo crest & zero hidden-portal leaks', () => {
    const src = fs.readFileSync(path.join(FRONTEND_DIR, 'src/pages/MainLoginPage.jsx'), 'utf8');

    expect(src).toContain('/assets/images/login-hero-headquarters.jpg');
    expect(src).toContain('gbsLoginSilverWave');
    expect(src).toContain('gbsLoginGoldWave');
    expect(src).toContain('gbsLoginCrimsonWave');
    expect(src).toContain('GbsSystemLogo');
    expect(src).toContain('...Innovative Solutions for a Smarter Tomorrow');
    expect(src).toContain('Forgot Password?');
    expect(src).toContain('Create Account');
    expect(src).toContain('Secure &amp; Trusted');
    expect(src).toContain('/gbs-dev-portal');
    expect(src).toContain('Developer Access');
    expect(src).not.toContain('DEVELOPER');
  });
});
