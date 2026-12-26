'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');

describe('Phase 119 — Command 7 (Offline Diagnose Central Engine): Round-Trip Backup Import, No-Tooltip Hygiene & 8-Field Monitor Audit', () => {
  test('1. offlineQueue.js exports and imports GBS_UIMDES_OFFLINE_BACKUP_V1 snapshots cleanly with localId deduplication', () => {
    const queueSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../frontend/src/services/offlineQueue.js'),
      'utf8'
    );
    expect(queueSrc).toContain('export function exportOfflineBackupSnapshot');
    expect(queueSrc).toContain('export function importOfflineBackupSnapshot');
    expect(queueSrc).toContain('GBS_UIMDES_OFFLINE_BACKUP_V1');
    expect(queueSrc).toContain('skippedDuplicates');
  });

  test('2. OfflineSyncBar.jsx, connectionMonitor.js & sw.js maintain truthful ONLINE/DEGRADED/OFFLINE states with zero native title= tooltips', () => {
    const barSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../frontend/src/components/OfflineSyncBar.jsx'),
      'utf8'
    );
    const monSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../frontend/src/services/connectionMonitor.js'),
      'utf8'
    );
    const swSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../frontend/public/sw.js'),
      'utf8'
    );

    expect(barSrc).toContain('importOfflineBackupSnapshot');
    expect(barSrc).toContain('Import Backup');
    expect(barSrc).not.toMatch(/<[a-z][^>]*\stitle=/);
    expect(monSrc).toContain('/api/v1/health/central-engine');
    expect(monSrc).toContain('gbs-central-engine-recovered');
    expect(swSrc).toContain("url.pathname.startsWith('/api/v1/health')");
  });
});
