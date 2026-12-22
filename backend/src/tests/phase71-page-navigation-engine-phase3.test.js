'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');

describe('Phase 71 (CP-071) — Page Navigation Engine Phase 3: Nested Scroll Containers, Context State Preservation & Mobile/Desktop Ergonomics', () => {
  const repoRoot = path.resolve(__dirname, '../../..');

  test('1. useListState coordinates with GlobalScrollRestorationManager (zero double-scroll) and exports useDashboardContextState across all 6 user dashboards', () => {
    const listStateSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/hooks/useListState.js'), 'utf8');
    const scrollMgrSrc = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/GlobalScrollRestorationManager.jsx'), 'utf8');

    expect(scrollMgrSrc).toContain('window.__gbsGlobalScrollActive');
    expect(listStateSrc).toContain('window.__gbsGlobalScrollActive');
    expect(listStateSrc).toContain('export function useDashboardContextState');
    expect(listStateSrc).not.toContain('/gbs-dev-portal');

    const dashboards = [
      ['AdminDashboard.jsx', 'admin:selectedMachineId'],
      ['EngineerDashboard.jsx', 'engineer:selectedMachineId'],
      ['MechanicDashboard.jsx', 'mechanic:selectedMachineId'],
      ['ManufacturerTechDashboard.jsx', 'oem-tech:selectedMachineId'],
      ['OperatorDashboard.jsx', 'operator:selectedMachineId'],
      ['VehicleOwnerDashboard.jsx', 'owner:selectedMachineId']
    ];
    for (const [fileName, key] of dashboards) {
      const src = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/dashboards', fileName), 'utf8');
      expect(src).toContain('useDashboardContextState');
      expect(src).toContain(key);
    }
  });

  test('2. Independently scrollable nested vertical/horizontal containers are tagged with data-scroll-container and mobile touch CSS ergonomics are configured', () => {
    const filesAndTags = [
      ['frontend/src/components/AppShell.jsx', 'data-scroll-container="gbs-sidebar-nav"'],
      ['frontend/src/pages/dashboards/AdminDashboard.jsx', 'data-scroll-container="admin-audit-list"'],
      ['frontend/src/components/CableAndDiagnosticsPanel.jsx', 'data-scroll-container="diagnostics-faults-list"'],
      ['frontend/src/components/ConsultationMeshPanel.jsx', 'data-scroll-container="consultation-rooms-list"'],
      ['frontend/src/components/EngineeringExpansionPanel.jsx', 'data-scroll-container="engineering-protocols-list"'],
      ['frontend/src/components/EngineeringExpansionPanel.jsx', 'data-scroll-container="engineering-oem-matrix-table"'],
      ['frontend/src/components/RepairAndVerificationPanel.jsx', 'data-scroll-container="repair-history-list"']
    ];
    for (const [rel, tag] of filesAndTags) {
      const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(src).toContain(tag);
    }

    const indexCss = fs.readFileSync(path.join(repoRoot, 'frontend/src/index.css'), 'utf8');
    expect(indexCss).toContain('[data-scroll-container]');
    expect(indexCss).toContain('-webkit-overflow-scrolling: touch');
    expect(indexCss).toContain('scroll-margin-top');

    // Developer Dashboard remains untouched
    const devPortal = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/HiddenDeveloperPortal.jsx'), 'utf8');
    expect(devPortal).not.toContain('useDashboardContextState');
  });
});
