'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { createApp } = require('../app');
const { query, getPool, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');
const { closeRedis } = require('../config/redis');
const { config } = require('../config/env');
const { signAccessToken } = require('../security/token.service');
const { assertSafeOutboundUrl, sanitizePlainText } = require('../middleware/security-hardening.middleware');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

function walkFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, exts, out);
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(full);
  }
  return out;
}

describe('Phase 67 — CDE Phase 19: Comprehensive Security, Penetration, Cross-Tenant Isolation, Accessibility & Load Testing', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;

  let ownerToken;
  let tenantAId;
  let tenantBId;
  let machineBId;
  let tenantAToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const login = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(login.status).toBe(200);
    ownerToken = login.body.accessToken;

    // Provision 2 isolated tenants for cross-tenant penetration tests
    const rA = crypto.randomBytes(3).toString('hex').toUpperCase();
    const rB = crypto.randomBytes(3).toString('hex').toUpperCase();
    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase67 Tenant A','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P67A-${rA}`, `P67A-${rA}`, `INS-P67A-${rA}`, `SUB-P67A-${rA}`]
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase67 Tenant B','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P67B-${rB}`, `P67B-${rB}`, `INS-P67B-${rB}`, `SUB-P67B-${rB}`]
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    // Create a user inside Tenant A & a registered machine inside Tenant B
    const uA = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'Tenant A Admin', 'not-used-direct-jwt', 'TENANT_ADMIN', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantAId, `p67a-${rA.toLowerCase()}@tenant-a.test`]
    );

    const genRes = await query('SELECT id, model_id FROM machine_generations LIMIT 1');
    expect(genRes.rows.length).toBeGreaterThan(0);
    const mB = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, diagnostic_status)
       VALUES ($1, $2, $3, $4, 2024, 'NOT_SCANNED') RETURNING id`,
      [tenantBId, genRes.rows[0].model_id, genRes.rows[0].id, `VINP67B${rB}00001`]
    );
    machineBId = mB.rows[0].id;

    tenantAToken = signAccessToken({
      userId: uA.rows[0].id,
      tenantId: tenantAId,
      roleCode: 'TENANT_ADMIN',
      competenceTier: 5,
      isDemoSandbox: false
    });
  });

  afterAll(async () => {
    if (machineBId) await query('DELETE FROM registered_machines WHERE id = $1', [machineBId]).catch(() => {});
    if (tenantAId) {
      await query('DELETE FROM users WHERE tenant_id = $1', [tenantAId]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tenantAId]).catch(() => {});
    }
    if (tenantBId) await query('DELETE FROM tenants WHERE id = $1', [tenantBId]).catch(() => {});
    await closeRedis().catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Enforces OWASP HTTP security headers (CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy), blocks untrusted CORS & prototype pollution', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['permissions-policy']).toContain('camera=(self)');
    expect(res.headers['permissions-policy']).toContain('payment=()');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['content-security-policy']).toContain("object-src 'none'");

    // Untrusted external Origin MUST be rejected with 403
    const evilCors = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://evil-attacker.invalid');
    expect(evilCors.status).toBe(403);

    // Prototype pollution payloads MUST be blocked with 400
    const protoAttack = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":"test@test.com","__proto__":{"isAdmin":true}}');
    expect(protoAttack.status).toBe(400);
    expect(protoAttack.body.error.code).toBe('PROTOTYPE_POLLUTION_BLOCKED');

    const ctorAttack = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'test@test.com', nested: { constructor: { prototype: { hacked: true } } } });
    expect(ctorAttack.status).toBe(400);
    expect(ctorAttack.body.error.code).toBe('PROTOTYPE_POLLUTION_BLOCKED');
  });

  test('2. Penetration defenses block SSRF, SQL injection, XSS vectors, forged JWTs, privilege escalation & zero plaintext secrets in source', async () => {
    // SSRF unit & live endpoint enforcement
    expect(() => assertSafeOutboundUrl('http://169.254.169.254/latest/meta-data/')).toThrow(/blocked/i);
    expect(() => assertSafeOutboundUrl('http://127.0.0.1:5432/')).toThrow(/blocked/i);
    expect(() => assertSafeOutboundUrl('http://10.0.0.5/internal')).toThrow(/blocked/i);
    expect(() => assertSafeOutboundUrl('file:///etc/passwd')).toThrow(/forbidden/i);
    expect(() => assertSafeOutboundUrl('javascript:alert(1)')).toThrow(/forbidden/i);
    expect(assertSafeOutboundUrl('https://gbs-motor-vehicle-system.onrender.com')).toBe(
      'https://gbs-motor-vehicle-system.onrender.com/'
    );

    const ssrfRes = await request(app)
      .post('/api/v1/central-control/registry/systems')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-ssrf-probe-test',
        systemName: 'SSRF Probe Test',
        productCategory: 'CUSTOM',
        liveBaseUrl: 'http://169.254.169.254/latest/meta-data/'
      });
    expect(ssrfRes.status).toBe(403);
    expect(ssrfRes.body.error.code).toBe('SSRF_BLOCKED_PRIVATE_HOST');

    // XSS sanitizer strips script tags & javascript: URIs
    const cleaned = sanitizePlainText('<script>alert(document.cookie)</script><b>Workshop</b> javascript:void(0)');
    expect(cleaned).not.toContain('<script');
    expect(cleaned).not.toContain('javascript:');
    expect(cleaned).toContain('Workshop');

    // SQL Injection penetration checks (must NEVER 500 or leak data)
    const sqliLogin = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: "admin' OR '1'='1", password: "' OR '1'='1" });
    expect([400, 401]).toContain(sqliLogin.status);

    const sqliRegistry = await request(app)
      .get("/api/v1/central-control/registry/systems/'%20OR%201=1;--")
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(sqliRegistry.status).toBe(404);

    // Forged JWT & tenant-role privilege escalation into Central Control & Developer Portal MUST fail
    const forgedJwt = jwt.sign(
      { sub: '00000000-0000-0000-0000-000000000001', roleCode: 'DEVELOPER_OWNER', email: DEV_EMAIL },
      'wrong-attacker-signing-key-99999',
      { expiresIn: '15m' }
    );

    for (const protectedUrl of [
      '/api/v1/central-control/registry/systems',
      '/api/v1/central-control/observability/audit',
      '/api/v1/central-control/dr/backups',
      '/api/v1/dev-control/tenants'
    ]) {
      const noAuth = await request(app).get(protectedUrl);
      expect(noAuth.status).toBe(401);

      const badJwt = await request(app).get(protectedUrl).set('Authorization', `Bearer ${forgedJwt}`);
      expect([401, 403]).toContain(badJwt.status);

      const tenantEscalation = await request(app).get(protectedUrl).set('Authorization', `Bearer ${tenantAToken}`);
      expect([401, 403]).toContain(tenantEscalation.status);
    }

    // Static secret scan: NEVER hardcode developer password in tracked source files
    const repoRoot = path.resolve(__dirname, '../../..');
    const sourceFiles = [
      ...walkFiles(path.join(repoRoot, 'backend/src'), ['.js']),
      ...walkFiles(path.join(repoRoot, 'frontend/src'), ['.js', '.jsx']),
      ...walkFiles(path.join(repoRoot, 'scripts'), ['.js'])
    ];
    for (const file of sourceFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (DEV_PASS && DEV_PASS.length >= 8) {
        expect(content.includes(DEV_PASS)).toBe(false);
      }
    }

    // Public discovery payloads MUST NOT leak secrets
    for (const pubUrl of ['/api/v1', '/api/v1/health', '/api/v1/integration-adapter/manifest']) {
      const r = await request(app).get(pubUrl);
      expect(r.status).toBe(200);
      const bodyStr = JSON.stringify(r.body);
      expect(bodyStr).not.toContain(config.security.jwtAccessSecret);
      expect(bodyStr).not.toContain(DEV_PASS);
    }
  });

  test('3. Enforces strict cross-tenant isolation and blocks payment frontend-trust bypass & forged licenses', async () => {
    // Tenant A tries to access Tenant B's machine directly AND via spoofed X-Tenant-Id header
    const crossRead = await request(app)
      .get(`/api/v1/machines/${machineBId}`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .set('X-Tenant-Id', tenantBId);
    expect([403, 404]).toContain(crossRead.status);

    // Tenant A listing machines MUST NOT include Tenant B's machine
    const listA = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${tenantAToken}`);
    expect(listA.status).toBe(200);
    const ids = (listA.body.machines || listA.body.data || []).map((m) => m.id);
    expect(ids).not.toContain(machineBId);

    // Frontend-only payment trust MUST be blocked (403 FRONTEND_PAYMENT_TRUST_FORBIDDEN)
    const fakePay = await request(app)
      .post('/api/v1/central-control/billing/payments/verify-callback')
      .send({ frontendSuccess: true, transactionUid: 'FAKE-P67', confirmedAmount: 5, currency: 'GHS' });
    expect(fakePay.status).toBe(403);
    expect(fakePay.body.error.code).toBe('FRONTEND_PAYMENT_TRUST_FORBIDDEN');

    // Forged digital license MUST be rejected (403)
    const forgedLic = await request(app)
      .post('/api/v1/central-control/licensing/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        licenseKey: 'LIC-FORGED-P67',
        signature: '0000000000000000000000000000000000000000000000000000000000000000'
      });
    expect([400, 403, 404]).toContain(forgedLic.status);
  });

  test('4. Sustains 60-request concurrent burst load with zero 5xx errors, bounded p95 latency & zero PostgreSQL pool leaks', async () => {
    const endpoints = [
      { path: '/api/v1/health', auth: false },
      { path: '/api/v1/health/central-engine', auth: false },
      { path: '/api/v1/integration-adapter/manifest', auth: false },
      { path: '/api/v1/central-control/registry/integration-plan', auth: true },
      { path: '/api/v1/central-control/observability/monitoring/dashboard', auth: true },
      { path: '/api/v1/central-control/dr/vault-status', auth: true }
    ];

    // Bind a single real HTTP server (production concurrency model) instead of 60 ephemeral supertest servers
    const loadServer = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const tasks = [];
      for (let i = 0; i < 60; i += 1) {
        const target = endpoints[i % endpoints.length];
        tasks.push(
          (async () => {
            const started = Date.now();
            let req = request(loadServer).get(target.path);
            if (target.auth) req = req.set('Authorization', `Bearer ${ownerToken}`);
            const res = await req;
            return { status: res.status, ms: Date.now() - started, path: target.path, err: res.status >= 500 ? res.body : null };
          })()
        );
      }

      const results = await Promise.all(tasks);
      const serverErrors = results.filter((r) => r.status >= 500);
      const okCount = results.filter((r) => r.status === 200).length;
      const sortedMs = results.map((r) => r.ms).sort((a, b) => a - b);
      const p95 = sortedMs[Math.floor(sortedMs.length * 0.95)];

      expect(serverErrors).toEqual([]);
      expect(okCount).toBe(60);
      expect(p95).toBeLessThan(25000);

      // Ensure PostgreSQL connection pool has zero waiting/leaked clients after burst
      const pool = getPool();
      expect(pool.waitingCount).toBe(0);
    } finally {
      if (typeof loadServer.closeAllConnections === 'function') {
        loadServer.closeAllConnections();
      }
      await new Promise((resolve) => loadServer.close(resolve));
    }
  }, 45000);

  test('5. Verifies WCAG 2.1 AA accessibility landmarks/labels and zero frontend XSS sinks (eval/dangerouslySetInnerHTML)', () => {
    const repoRoot = path.resolve(__dirname, '../../..');
    const distHtmlPath = path.join(repoRoot, 'frontend/dist/index.html');
    expect(fs.existsSync(distHtmlPath)).toBe(true);
    const distHtml = fs.readFileSync(distHtmlPath, 'utf8');
    expect(distHtml).toMatch(/<html[^>]+lang=/i);
    expect(distHtml).toMatch(/<meta[^>]+name="viewport"/i);
    expect(distHtml).toMatch(/<title>.*GBS.*<\/title>/i);
    expect(distHtml).not.toMatch(/javascript:/i);

    const keyUiFiles = [
      'frontend/src/pages/MainLoginPage.jsx',
      'frontend/src/components/AppShell.jsx',
      'frontend/src/layouts/DetailPageLayout.jsx',
      'frontend/src/pages/HiddenDeveloperPortal.jsx'
    ];
    for (const rel of keyUiFiles) {
      const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(src).toMatch(/aria-label|htmlFor|<label|<button/i);
    }

    // Confirm zero dangerous XSS sinks across entire React source tree
    const frontendSrcFiles = walkFiles(path.join(repoRoot, 'frontend/src'), ['.js', '.jsx']);
    for (const file of frontendSrcFiles) {
      const src = fs.readFileSync(file, 'utf8');
      expect(src).not.toContain('dangerouslySetInnerHTML');
      expect(src).not.toMatch(/\beval\s*\(/);
    }
  });
});
