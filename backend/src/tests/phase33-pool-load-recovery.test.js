'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { getPrimaryPool, query, getAllPoolsMetrics } = require('../config/database');
const { getHttpMetricsSnapshot, resetHttpMetrics } = require('../monitoring/http-metrics.middleware');

const ROOT_DIR = path.resolve(__dirname, '../../..');

describe('Phase 33 (FINAL) — Multi-Institution Concurrency, Isolation, Leak & Recovery Stress Test', () => {
  let srv;
  const demoTenantIds = [];
  const institutions = [];

  beforeAll(async () => {
    resetHttpMetrics();
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    // Create 4 completely separate synthetic institutions via Isolated Demo Sandbox (ZERO real customer data!)
    for (let i = 1; i <= 4; i += 1) {
      const res = await request(srv.app)
        .post('/api/v1/demo/sessions')
        .send({ organizationName: `Phase33 Load Institution ${i}` });
      expect(res.status).toBe(201);
      demoTenantIds.push(res.body.demoSession.tenantId);
      institutions.push({
        index: i,
        tenantId: res.body.demoSession.tenantId,
        adminToken: res.body.roleAccounts.find((a) => a.roleCode === 'TENANT_ADMIN').accessToken,
        engineerToken: res.body.roleAccounts.find((a) => a.roleCode === 'ENGINEER').accessToken,
        mechanicToken: res.body.roleAccounts.find((a) => a.roleCode === 'MECHANIC').accessToken,
        operatorToken: res.body.roleAccounts.find((a) => a.roleCode === 'OPERATOR').accessToken
      });
    }
  }, 60000);

  afterAll(async () => {
    for (const tid of demoTenantIds) {
      if (srv) {
        await request(srv.app).delete(`/api/v1/demo/sessions/${tid}`).catch(() => {});
      }
    }
    if (srv) {
      await srv.shutdown();
    }
  });

  test('Simultaneous multi-institution load burst (64 concurrent requests across 4 institutions & 4 roles) has 0 errors, strict tenant isolation & 0 connection leaks', async () => {
    const startedAt = Date.now();
    const tasks = [];

    for (const inst of institutions) {
      // 16 concurrent requests per institution across multiple roles & API modules = 64 simultaneous requests
      for (let round = 0; round < 2; round += 1) {
        tasks.push(
          request(srv.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${inst.adminToken}`).then((r) => ({ inst, ep: 'auth/me', r })),
          request(srv.app).get('/api/v1/users/role-counts').set('Authorization', `Bearer ${inst.adminToken}`).then((r) => ({ inst, ep: 'role-counts', r })),
          request(srv.app).get('/api/v1/users').set('Authorization', `Bearer ${inst.adminToken}`).then((r) => ({ inst, ep: 'users', r })),
          request(srv.app).get('/api/v1/machines').set('Authorization', `Bearer ${inst.engineerToken}`).then((r) => ({ inst, ep: 'machines', r })),
          request(srv.app).get('/api/v1/diagnostics/faults').set('Authorization', `Bearer ${inst.mechanicToken}`).then((r) => ({ inst, ep: 'faults', r })),
          request(srv.app).get('/api/v1/tenants/me/invoices').set('Authorization', `Bearer ${inst.adminToken}`).then((r) => ({ inst, ep: 'invoices', r })),
          request(srv.app).get('/api/v1/audit').set('Authorization', `Bearer ${inst.adminToken}`).then((r) => ({ inst, ep: 'audit', r })),
          request(srv.app).get('/api/v1/machines').set('Authorization', `Bearer ${inst.operatorToken}`).then((r) => ({ inst, ep: 'operator-machines', r }))
        );
      }
    }

    const results = await Promise.all(tasks);
    const elapsedMs = Date.now() - startedAt;

    expect(results.length).toBe(64);
    for (const { inst, ep, r } of results) {
      expect(r.status).toBe(200);
      expect(r.body.success).toBe(true);

      // Verify strict multi-institution tenant isolation under simultaneous load!
      if (ep === 'auth/me') {
        expect(r.body.user.tenantId).toBe(inst.tenantId);
      }
      if (ep === 'users') {
        for (const u of (r.body.users || [])) {
          expect(u.tenant_id).toBe(inst.tenantId);
        }
      }
      if (ep === 'machines' || ep === 'operator-machines') {
        for (const m of (r.body.machines || [])) {
          expect(m.tenant_id).toBe(inst.tenantId);
        }
      }
    }

    // Verify ZERO connection leaks & healthy pool state right after burst
    const pools = getAllPoolsMetrics();
    for (const poolSnap of Object.values(pools.pools)) {
      expect(poolSnap.checkedOutClientsCount).toBe(0);
      expect(poolSnap.suspectedLeaksCount).toBe(0);
      expect(poolSnap.waitingRequests).toBe(0);
      expect(poolSnap.alertLevel).toBe('HEALTHY');
    }

    // Verify HTTP metrics show 0 server 5xx errors and zero stuck in-flight requests
    const httpSnap = getHttpMetricsSnapshot();
    expect(httpSnap.failedRequests5xx).toBe(0);
    expect(httpSnap.activeInFlight).toBe(0);
    expect(elapsedMs).toBeLessThan(30000);
  }, 45000);

  test('Transient database interruption (ECONNRESET on first read attempt) automatically recovers via bounded retry without crashing', async () => {
    const primaryPool = getPrimaryPool();
    const originalQuery = primaryPool.query.bind(primaryPool);
    let injectedFailure = false;

    primaryPool.query = async (...args) => {
      if (!injectedFailure) {
        injectedFailure = true;
        const err = new Error('Connection terminated unexpectedly');
        err.code = 'ECONNRESET';
        throw err;
      }
      return originalQuery(...args);
    };

    try {
      const res = await query('SELECT 42 AS recovered_value');
      expect(injectedFailure).toBe(true);
      expect(res.rows[0].recovered_value).toBe(42);
    } finally {
      primaryPool.query = originalQuery;
    }
  });

  test('11-Point Infrastructure & Cost Optimization Report exists and documents all required sections without secrets', () => {
    const reportPath = path.join(ROOT_DIR, 'docs', 'INFRASTRUCTURE_OPTIMIZATION_REPORT.md');
    expect(fs.existsSync(reportPath)).toBe(true);
    const content = fs.readFileSync(reportPath, 'utf8');
    expect(content).not.toMatch(/postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/i);

    for (const heading of [
      'Existing Render Hosting Configuration',
      'Recommended Backend Hosting Plan',
      'Existing PostgreSQL Plan',
      'Recommended Database Plan',
      'Previous vs. New Connection Pool Configuration',
      'PgBouncer Implementation Status',
      'Current Storage Allocation & Usage',
      'Backup & Disaster Recovery Status',
      'Performance & Concurrency Testing Results',
      'Remaining Infrastructure Limitations',
      'Estimated Monthly Hosting Cost'
    ]) {
      expect(content).toContain(heading);
    }
  });
});
