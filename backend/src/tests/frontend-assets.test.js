'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');

const REQUIRED_PHOTO_ASSETS = [
  'login-admin.png',
  'login-engineer.png',
  'login-mechanic.png',
  'login-manufacturer-tech.png',
  'login-operator.png',
  'login-vehicle-owner.png',
  'login-developer-vault.png',
  'dashboard-automotive.png',
  'dashboard-heavy-excavator.png',
  'dashboard-motherboard-ecu.png',
  'dashboard-industrial-motor.png',
  'cable-obd2-connector.png',
  'cable-j1939-heavy.png',
  'consultation-live-mesh.png'
];

describe('Phase 10 — Real-Life Photographic Assets & Production Frontend Bundle Serving', () => {
  let srv;

  beforeAll(async () => {
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
  });

  afterAll(async () => {
    if (srv) await srv.shutdown();
  });

  test('REQ-036: All 14 real photographic PNG assets exist cleanly inside compiled frontend/dist/assets/images', () => {
    const distImgDir = path.resolve(__dirname, '../../../frontend/dist/assets/images');
    expect(fs.existsSync(distImgDir)).toBe(true);

    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const filename of REQUIRED_PHOTO_ASSETS) {
      const fullPath = path.join(distImgDir, filename);
      expect(fs.existsSync(fullPath)).toBe(true);
      const stat = fs.statSync(fullPath);
      expect(stat.size).toBeGreaterThan(100 * 1024); // High-resolution real-life photographs
      const header = Buffer.alloc(8);
      const fd = fs.openSync(fullPath, 'r');
      fs.readSync(fd, header, 0, 8, 0);
      fs.closeSync(fd);
      expect(header.equals(pngSignature)).toBe(true);
    }
  });

  test('REQ-037, REQ-039..045: Single Render Web Service serves compiled React SPA + all 14 images + startup COMPILED_READY', async () => {
    const startupRes = await request(srv.app).get('/api/v1/health/startup');
    expect(startupRes.statusCode).toBe(200);
    const frontendCheck = startupRes.body.startupVerification.items.find((i) => i.item.includes('10. Frontend'));
    expect(frontendCheck.status).toBe('OK');
    expect(frontendCheck.details).toBe('COMPILED_READY');

    // Public SPA root & deep client routes
    for (const route of ['/', '/login/ENGINEER', '/register-institution', '/dashboard/admin', '/gbs-dev-portal']) {
      const htmlRes = await request(srv.app).get(route);
      expect(htmlRes.statusCode).toBe(200);
      expect(htmlRes.headers['content-type']).toMatch(/text\/html/);
      expect(htmlRes.text).toMatch(/GBS UIMDES/);
    }

    // All 14 photographic images served cleanly via Express static bundle
    for (const filename of REQUIRED_PHOTO_ASSETS) {
      const imgRes = await request(srv.app).get(`/assets/images/${filename}`);
      expect(imgRes.statusCode).toBe(200);
      expect(imgRes.headers['content-type']).toMatch(/image\/png/);
    }

    // Verify Vite crossorigin same-origin requests succeed on arbitrary Host (e.g. 127.0.0.1:5055 / *.onrender.com),
    // while untrusted third-party cross-origins are still blocked with 403!
    const htmlBody = (await request(srv.app).get('/')).text;
    const assetMatch = htmlBody.match(/src="(\/assets\/[^"]+\.js)"/);
    expect(assetMatch).toBeTruthy();
    const jsPath = assetMatch[1];

    const sameOriginLocal = await request(srv.app)
      .get(jsPath)
      .set('Host', '127.0.0.1:5055')
      .set('Origin', 'http://127.0.0.1:5055');
    expect(sameOriginLocal.statusCode).toBe(200);

    const sameOriginRender = await request(srv.app)
      .get(jsPath)
      .set('Host', 'gbs-motor-vehicle-system.onrender.com')
      .set('Origin', 'https://gbs-motor-vehicle-system.onrender.com');
    expect(sameOriginRender.statusCode).toBe(200);

    const blockedThirdParty = await request(srv.app)
      .get('/api/v1/health')
      .set('Host', 'gbs-motor-vehicle-system.onrender.com')
      .set('Origin', 'https://evil-unauthorized-site.example');
    expect(blockedThirdParty.statusCode).toBe(403);
  });
});
