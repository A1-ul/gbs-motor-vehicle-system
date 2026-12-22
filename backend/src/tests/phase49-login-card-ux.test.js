'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

const FRONTEND_SRC = path.resolve(__dirname, '../../../frontend/src');

describe('Phase 49 (CP-049) — Main Login Blueprint Phase 2: Interactive Card UX, Guided Recovery Modal, Plain-English Errors & Auth Verification', () => {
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

  test('MainLoginPage.jsx includes plain-English formatLoginError guidance, per-role scope hints, accessible Forgot Password recovery modal & diagonal gold footer with zero hidden-portal leaks', () => {
    const src = fs.readFileSync(path.join(FRONTEND_SRC, 'pages/MainLoginPage.jsx'), 'utf8');

    expect(src).toContain('function formatLoginError');
    expect(src).toContain('ROLE_GUIDANCE');
    expect(src).toContain('Account &amp; Password Recovery Guide');
    expect(src).toContain('role="dialog"');
    expect(src).toContain('aria-modal="true"');
    expect(src).toContain("ev.key === 'Escape'");
    expect(src).toContain('clipPath');
    expect(src).toContain('Build a Smarter Future Together');
    expect(src).toContain('GbsSystemLogo');
    expect(src).toContain('/gbs-dev-portal');
    expect(src).toContain('Developer Access');
    expect(src).not.toContain('DEVELOPER');
  });

  test('Live auth login endpoint rejects invalid tenant/credentials cleanly with structured error payload and zero secret leakage', async () => {
    const res = await request(srv.app)
      .post('/api/v1/auth/login')
      .send({
        tenantCode: 'GBS-UNKNOWN-9999',
        roleCode: 'ENGINEER',
        email: 'nonexistent@example.com',
        password: 'InvalidPassword!123'
      });

    expect([400, 401, 403, 404]).toContain(res.status);
    const bodyText = JSON.stringify(res.body);
    expect(bodyText).not.toMatch(/JWT_ACCESS_SECRET|DATABASE_URL|stack/i);
  });
});
