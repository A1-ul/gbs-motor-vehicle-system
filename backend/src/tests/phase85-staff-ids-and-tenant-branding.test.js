'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 85 — Staff Digital ID Cards & Custom Tenant Branding Across Dashboards & Official PDFs', () => {
  let app;
  let demoTenantId;
  let adminToken;
  let adminUserId;
  let mechanicToken;
  let mechanicUserId;
  let engineerToken;
  let demoMachineId;

  // Valid 1x1 PNG data URL
  const SAMPLE_PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    const adm = demoRes.body.roleAccounts.find((r) => r.roleCode === 'TENANT_ADMIN');
    const mech = demoRes.body.roleAccounts.find((r) => r.roleCode === 'MECHANIC');
    const eng = demoRes.body.roleAccounts.find((r) => r.roleCode === 'ENGINEER');
    adminToken = adm.accessToken;
    adminUserId = adm.userId;
    mechanicToken = mech.accessToken;
    mechanicUserId = mech.userId;
    engineerToken = eng.accessToken;
    demoMachineId = demoRes.body.demoMachines[0].id;
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Tenant Admin customizes organization name & logo; reflects in /auth/me dashboards and official engineering PDFs', async () => {
    const blockedRes = await request(app)
      .put('/api/v1/tenants/me/branding')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .send({ organizationName: 'Unauthorized Workshop' });
    expect(blockedRes.status).toBe(403);

    const updRes = await request(app)
      .put('/api/v1/tenants/me/branding')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        organizationName: 'Apex Heavy Fleet & Diagnostics Ltd',
        logoUrl: SAMPLE_PNG_DATA_URL
      });
    expect(updRes.status).toBe(200);
    expect(updRes.body.branding.organizationName).toBe('Apex Heavy Fleet & Diagnostics Ltd');
    expect(updRes.body.branding.logoUrl).toBe(SAMPLE_PNG_DATA_URL);

    // Every staff dashboard role (/auth/me) immediately sees updated organization name & custom logo
    const meMech = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${mechanicToken}`);
    expect(meMech.status).toBe(200);
    expect(meMech.body.user.tenantName).toBe('Apex Heavy Fleet & Diagnostics Ltd');
    expect(meMech.body.user.tenantLogoUrl).toBe(SAMPLE_PNG_DATA_URL);

    // Generated Official Engineering PDF Report includes custom organization name & logo
    const rptRes = await request(app)
      .post('/api/v1/reports/generate')
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({
        machineId: demoMachineId,
        reportType: 'DIAGNOSTIC_REPORT',
        notes: 'Phase 85 branding verification report'
      });
    expect(rptRes.status).toBe(201);
    const reportId = rptRes.body.report.id;
    const payload = typeof rptRes.body.report.payload === 'string'
      ? JSON.parse(rptRes.body.report.payload)
      : rptRes.body.report.payload;
    expect(payload.organization.organizationName).toBe('Apex Heavy Fleet & Diagnostics Ltd');
    expect(payload.organization.logoUrl).toBe(SAMPLE_PNG_DATA_URL);

    const pdfDownload = await request(app)
      .get(`/api/v1/reports/${reportId}/download`)
      .set('Authorization', `Bearer ${engineerToken}`);
    expect(pdfDownload.status).toBe(200);
    expect(pdfDownload.headers['content-type']).toContain('application/pdf');
    expect(pdfDownload.body.slice(0, 5).toString('utf8')).toBe('%PDF-');
  });

  test('2. Staff Digital ID Card issuance, cross-user privacy isolation, and printable PDF credential download', async () => {
    const issueRes = await request(app)
      .post(`/api/v1/users/staff-ids/${mechanicUserId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cardTitle: 'SENIOR DIAGNOSTIC MECHANIC',
        departmentLabel: 'Heavy Powertrain Bay',
        photoDataUrl: SAMPLE_PNG_DATA_URL
      });
    expect(issueRes.status).toBe(201);
    expect(issueRes.body.card.staff_id_number).toMatch(/^GBS-/);
    expect(issueRes.body.branding.organizationName).toBe('Apex Heavy Fleet & Diagnostics Ltd');

    const listRes = await request(app)
      .get('/api/v1/users/staff-ids')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.cards.some((c) => c.user_id === mechanicUserId)).toBe(true);

    // Mechanic inspects own Staff ID card & downloads printable PDF
    const myCardRes = await request(app)
      .get('/api/v1/users/staff-ids/me')
      .set('Authorization', `Bearer ${mechanicToken}`);
    expect(myCardRes.status).toBe(200);
    expect(myCardRes.body.card.card_title).toBe('SENIOR DIAGNOSTIC MECHANIC');
    expect(myCardRes.body.branding.organizationName).toBe('Apex Heavy Fleet & Diagnostics Ltd');

    const myPdfRes = await request(app)
      .get('/api/v1/users/staff-ids/me/pdf')
      .set('Authorization', `Bearer ${mechanicToken}`);
    expect(myPdfRes.status).toBe(200);
    expect(myPdfRes.headers['content-type']).toContain('application/pdf');
    expect(myPdfRes.body.slice(0, 5).toString('utf8')).toBe('%PDF-');

    // Mechanic cannot inspect Admin's ID card
    const forbiddenCard = await request(app)
      .get(`/api/v1/users/staff-ids/${adminUserId}`)
      .set('Authorization', `Bearer ${mechanicToken}`);
    expect(forbiddenCard.status).toBe(403);

    // UI verification: zero title= tooltips in StaffIdAndBrandingPanel & dynamic logo/name in AppShell
    const panelSrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/components/StaffIdAndBrandingPanel.jsx'),
      'utf8'
    );
    expect(panelSrc).not.toMatch(/\btitle\s*=/);

    const shellSrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/components/AppShell.jsx'),
      'utf8'
    );
    expect(shellSrc).toContain('user?.tenantLogoUrl');
    expect(shellSrc).toContain('user?.tenantName');
  });
});
