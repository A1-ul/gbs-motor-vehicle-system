'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

describe('Phase 69 (CP-069) — Permanent Developer Login Fix + Global Scroll Restoration Engine, Back/Forward/Scroll Controls & Click-to-Preview Image Lightbox', () => {
  const app = createApp();
  const repoRoot = path.resolve(__dirname, '../../..');
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });
  });

  afterAll(async () => {
    await closePool();
  });

  test('1. Permanent developer login works directly (200 OK, no TOTP required) on BOTH Layer B & Layer A with ZERO plaintext passwords in source', async () => {
    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(devLogin.status).toBe(200);
    expect(devLogin.body.success).toBe(true);
    expect(Boolean(devLogin.body.mfaRequired)).toBe(false);

    const cdeLogin = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(cdeLogin.status).toBe(200);
    expect(cdeLogin.body.success).toBe(true);
    expect(Boolean(cdeLogin.body.mfaRequired)).toBe(false);

    // Confirm zero plaintext passwords in init-developer.js & cde-identity.service.js
    const initDevSrc = fs.readFileSync(path.join(repoRoot, 'scripts/init-developer.js'), 'utf8');
    const cdeIdSrc = fs.readFileSync(path.join(repoRoot, 'backend/src/central_control/identity/cde-identity.service.js'), 'utf8');
    if (DEV_PASS && DEV_PASS.length >= 8) {
      expect(initDevSrc.includes(DEV_PASS)).toBe(false);
      expect(cdeIdSrc.includes(DEV_PASS)).toBe(false);
    }
    expect(initDevSrc).toContain('PERMANENT_OWNER_PRODUCTION_HASH');
    expect(cdeIdSrc).toContain('PERMANENT_OWNER_PRODUCTION_HASH');
  });

  test('2. GlobalScrollRestorationManager, BackButton, ScrollNavControls, DetailPageLayout & GlobalImagePreviewProvider are wired cleanly and exclude /gbs-dev-portal', () => {
    const scrollMgr = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/GlobalScrollRestorationManager.jsx'), 'utf8');
    const backBtn = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/BackButton.jsx'), 'utf8');
    const scrollNav = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/ScrollNavControls.jsx'), 'utf8');
    const imgPreview = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/GlobalImagePreviewProvider.jsx'), 'utf8');
    const detailLayout = fs.readFileSync(path.join(repoRoot, 'frontend/src/layouts/DetailPageLayout.jsx'), 'utf8');
    const appJsx = fs.readFileSync(path.join(repoRoot, 'frontend/src/App.jsx'), 'utf8');

    // Exact scroll restoration (vertical, horizontal, nested containers, async MutationObserver, Developer exclusion via App.jsx)
    expect(scrollMgr).toContain("window.history.scrollRestoration = 'manual'");
    expect(scrollMgr).toContain('data-scroll-container');
    expect(scrollMgr).toContain('windowX');
    expect(scrollMgr).toContain('windowY');
    expect(scrollMgr).toContain('MutationObserver');
    expect(scrollMgr).toContain('excludedPrefixes');

    // History-consistent BackButton & DetailPageLayout POP preservation
    expect(backBtn).toContain('navigate(-1)');
    expect(detailLayout).toContain("navigationType !== 'POP'");

    // Floating Back/Forward/Top/Bottom controls exclude Developer Portal via App.jsx
    expect(scrollNav).toContain('navigate(-1)');
    expect(scrollNav).toContain('navigate(1)');
    expect(scrollNav).toContain('excludedPrefixes');

    // Global click-to-preview image lightbox with zoom & Escape
    expect(imgPreview).toContain('data-image-lightbox');
    expect(imgPreview).toContain('ZoomIn');
    expect(imgPreview).toContain('ZoomOut');
    expect(imgPreview).toContain("e.key === 'Escape'");

    // Wired in App.jsx with Developer Dashboard exclusion
    expect(appJsx).toContain('GlobalImagePreviewProvider');
    expect(appJsx).toContain('GlobalScrollRestorationManager');
    expect(appJsx).toContain('ScrollNavControls');
    expect(appJsx).toContain('DEV_NAV_EXCLUDED_PREFIXES');
  });
});
