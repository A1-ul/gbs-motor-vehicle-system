'use strict';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { closePool } = require('../config/database');

const app = createApp();
const ROOT = path.resolve(__dirname, '../../..');

describe('Phase 41 (CP-041): GBS Developer Onboarding Control Center, Product Registry & Form Template Studio UI', () => {
  afterAll(async () => {
    await closePool();
  });

  test('1. HiddenDeveloperPortal mounts Onboarding Engine tab, Product Registry, Form Template Studio & back-navigated DeveloperOnboardingDetailPage', () => {
    const devPortal = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/HiddenDeveloperPortal.jsx'), 'utf8');
    const onbSection = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/developer/DeveloperOnboardingSection.jsx'), 'utf8');
    const onbDetail = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/details/DeveloperOnboardingDetailPage.jsx'), 'utf8');
    const appJsx = fs.readFileSync(path.join(ROOT, 'frontend/src/App.jsx'), 'utf8');

    expect(devPortal).toContain("id: 'onboarding'");
    expect(devPortal).toContain('DeveloperOnboardingSection');
    expect(devPortal).toContain('developer:onboarding-submitted');

    // DeveloperOnboardingSection includes all 3 workspaces + URL-backed filter state + preview + rollback
    expect(onbSection).toContain('/dev-control/onboarding/overview');
    expect(onbSection).toContain('/dev-control/onboarding/products');
    expect(onbSection).toContain('/dev-control/onboarding/templates');
    expect(onbSection).toContain('DynamicFormRenderer');
    expect(onbSection).toContain('/rollback');
    expect(onbSection).toContain('useListState');

    // DeveloperOnboardingDetailPage uses DetailPageLayout (universal top-left BackButton), signed docs, review, payment & provisioning
    expect(onbDetail).toContain('DetailPageLayout');
    expect(onbDetail).toContain('fallbackTo="/gbs-dev-portal?tab=onboarding"');
    expect(onbDetail).toContain('REQUEST_CORRECTIONS');
    expect(onbDetail).toContain('/payments/confirm');
    expect(onbDetail).toContain('/provision');
    expect(onbDetail).toContain('signed-url');

    // App.jsx protects /gbs-dev-portal/onboarding/:applicationId under ProtectedDeveloperRoute
    expect(appJsx).toContain('path="/gbs-dev-portal/onboarding/:applicationId"');
    expect(appJsx).toContain('DeveloperOnboardingDetailPage');
  });

  test('2. Compiled SPA serves 200 text/html for /gbs-dev-portal/onboarding/:id deep link', async () => {
    const res = await request(app).get('/gbs-dev-portal/onboarding/00000000-0000-0000-0000-000000000001');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/i);
    expect(res.text).toContain('root');
  });
});
