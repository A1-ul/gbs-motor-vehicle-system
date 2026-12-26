'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');

describe('Phase 121 — Command 9 (Page Navigation Engine 8): Clean Module Route Audit, Nested Scroll Containers & Zero Legacy ?tab= Links', () => {
  const root = path.resolve(__dirname, '../../..');

  test('1. DataMigrationPanel links cleanly to /dashboard/migrations/:jobId and tags nested scroll containers', () => {
    const src = fs.readFileSync(path.join(root, 'frontend/src/components/DataMigrationPanel.jsx'), 'utf8');
    expect(src).toContain('/dashboard/migrations/${j.id}');
    expect(src).not.toContain('to={`/migrations/');
    expect(src).toContain('data-scroll-container="migration-projects-list"');
    expect(src).toContain('data-scroll-container="migration-archives-list"');
    expect(src).not.toMatch(/<[a-z][^>]*\stitle=/);
  });

  test('2. User Detail Pages use dedicated module routes (zero legacy ?tab= links) while Developer Portal remains strictly excluded', () => {
    const userDetailFiles = [
      'frontend/src/pages/details/MigrationJobDetailPage.jsx',
      'frontend/src/pages/details/AuditHistoryPage.jsx',
      'frontend/src/pages/details/UserDetailPage.jsx',
      'frontend/src/pages/details/SubscriptionDetailPage.jsx'
    ];
    for (const rel of userDetailFiles) {
      const src = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(src).not.toContain('?tab=');
      expect(src).not.toMatch(/<[a-z][^>]*\stitle=/);
    }

    const appSrc = fs.readFileSync(path.join(root, 'frontend/src/App.jsx'), 'utf8');
    expect(appSrc).toContain("const DEV_NAV_EXCLUDED_PREFIXES = ['/gbs-dev-portal']");
    expect(appSrc).toContain('<GlobalImagePreviewProvider>');
    expect(appSrc).toContain('<GlobalScrollRestorationManager excludedPrefixes={DEV_NAV_EXCLUDED_PREFIXES} />');
  });
});
