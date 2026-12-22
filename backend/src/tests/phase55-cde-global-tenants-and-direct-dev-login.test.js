'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { config } = require('../config/env');

describe('Phase 55 (CP-055) — CDE Phase 7 (Global Tenant Registry & Cross-Product Onboarding Gateway) + Direct Developer Gmail & Password Access (No 6-Digit TOTP)', () => {
  let srv;
  let ownerToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('Direct Developer Gmail + Password login grants immediate access WITHOUT 6-digit TOTP MFA on both /dev-control and /central-control & UI removes TOTP box', async () => {
    const devEmail = config.developer.email;
    const devPassword = config.developer.initialPassword;

    // 1. Direct login on /api/v1/dev-control/auth/login with ONLY email + password (no totpCode)
    const devRes = await request(srv.app)
      .post('/api/v1/dev-control/auth/login')
      .send({ email: devEmail, password: devPassword });
    expect(devRes.status).toBe(200);
    expect(devRes.body.accessToken).toBeTruthy();

    // 2. Direct login on /api/v1/central-control/identity/login with ONLY email + password (no totpCode)
    const cdeRes = await request(srv.app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: devEmail, password: devPassword });
    expect(cdeRes.status).toBe(200);
    expect(cdeRes.body.accessToken).toBeTruthy();
    expect(cdeRes.body.mfaMethod).toBe('EMAIL_PASSWORD_DIRECT');
    ownerToken = cdeRes.body.accessToken;

    // 3. Wrong password still strictly rejected (401)
    const badRes = await request(srv.app)
      .post('/api/v1/dev-control/auth/login')
      .send({ email: devEmail, password: 'WrongPassword!999' });
    expect(badRes.status).toBe(401);

    // 4. HiddenDeveloperPortal.jsx no longer shows a 6-Digit TOTP MFA input
    const portalSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../frontend/src/pages/HiddenDeveloperPortal.jsx'),
      'utf8'
    );
    expect(portalSrc).not.toContain('6-Digit TOTP MFA');
    expect(portalSrc).toContain('Direct Developer Gmail');
  });

  test('CDE Phase 7: Cross-Product Global Tenant Onboarding Gateway enforces explicit location consent/manual fallback, blocks unapproved access, supports review -> approve -> activate & issues signed local continuity entitlements', async () => {
    // 1. Explicit GPS mode without coordinates rejected (400)
    const badGps = await request(srv.app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-hospital-system',
        organizationName: 'Korle Bu Metro Clinic',
        locationConsentMode: 'EXPLICIT_GPS',
        adminFullName: 'Dr. Mensah',
        adminEmail: 'mensah@clinic.gh'
      });
    expect(badGps.status).toBe(400);
    expect(badGps.body.error.code).toBe('GPS_COORDINATES_REQUIRED');

    // 2. Manual address fallback succeeds cleanly -> enters PENDING_APPROVAL (zero unapproved access)
    const applyRes = await request(srv.app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-nsms',
        organizationName: `Accra Royal Academy ${Date.now().toString().slice(-4)}`,
        organizationCategory: 'SCHOOL_SHS',
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        registeredAddress: '14 Independence Ave, Accra',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Kwame Boateng',
        adminEmail: `headmaster-${Date.now()}@royalacademy.edu.gh`,
        adminPhone: '+233240001122',
        documents: [{ docType: 'GES_ACCREDITATION', fileName: 'ges-cert.pdf' }]
      });
    expect(applyRes.status).toBe(201);
    expect(applyRes.body.operationalAccessGranted).toBe(false);
    expect(applyRes.body.tenant.onboarding_status).toBe('PENDING_APPROVAL');
    const tenantId = applyRes.body.tenant.id;
    const tenantCode = applyRes.body.tenant.tenant_code;

    // 3. Unapproved tenant is STRICTLY BLOCKED from operational access (403) & cannot activate early (409)
    const blockedEnt = await request(srv.app)
      .post('/api/v1/central-control/tenants/gateway/entitlement-check')
      .send({ systemId: 'gbs-nsms', tenantCode });
    expect(blockedEnt.status).toBe(403);
    expect(blockedEnt.body.allowed).toBe(false);

    const earlyAct = await request(srv.app)
      .post(`/api/v1/central-control/tenants/${tenantId}/activate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ validDays: 90 });
    expect(earlyAct.status).toBe(409);
    expect(earlyAct.body.error.code).toBe('UNAPPROVED_TENANT_CANNOT_ACTIVATE');

    // 4. Developer requests corrections -> then approves -> then activates with signed local entitlement
    const corrRes = await request(srv.app)
      .post(`/api/v1/central-control/tenants/${tenantId}/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ action: 'REQUEST_CORRECTIONS', note: 'Attach updated GES renewal page' });
    expect(corrRes.status).toBe(200);
    expect(corrRes.body.tenant.onboarding_status).toBe('CORRECTIONS_REQUESTED');

    const appRes = await request(srv.app)
      .post(`/api/v1/central-control/tenants/${tenantId}/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ action: 'APPROVE', note: 'Verified school registration documents' });
    expect(appRes.status).toBe(200);
    expect(appRes.body.tenant.onboarding_status).toBe('APPROVED_AWAITING_PAYMENT');

    const actRes = await request(srv.app)
      .post(`/api/v1/central-control/tenants/${tenantId}/activate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ validDays: 90, paymentVerificationRef: 'PAY-VERIFIED-2026-001' });
    expect(actRes.status).toBe(200);
    expect(actRes.body.tenant.onboarding_status).toBe('ACTIVE');
    expect(actRes.body.localEntitlement.signature).toBeTruthy();

    // 5. Entitlement check now returns 200 ENTITLED_ACTIVE with signed offline-continuity entitlement!
    const okEnt = await request(srv.app)
      .post('/api/v1/central-control/tenants/gateway/entitlement-check')
      .send({ systemId: 'gbs-nsms', tenantCode });
    expect(okEnt.status).toBe(200);
    expect(okEnt.body.allowed).toBe(true);
    expect(okEnt.body.localEntitlement.signature).toBeTruthy();

    // 6. Public status tracker & Developer Global Tenant Directory filter by systemId work cleanly
    const trackRes = await request(srv.app).get(`/api/v1/central-control/tenants/gateway/status/${tenantCode}`);
    expect(trackRes.status).toBe(200);
    expect(trackRes.body.application.onboarding_status).toBe('ACTIVE');

    const dirRes = await request(srv.app)
      .get('/api/v1/central-control/tenants?systemId=gbs-nsms&status=ACTIVE')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(dirRes.status).toBe(200);
    expect(dirRes.body.tenants.some((t) => t.id === tenantId)).toBe(true);
  });
});
