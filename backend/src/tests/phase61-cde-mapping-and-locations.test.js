'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { hashPassword } = require('../security/password.service');

describe('Phase 61 — CDE Phase 13: Central Tenant Location Registration & Interactive Mapping Console', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;
  const AUD_EMAIL = `map-auditor-${crypto.randomBytes(3).toString('hex')}@gbs.internal`;
  const AUD_PASS = 'MapAuditor#2026!Pass';

  let ownerToken;
  let auditorToken;
  let auditorId;
  let tenantAccra1Id;
  let tenantAccra2Id;
  let tenantKumasiId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const login = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(login.status).toBe(200);
    ownerToken = login.body.accessToken;

    const pwHash = await hashPassword(AUD_PASS);
    const audIns = await query(
      `INSERT INTO cde_developer_identities
        (email, full_name, role_code, password_hash, password_algo, mfa_enabled, account_status)
       VALUES ($1, 'Phase 61 Auditor', 'AUDITOR', $2, 'argon2id', FALSE, 'ACTIVE')
       RETURNING id`,
      [AUD_EMAIL, pwHash]
    );
    auditorId = audIns.rows[0].id;
    const audLogin = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: AUD_EMAIL, password: AUD_PASS });
    expect(audLogin.status).toBe(200);
    auditorToken = audLogin.body.accessToken;

    const t1 = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-motor-vehicle-system',
        organizationName: 'Osu Fleet Garage P61',
        organizationCategory: 'AUTOMOTIVE_WORKSHOP',
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        registeredAddress: 'Oxford Street, Osu, Accra',
        locationConsentMode: 'EXPLICIT_GPS',
        latitude: 5.556,
        longitude: -0.182,
        adminFullName: 'Kojo Mensah',
        adminEmail: `kojo.p61.${crypto.randomBytes(3).toString('hex')}@osu.gh`
      });
    expect(t1.status).toBe(201);
    tenantAccra1Id = t1.body.tenant.id;

    const t2 = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-hospital-system',
        organizationName: 'East Legon Clinic P61',
        organizationCategory: 'HOSPITAL',
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        registeredAddress: 'Boundary Road, East Legon',
        locationConsentMode: 'EXPLICIT_GPS',
        latitude: 5.635,
        longitude: -0.155,
        adminFullName: 'Dr. Ama Serwaa',
        adminEmail: `ama.p61.${crypto.randomBytes(3).toString('hex')}@legon.gh`
      });
    expect(t2.status).toBe(201);
    tenantAccra2Id = t2.body.tenant.id;

    const t3 = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-nsms',
        organizationName: 'Kumasi Manual Address School P61',
        organizationCategory: 'SCHOOL_SHS',
        country: 'Ghana',
        region: 'Ashanti',
        city: 'Kumasi',
        registeredAddress: 'Plot 7 Bantama High Street, Kumasi',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Akosua Frimpong',
        adminEmail: `akosua.p61.${crypto.randomBytes(3).toString('hex')}@kumasi.edu.gh`
      });
    expect(t3.status).toBe(201);
    tenantKumasiId = t3.body.tenant.id;
  });

  afterAll(async () => {
    const ids = [tenantAccra1Id, tenantAccra2Id, tenantKumasiId].filter(Boolean);
    if (ids.length > 0) {
      await query('DELETE FROM cde_tenant_location_history WHERE global_tenant_id = ANY($1::uuid[])', [ids]).catch(() => {});
      await query('DELETE FROM cde_tenant_registered_locations WHERE global_tenant_id = ANY($1::uuid[])', [ids]).catch(() => {});
      await query('DELETE FROM cde_global_tenants WHERE id = ANY($1::uuid[])', [ids]).catch(() => {});
    }
    if (auditorId) {
      await query('DELETE FROM cde_developer_identities WHERE id = $1', [auditorId]).catch(() => {});
    }
    await closePool();
  });

  test('Enforces backend-only map credentials, blocks covert worker tracking & IP-as-physical-address assumptions, and requires transparent consent', async () => {
    const prov = await request(app)
      .get('/api/v1/central-control/mapping/provider')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(prov.status).toBe(200);
    expect(prov.body.provider.credentialsKeptStrictlyOnBackend).toBe(true);
    expect(prov.body.provider.covertWorkerTrackingProhibited).toBe(true);
    expect(prov.body.provider.ipLocationTreatedAsPhysicalPremises).toBe(false);

    // Covert worker tracking MUST be rejected (400)
    const covert = await request(app)
      .put(`/api/v1/central-control/mapping/tenants/${tenantAccra1Id}/location`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        registeredAddress: 'Osu Garage',
        locationConsentMode: 'EXPLICIT_GPS',
        latitude: 5.556,
        longitude: -0.182,
        trackWorkers: true
      });
    expect(covert.status).toBe(400);
    expect(covert.body.error.code).toBe('COVERT_LOCATION_TRACKING_FORBIDDEN');

    // IP geolocation as physical premises MUST be rejected (400)
    const ipLoc = await request(app)
      .put(`/api/v1/central-control/mapping/tenants/${tenantAccra1Id}/location`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        registeredAddress: 'IP Approximate City',
        locationConsentMode: 'EXPLICIT_GPS',
        latitude: 5.556,
        longitude: -0.182,
        locationSource: 'IP_GEOLOCATION'
      });
    expect(ipLoc.status).toBe(400);
    expect(ipLoc.body.error.code).toBe('IP_LOCATION_NOT_PHYSICAL_ADDRESS');

    // Unacknowledged consent notice MUST be rejected (400)
    const noConsent = await request(app)
      .put(`/api/v1/central-control/mapping/tenants/${tenantAccra1Id}/location`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        registeredAddress: 'Osu Garage',
        locationConsentMode: 'MANUAL_ENTRY',
        consentNoticeAcknowledged: false
      });
    expect(noConsent.status).toBe(400);
    expect(noConsent.body.error.code).toBe('LOCATION_CONSENT_NOTICE_REQUIRED');
  });

  test('Registers explicit GPS & manual fallback locations across GBS products, clusters nearby tenants, verifies locations, tracks history & enforces role-scoped contact visibility', async () => {
    // Register & update Tenant 1 (Accra) + Verify
    const reg1 = await request(app)
      .put(`/api/v1/central-control/mapping/tenants/${tenantAccra1Id}/location`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        registeredAddress: 'No. 42 Oxford Street, Osu, Accra',
        locationConsentMode: 'EXPLICIT_GPS',
        latitude: 5.5561,
        longitude: -0.1822,
        consentNoticeAcknowledged: true,
        changeReason: 'Verified premises survey update'
      });
    expect(reg1.status).toBe(200);
    expect(reg1.body.navigation.googleMapsDirectionsUrl).toContain('5.5561,-0.1822');

    const ver1 = await request(app)
      .post(`/api/v1/central-control/mapping/tenants/${tenantAccra1Id}/verify`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ verificationStatus: 'VERIFIED', verificationNote: 'Confirmed on premises registry' });
    expect(ver1.status).toBe(200);
    expect(ver1.body.location.verification_status).toBe('VERIFIED');

    // Register Manual-Entry Tenant 3 (Kumasi — no GPS coordinates)
    const reg3 = await request(app)
      .put(`/api/v1/central-control/mapping/tenants/${tenantKumasiId}/location`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        country: 'Ghana',
        region: 'Ashanti',
        city: 'Kumasi',
        registeredAddress: 'Plot 7 Bantama High Street, Kumasi',
        locationConsentMode: 'MANUAL_ENTRY',
        consentNoticeAcknowledged: true
      });
    expect(reg3.status).toBe(200);
    expect(reg3.body.location.location_consent_mode).toBe('MANUAL_ENTRY');

    // Spatial clustering groups the two Greater Accra tenants across both GBS products
    const mapRes = await request(app)
      .get('/api/v1/central-control/mapping/tenants?country=Ghana&region=Greater%20Accra&clusterGridDeg=0.5')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(mapRes.status).toBe(200);
    expect(mapRes.body.total).toBeGreaterThanOrEqual(2);
    const accraCluster = mapRes.body.clusters.find((c) => c.tenantCount >= 2);
    expect(accraCluster).toBeTruthy();
    expect(accraCluster.systemsRepresented).toEqual(expect.arrayContaining(['gbs-motor-vehicle-system', 'gbs-hospital-system']));
    expect(mapRes.body.tenants[0].contactDetails.adminEmail).toBeTruthy();

    // Read-only AUDITOR role sees map pins but contact details are restricted
    const audMap = await request(app)
      .get('/api/v1/central-control/mapping/tenants?country=Ghana&region=Greater%20Accra')
      .set('Authorization', `Bearer ${auditorToken}`);
    expect(audMap.status).toBe(200);
    expect(audMap.body.tenants[0].contactDetails.restricted).toBe(true);
    expect(audMap.body.tenants[0].contactDetails.adminEmail).toBeUndefined();

    // Detail endpoint includes complete authorized location update history
    const detail = await request(app)
      .get(`/api/v1/central-control/mapping/tenants/${tenantAccra1Id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(detail.status).toBe(200);
    expect(detail.body.tenantLocation.verificationStatus).toBe('VERIFIED');
    expect(detail.body.history.length).toBeGreaterThanOrEqual(1);
  });
});
