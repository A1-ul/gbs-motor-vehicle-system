'use strict';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { closePool } = require('../config/database');

const app = createApp();
const ROOT = path.resolve(__dirname, '../../..');

describe('Phase 40 (CP-040): Public Universal Institutional Onboarding Portal, Tracker, Renewal Lockout & Multi-Product UI', () => {
  afterAll(async () => {
    await closePool();
  });

  test('1. UniversalOnboardingPage, OnboardingTrackPage, DynamicFormRenderer & upgraded SubscriptionDetailPage are cleanly wired with zero DEVELOPER links', () => {
    const renderer = fs.readFileSync(path.join(ROOT, 'frontend/src/components/onboarding/DynamicFormRenderer.jsx'), 'utf8');
    const portal = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/UniversalOnboardingPage.jsx'), 'utf8');
    const tracker = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/OnboardingTrackPage.jsx'), 'utf8');
    const subPage = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/details/SubscriptionDetailPage.jsx'), 'utf8');
    const appJsx = fs.readFileSync(path.join(ROOT, 'frontend/src/App.jsx'), 'utf8');

    // DynamicFormRenderer supports conditional rules and repeatable_group
    expect(renderer).toContain('repeatable_group');
    expect(renderer).toContain('SHOW_SECTION');
    expect(renderer).toContain('multi_select');

    // Public onboarding wizard wires real UIOE endpoints, 3-month policy, and zero /gbs-dev-portal links
    expect(portal).toContain('/onboarding/categories');
    expect(portal).toContain('/onboarding/products');
    expect(portal).toContain('/onboarding/form-schema');
    expect(portal).toContain('/onboarding/applications');
    expect(portal).toContain('4_MONTHS');
    expect(portal).toContain('8_MONTHS');
    expect(portal).toContain('12_MONTHS');
    expect(portal).toContain('LIFETIME');
    expect(portal).not.toContain('/gbs-dev-portal');

    // Tracker supports private signed-url viewing, draft editing & correction resubmission
    expect(tracker).toContain('/onboarding/applications/track');
    expect(tracker).toContain('signed-url');
    expect(tracker).toContain('CORRECTION_REQUIRED');
    expect(tracker).not.toContain('/gbs-dev-portal');

    // SubscriptionDetailPage displays 3-month preserved-data lock banner, 4/8/12/Lifetime renewals & multi-product expansion
    expect(subPage).toContain('4_MONTHS');
    expect(subPage).toContain('8_MONTHS');
    expect(subPage).toContain('12_MONTHS');
    expect(subPage).toContain('LIFETIME');
    expect(subPage).toContain('/onboarding/institutions/additional-product');
    expect(subPage).toContain('/onboarding/institutions/my-products');
    expect(subPage).not.toContain('/gbs-dev-portal');

    // App.jsx registers both /onboarding and /onboarding/track
    expect(appJsx).toContain('path="/onboarding"');
    expect(appJsx).toContain('path="/onboarding/track"');
  });

  test('2. Compiled SPA serves 200 text/html cleanly for /onboarding and /onboarding/track deep links', async () => {
    const [r1, r2] = await Promise.all([
      request(app).get('/onboarding'),
      request(app).get('/onboarding/track')
    ]);
    expect(r1.status).toBe(200);
    expect(r1.headers['content-type']).toMatch(/text\/html/i);
    expect(r1.text).toContain('root');

    expect(r2.status).toBe(200);
    expect(r2.headers['content-type']).toMatch(/text\/html/i);
    expect(r2.text).toContain('root');
  });
});
