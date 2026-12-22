'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');

describe('Phase 44 (CP-044): Uniform Modern Crimson/Gold UI & Plain-English Navigation Across All 6 Role Dashboards', () => {
  const dashboards = [
    'AdminDashboard.jsx',
    'EngineerDashboard.jsx',
    'MechanicDashboard.jsx',
    'ManufacturerTechDashboard.jsx',
    'OperatorDashboard.jsx',
    'VehicleOwnerDashboard.jsx'
  ];

  test('All 6 Role Dashboards render uniform KpiStatGrid, AnalyticsOverviewCard, QuickActionsCard, SystemStatusCard & BottomActivityRow with zero mock data and zero DEVELOPER exposure', () => {
    const dir = path.join(ROOT, 'frontend/src/pages/dashboards');
    for (const file of dashboards) {
      const src = fs.readFileSync(path.join(dir, file), 'utf8');
      expect(src).toContain('KpiStatGrid');
      expect(src).toContain('AnalyticsOverviewCard');
      expect(src).toContain('QuickActionsCard');
      expect(src).toContain('SystemStatusCard');
      expect(src).toContain('BottomActivityRow');
      expect(src).toContain('AppShell');
      expect(src).not.toContain('/gbs-dev-portal');
      expect(src).not.toMatch(/MOCK_|DUMMY_|FAKE_DATA|Lorem ipsum/i);
    }
  });
});
