'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { runStartupVerification } = require('../../../scripts/startup-verifier');

describe('Phase 1 — GBS UIMDES Enterprise Foundation & Verified Server Startup Log', () => {
  let serverInstance;

  beforeAll(async () => {
    serverInstance = await startServer({ port: 0, silent: true });
  });

  afterAll(async () => {
    if (serverInstance) {
      await serverInstance.shutdown();
    }
  });

  test('Strict CommonJS consistency: zero ES module import/export in backend/server/scripts/storage', () => {
    const rootDir = path.resolve(__dirname, '../../..');
    const scanDirs = ['backend/src', 'scripts', 'storage'];
    const esmPattern = /^\s*(import\s+.*\s+from\s+|export\s+(default|const|function|class|\{))/m;

    const filesToCheck = [path.join(rootDir, 'server.js'), path.join(rootDir, 'jest.config.js')];

    function collectJsFiles(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          collectJsFiles(full);
        } else if (entry.name.endsWith('.js')) {
          filesToCheck.push(full);
        }
      }
    }

    for (const rel of scanDirs) {
      collectJsFiles(path.join(rootDir, rel));
    }

    expect(filesToCheck.length).toBeGreaterThan(15);
    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(esmPattern.test(content)).toBe(false);
    }
  });

  test('Startup Verification Engine passes all critical checks (Env, RBAC/Safety, .build/, PostgreSQL 18, Redis, Storage)', async () => {
    const report = await runStartupVerification({ socketInfo: { status: 'READY', namespaces: ['/telemetry', '/consultation', '/developer'] } });
    expect(report.overallReady).toBe(true);
    expect(report.overallStatus).toBe('VERIFIED_READY');
    expect(report.criticalFailureCount).toBe(0);
    expect(report.details.database.status).toBe('CONNECTED');
    expect(report.details.database.database).toBe('gbs_uimdes_test');
    expect(report.details.redis.status).toBe('CONNECTED');
    expect(['BULLMQ_REDIS', 'POSTGRESQL_DURABLE_QUEUE_FALLBACK']).toContain(report.details.redis.queueBackend);
    expect(report.details.storage.allWritable).toBe(true);
    expect(report.details.buildMemory.present).toBe(12);
    expect(report.details.securityPolicies.rolesCount).toBe(7);
    expect(report.details.securityPolicies.strictSafetyRulesCount).toBeGreaterThanOrEqual(10);
  });

  test('GET /api/v1 returns authoritative API metadata without exposing secrets', async () => {
    const res = await request(serverInstance.app).get('/api/v1');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.moduleSystem).toBe('CommonJS');
    expect(res.body.totalRegisteredModules).toBe(43);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('Admin123');
    expect(serialized).not.toContain(process.env.JWT_ACCESS_SECRET || 'NEVER_MATCH');
  });

  test('GET /api/v1/health returns live verified PostgreSQL, Redis & Storage statuses', async () => {
    const res = await request(serverInstance.app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('HEALTHY');
    expect(res.body.services.database).toBe('CONNECTED');
    expect(res.body.services.redis).toBe('CONNECTED');
    expect(typeof res.body.services.bullmqReady).toBe('boolean');
    expect(res.body.services.storage).toBe('READY');
  });

  test('GET /api/v1/health/startup exposes structured startup verification report with zero secrets', async () => {
    const res = await request(serverInstance.app).get('/api/v1/health/startup');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.startupVerification.overallReady).toBe(true);
    expect(res.body.startupVerification.items.length).toBe(10);

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('Admin123');
    expect(serialized).not.toContain(process.env.ENCRYPTION_KEY || 'NEVER_MATCH');
  });

  test('Unknown route returns clean 404 structured error envelope', async () => {
    const res = await request(serverInstance.app).get('/api/v1/nonexistent-endpoint');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
  });
});
