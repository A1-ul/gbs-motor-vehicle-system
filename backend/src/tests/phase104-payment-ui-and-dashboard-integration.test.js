'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(30000);

describe('Phase 104 (Payment Command Engine Phase 4) — Payment Command Frontend UI, Zero-PIN Safety, No-Tooltip Compliance & Production Bundle', () => {
  const rootDir = path.resolve(__dirname, '../../..');
  const readRel = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

  afterAll(async () => {
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. PaymentCommandHubPanel & DeveloperPaymentsConsoleSection enforce zero-PIN/CVV UI, zero native title= tooltips, zero XSS sinks & wire into all target portals', () => {
    const hubSrc = readRel('frontend/src/components/PaymentCommandHubPanel.jsx');
    const devSrc = readRel('frontend/src/pages/developer/DeveloperPaymentsConsoleSection.jsx');
    const adminSrc = readRel('frontend/src/pages/dashboards/AdminDashboard.jsx');
    const ownerSrc = readRel('frontend/src/pages/dashboards/VehicleOwnerDashboard.jsx');
    const subSrc = readRel('frontend/src/pages/details/SubscriptionDetailPage.jsx');
    const devPortalSrc = readRel('frontend/src/pages/HiddenDeveloperPortal.jsx');

    // Official Agent MoMo & live API wiring
    expect(hubSrc).toContain('0554594193');
    expect(hubSrc).toContain('Gabriel Kubi Osei-Appiah');
    expect(hubSrc).toContain('/payments/channels');
    expect(hubSrc).toContain('/payments/initiate');
    expect(hubSrc).toContain('/payments/bank-submissions');
    expect(hubSrc).toContain('/receipt.pdf');
    expect(hubSrc).toContain('/payments/reports/export');

    expect(devSrc).toContain('0554594193');
    expect(devSrc).toContain('/payments/developer/overview');
    expect(devSrc).toContain('/payments/developer/gateways/');
    expect(devSrc).toContain('/payments/developer/bank-submissions/');
    expect(devSrc).toContain('/payments/developer/transactions/');
    expect(devSrc).toContain('/payments/developer/reports/export');

    // Mounted across Admin, Vehicle Owner, Subscription Detail & Hidden Developer Portal
    expect(adminSrc).toContain('PaymentCommandHubPanel');
    expect(ownerSrc).toContain('PaymentCommandHubPanel');
    expect(subSrc).toContain('PaymentCommandHubPanel');
    expect(devPortalSrc).toContain('DeveloperPaymentsConsoleSection');

    // Strict No-Tooltip (zero native HTML title=), Zero XSS sink & Zero PIN/CVV/Card-Number input enforcement
    const nativeHtmlTitlePattern = /<(div|span|button|a|input|select|textarea|img|svg|section|header|footer|p|h[1-6]|li|td|th|label|form)\b[^>]*\btitle\s*=/i;
    for (const src of [hubSrc, devSrc]) {
      expect(src).not.toMatch(nativeHtmlTitlePattern);
      expect(src).not.toContain('dangerouslySetInnerHTML');
      expect(src).not.toMatch(/\beval\s*\(/);
      expect(src).not.toMatch(/name=["'](momoPin|cardNumber|cvv|cvc|otp)["']/i);
    }
  });

  test('2. Compiled Vite production bundle serves cleanly on payment & developer portal deep links', async () => {
    const distHtml = path.join(rootDir, 'frontend/dist/index.html');
    expect(fs.existsSync(distHtml)).toBe(true);

    const app = createApp();
    for (const route of ['/dashboard/subscription', '/dashboard/admin/billing', '/dashboard/owner/reports', '/gbs-dev-portal']) {
      const res = await request(app).get(route);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
    }
  });
});
