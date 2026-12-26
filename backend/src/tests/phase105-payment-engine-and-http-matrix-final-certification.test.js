'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { RESPONSE_CATALOGUE } = require('../rcce/rcce.catalogue');
const { PAYMENT_STATES_11, GBS_COMPANY_AGENT_MOMO } = require('../payments/payment-providers.service');
const { runLiveHttpMatrixProbe } = require('../monitoring/http-matrix.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

function walkFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

describe('Phase 105 FINAL (Payment Command Engine Phase 5) — End-to-End Payment Engine, RCCE & Terminal HTTP 200-504 Certification', () => {
  const rootDir = path.resolve(__dirname, '../../..');
  let app;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();
  });

  afterAll(async () => {
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Certifies 37/37 paired migrations & rollbacks, live DB tables, 9 providers, Agent MoMo 0554594193, 11 states & operations docs', async () => {
    const migDir = path.join(rootDir, 'database/migrations');
    const rbDir = path.join(rootDir, 'database/rollbacks');

    const migrations = fs.readdirSync(migDir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
    const rollbacks = fs.readdirSync(rbDir).filter((f) => /^\d{3}_down\.sql$/.test(f)).sort();

    expect(migrations.length).toBeGreaterThanOrEqual(37);
    expect(rollbacks.length).toBe(migrations.length);

    const appliedRes = await query('SELECT COUNT(*)::int AS cnt FROM public.schema_migrations');
    expect(appliedRes.rows[0].cnt).toBeGreaterThanOrEqual(37);

    const gwRes = await query('SELECT provider_code, company_agent_momo_number, company_agent_momo_name FROM payment_gateway_configs');
    expect(gwRes.rows.length).toBe(9);
    const mtnRow = gwRes.rows.find((r) => r.provider_code === 'MTN_MOMO');
    expect(mtnRow.company_agent_momo_number).toBe('0554594193');
    expect(mtnRow.company_agent_momo_name).toBe('Gabriel Kubi Osei-Appiah');
    expect(GBS_COMPANY_AGENT_MOMO.number).toBe('0554594193');
    expect(PAYMENT_STATES_11.length).toBe(11);

    // Verify key payment & HTTP codes exist in both memory catalogue and DB
    const criticalCodes = [
      'PAYMENT_INITIATED', 'PAYMENT_CREATED', 'PAYMENT_PENDING', 'PAYMENT_REQUIRES_CUSTOMER_ACTION',
      'PAYMENT_PROCESSING', 'PAYMENT_UNDER_REVIEW', 'BANK_REFERENCE_SUBMITTED', 'PAYMENT_SUCCESSFUL',
      'PAYMENT_PARTIAL_RECORDED', 'PAYMENT_DUPLICATE_IGNORED', 'PAYMENT_FAILED', 'PAYMENT_CANCELLED',
      'PAYMENT_EXPIRED', 'PAYMENT_REVERSED', 'PAYMENT_REFUNDED', 'PAYMENT_AMOUNT_MISMATCH',
      'INVALID_WEBHOOK_SIGNATURE', 'INVALID_GHANA_MOMO_NUMBER', 'INVALID_PAYMENT_METHOD',
      'PAYMENT_SENSITIVE_FIELD_FORBIDDEN', 'PAYLOAD_TOO_LARGE', 'ACCOUNT_LOCKED', 'NOT_IMPLEMENTED'
    ];
    for (const c of criticalCodes) {
      expect(RESPONSE_CATALOGUE[c]).toBeDefined();
    }
    const dbCodesRes = await query(
      'SELECT response_code FROM rcce_response_catalogue WHERE response_code = ANY($1::text[])',
      [criticalCodes]
    );
    expect(dbCodesRes.rows.length).toBe(criticalCodes.length);

    // Verify operations documentation exists and is complete
    const docPath = path.join(rootDir, 'docs/PAYMENT_COMMAND_ENGINE_AND_HTTP_MATRIX.md');
    expect(fs.existsSync(docPath)).toBe(true);
    const docText = fs.readFileSync(docPath, 'utf8');
    expect(docText).toContain('0554594193');
    expect(docText).toContain('Gabriel Kubi Osei-Appiah');
    expect(docText).toContain('npm run verify:http');
    expect(docText).toContain('PAYMENT_SENSITIVE_FIELD_FORBIDDEN');
  });

  test('2. Certifies live 22/22 Terminal Request HTTP/HTTPS Status Matrix (200-504 incl. 402 & 501) and zero native HTML title= tooltips across entire frontend', async () => {
    const matrix = await runLiveHttpMatrixProbe({ useCache: false });
    expect(matrix.allPassed).toBe(true);
    expect(matrix.totalChecks).toBe(22);
    expect(matrix.passedChecks).toBe(22);

    const statusSet = new Set(matrix.results.map((r) => r.actualStatus));
    for (const code of [200, 201, 202, 204, 304, 400, 401, 402, 403, 404, 405, 408, 409, 413, 422, 423, 429, 500, 501, 502, 503, 504]) {
      expect(statusSet.has(code)).toBe(true);
    }

    const healthMatrixRes = await request(app).get('/api/v1/health/http-matrix');
    expect(healthMatrixRes.status).toBe(200);
    expect(healthMatrixRes.body.allPassed).toBe(true);
    expect(healthMatrixRes.body.totalChecks).toBe(22);
    expect(healthMatrixRes.body.passedChecks).toBe(22);

    // Full frontend sweep: zero native HTML title= tooltips anywhere in frontend/src
    const jsxFiles = walkFiles(path.join(rootDir, 'frontend/src'), ['.jsx', '.js']);
    const nativeHtmlTitlePattern = /<(div|span|button|a|input|select|textarea|img|svg|section|header|footer|p|h[1-6]|li|td|th|label|form)\b[^>]*\btitle\s*=/i;
    const violations = [];
    for (const file of jsxFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (nativeHtmlTitlePattern.test(content)) {
        violations.push(path.relative(rootDir, file));
      }
    }
    expect(violations).toEqual([]);
  });
});
