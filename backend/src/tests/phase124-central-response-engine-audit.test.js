'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { RESPONSE_CATALOGUE, resolveCatalogueEntry } = require('../rcce/rcce.catalogue');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

jest.setTimeout(60000);

describe('Phase 124 (Command 14 Audit) — GBS-RCCE 100% Catalogue Parity, Permissions-Policy & Envelope Integrity', () => {
  let app;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();
  });

  afterAll(async () => {
    await closePool();
  });

  test('1. In-memory RESPONSE_CATALOGUE achieves 100% exact parity (codes, httpStatus, category) with PostgreSQL rcce_response_catalogue', async () => {
    const dbRes = await query(
      `SELECT response_code, category, http_status, default_message, severity
       FROM rcce_response_catalogue
       WHERE is_active = TRUE
       ORDER BY response_code ASC`
    );

    const dbCodes = new Set(dbRes.rows.map((r) => r.response_code));
    const memCodes = new Set(Object.keys(RESPONSE_CATALOGUE));

    const missingInMem = [...dbCodes].filter((c) => !memCodes.has(c));
    const missingInDb = [...memCodes].filter((c) => !dbCodes.has(c));

    expect(missingInMem).toEqual([]);
    expect(missingInDb).toEqual([]);
    expect(memCodes.size).toBeGreaterThanOrEqual(73);

    for (const row of dbRes.rows) {
      const mem = RESPONSE_CATALOGUE[row.response_code];
      expect(mem).toBeDefined();
      expect(mem.httpStatus).toBe(row.http_status);
      expect(mem.category).toBe(row.category);
      expect(resolveCatalogueEntry(row.response_code, 500).code).toBe(row.response_code);
    }

    // Confirm newly added Command 3 & Command 4 codes resolve authoritatively without generic fallback
    for (const code of [
      'CAMERA_AUTHORIZATION_REQUIRED',
      'GPS_ACCURACY_INSUFFICIENT',
      'DUPLICATE_PHOTO_REUSE',
      'MIGRATION_BACKUP_REQUIRED',
      'MIGRATION_ROLE_ESCALATION_BLOCKED',
      'CCTV_FOOTAGE_SAVED',
      'STAFF_ID_CARD_ISSUED',
      'TENANT_BRANDING_UPDATED'
    ]) {
      const resolved = resolveCatalogueEntry(code, 500);
      expect(resolved.code).toBe(code);
      expect(resolved.message.length).toBeGreaterThan(15);
    }
  });

  test('2. Public RCCE status endpoint reports deterministic non-AI engine, full synced catalogueSize, requestId & camera/mic/geolocation Permissions-Policy', async () => {
    const res = await request(app).get('/api/v1/rcce/status');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.code).toBe('OPERATION_SUCCESS');
    expect(res.body.requestId).toMatch(/^RCCE-/);
    expect(Array.isArray(res.body.errors)).toBe(true);
    expect(res.body.data.engine).toBe('GBS-RCCE');
    expect(res.body.data.architectureType).toBe('DETERMINISTIC_NON_AI_ENTERPRISE_CONTROL');
    expect(res.body.data.catalogueSize).toBe(Object.keys(RESPONSE_CATALOGUE).length);

    const permPolicy = String(res.headers['permissions-policy'] || '');
    expect(permPolicy).toContain('camera=(self)');
    expect(permPolicy).toContain('microphone=(self)');
    expect(permPolicy).toContain('geolocation=(self)');
  });
});
