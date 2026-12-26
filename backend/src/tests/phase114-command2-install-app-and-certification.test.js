'use strict';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { closePool } = require('../config/database');

const ROOT = path.resolve(__dirname, '..', '..', '..');

describe('Phase 114 — Command 2 Final Certification (Main Login Universal Install App & Auto-Upgrade PWA Engine)', () => {
  let app;

  beforeAll(() => {
    app = createApp();
  });

  afterAll(async () => {
    await closePool();
  });

  test('1. MainLoginPage.jsx exposes Install App button, cross-device install modal, live auto-upgrade trigger & zero native HTML tooltips', () => {
    const loginSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/MainLoginPage.jsx'), 'utf8');
    expect(loginSrc).toContain('main-login-install-app-btn');
    expect(loginSrc).toContain('Install App');
    expect(loginSrc).toContain('triggerPwaInstall');
    expect(loginSrc).toContain('applyPwaLiveUpgrade');
    expect(loginSrc).toContain('iPhone / iPad (Safari)');
    expect(loginSrc).toContain('Android Phone / Workshop Tablet');
    expect(loginSrc).not.toMatch(/<[a-z][^>]*\stitle=/);
  });

  test('2. Universal pwaInstall.js, main.jsx, OfflineSyncBar.jsx, index.html, sw.js & manifest.webmanifest are fully wired for any-device install + auto-upgrade', () => {
    const pwaSvc = fs.readFileSync(path.join(ROOT, 'frontend/src/services/pwaInstall.js'), 'utf8');
    expect(pwaSvc).toContain('beforeinstallprompt');
    expect(pwaSvc).toContain('appinstalled');
    expect(pwaSvc).toContain('controllerchange');
    expect(pwaSvc).toContain('SKIP_WAITING');

    const mainSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/main.jsx'), 'utf8');
    expect(mainSrc).toContain('initPwaInstallAndAutoUpgrade()');

    const barSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/components/OfflineSyncBar.jsx'), 'utf8');
    expect(barSrc).toContain('subscribePwaInstallState');
    expect(barSrc).not.toMatch(/<[a-z][^>]*\stitle=/);

    const html = fs.readFileSync(path.join(ROOT, 'frontend/index.html'), 'utf8');
    expect(html).toContain('manifest.webmanifest');
    expect(html).toContain('apple-touch-icon');
    expect(html).toContain('apple-mobile-web-app-capable');

    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend/public/manifest.webmanifest'), 'utf8'));
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/login');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
  });

  test('3. Express production server serves /manifest.webmanifest, /sw.js and /login cleanly with HTTP 200', async () => {
    const [mRes, swRes, loginRes] = await Promise.all([
      request(app).get('/manifest.webmanifest'),
      request(app).get('/sw.js'),
      request(app).get('/login')
    ]);
    expect(mRes.status).toBe(200);
    expect(swRes.status).toBe(200);
    expect(swRes.text).toContain('SKIP_WAITING');
    expect(loginRes.status).toBe(200);
  });
});
