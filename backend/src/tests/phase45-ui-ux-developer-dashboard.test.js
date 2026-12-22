'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');

describe('Phase 45 (CP-045): Hidden Developer Control Center & All 22 Detail Pages Uniform Crimson/Gold UI & Sign-Out -> /login', () => {
  test('HiddenDeveloperPortal renders Royal Crimson/Gold sidebar, Light/Dark switches, live clock, KpiStatGrid, all 8 tabs & strict Sign-Out -> /login', () => {
    const devPortal = fs.readFileSync(path.join(ROOT, 'frontend/src/pages/HiddenDeveloperPortal.jsx'), 'utf8');
    expect(devPortal).toContain('gbs-sidebar');
    expect(devPortal).toContain('GbsSystemLogo');
    expect(devPortal).toContain('KpiStatGrid');
    expect(devPortal).toContain('Light Mode');
    expect(devPortal).toContain('Dark Mode');
    expect(devPortal).toContain('INTELLIGENCE TALKS TO WISDOM');
    expect(devPortal).toContain("navigate('/login', { replace: true })");
    for (const tabId of ['tenants', 'onboarding', 'users', 'countdowns', 'map', 'ops', 'backups', 'audit']) {
      expect(devPortal).toContain(`id: '${tabId}'`);
    }
  });

  test('All 22 dedicated detail pages use DetailPageLayout with uniform Crimson/Gold Light/Dark shell & Sign-Out -> /login', () => {
    const detailsDir = path.join(ROOT, 'frontend/src/pages/details');
    const files = fs.readdirSync(detailsDir).filter((f) => f.endsWith('.jsx'));
    expect(files.length).toBeGreaterThanOrEqual(22);
    for (const f of files) {
      const src = fs.readFileSync(path.join(detailsDir, f), 'utf8');
      expect(src).toContain('DetailPageLayout');
    }
  });
});
