'use strict';

const http = require('http');
const express = require('express');
const { rcceEnvelopeMiddleware } = require('../rcce/rcce.envelope.middleware');
const { errorHandler } = require('../middleware/error-handler.middleware');
const { securityHardeningMiddleware } = require('../middleware/security-hardening.middleware');
const { requestTimeoutGuard, createMethodGuardMiddleware } = require('../middleware/http-reliability.middleware');

const EXPECTED_HTTP_STATUS_MATRIX = [
  { status: 200, code: 'OPERATION_SUCCESS', label: '200 OK', source: 'LIVE_APP' },
  { status: 201, code: 'PAYMENT_INITIATED', label: '201 Created (Payment Checkout)', source: 'RCCE_PROBE' },
  { status: 202, code: 'ACCEPTED_ASYNC', label: '202 Accepted (Telemetry/Pending)', source: 'LIVE_APP' },
  { status: 204, code: 'NO_CONTENT_SUCCESS', label: '204 No Content', source: 'RCCE_PROBE' },
  { status: 304, code: 'NOT_MODIFIED', label: '304 Not Modified (ETag)', source: 'LIVE_APP' },
  { status: 400, code: 'MALFORMED_JSON_PAYLOAD', label: '400 Bad Request', source: 'LIVE_APP' },
  { status: 401, code: 'AUTHENTICATION_REQUIRED', label: '401 Unauthorized', source: 'LIVE_APP' },
  { status: 402, code: 'PAYMENT_FAILED', label: '402 Payment Required / Failed', source: 'RCCE_PROBE' },
  { status: 403, code: 'SOURCE_CODE_CONFIDENTIAL', label: '403 Forbidden (Source Firewall)', source: 'LIVE_APP' },
  { status: 404, code: 'RESOURCE_NOT_FOUND', label: '404 Not Found', source: 'LIVE_APP' },
  { status: 405, code: 'METHOD_NOT_ALLOWED', label: '405 Method Not Allowed', source: 'LIVE_APP' },
  { status: 408, code: 'REQUEST_TIMEOUT', label: '408 Request Timeout', source: 'RCCE_PROBE' },
  { status: 409, code: 'DUPLICATE_SUBMISSION', label: '409 Conflict / Duplicate', source: 'RCCE_PROBE' },
  { status: 413, code: 'PAYLOAD_TOO_LARGE', label: '413 Payload Too Large', source: 'RCCE_PROBE' },
  { status: 422, code: 'BUSINESS_RULE_VIOLATION', label: '422 Unprocessable Entity', source: 'RCCE_PROBE' },
  { status: 423, code: 'ACCOUNT_LOCKED', label: '423 Locked', source: 'RCCE_PROBE' },
  { status: 429, code: 'RATE_LIMIT_EXCEEDED', label: '429 Too Many Requests', source: 'RCCE_PROBE' },
  { status: 500, code: 'INTERNAL_SERVER_ERROR', label: '500 Internal Server Error', source: 'RCCE_PROBE' },
  { status: 501, code: 'NOT_IMPLEMENTED', label: '501 Not Implemented', source: 'RCCE_PROBE' },
  { status: 502, code: 'BAD_GATEWAY', label: '502 Bad Gateway', source: 'RCCE_PROBE' },
  { status: 503, code: 'DATABASE_UNAVAILABLE', label: '503 Service Unavailable', source: 'RCCE_PROBE' },
  { status: 504, code: 'NETWORK_TIMEOUT', label: '504 Gateway Timeout', source: 'RCCE_PROBE' }
];

function createProbeSubApp() {
  const probeApp = express();
  probeApp.use(express.json({ limit: '10kb' }));
  probeApp.use(securityHardeningMiddleware);
  probeApp.use(rcceEnvelopeMiddleware);
  probeApp.use(requestTimeoutGuard({ defaultTimeoutMs: 4000 }));

  const probeRouter = express.Router();
  probeRouter.get('/s/201', (_req, res) => {
    res.status(201).json({ success: true, code: 'PAYMENT_INITIATED', message: 'Payment checkout created cleanly.' });
  });
  probeRouter.get('/s/204', (_req, res) => {
    res.status(204).end();
  });
  probeRouter.get('/s/402', (_req, _res, next) => {
    next(Object.assign(new Error('Payment declined by issuer.'), { statusCode: 402, code: 'PAYMENT_FAILED' }));
  });
  probeRouter.get('/s/408', (_req, _res, next) => {
    next(Object.assign(new Error('Request timed out before completing cleanly.'), { statusCode: 408, code: 'REQUEST_TIMEOUT' }));
  });
  probeRouter.get('/s/409', (_req, _res, next) => {
    next(Object.assign(new Error('dup key'), { code: '23505' }));
  });
  probeRouter.get('/s/413', (_req, _res, next) => {
    next(Object.assign(new Error('too large'), { type: 'entity.too.large' }));
  });
  probeRouter.get('/s/422', (_req, _res, next) => {
    next(Object.assign(new Error('rule check'), { code: '23514' }));
  });
  probeRouter.get('/s/423', (_req, _res, next) => {
    next(Object.assign(new Error('Temporarily locked.'), { statusCode: 423, code: 'ACCOUNT_LOCKED' }));
  });
  probeRouter.get('/s/429', (_req, _res, next) => {
    next(Object.assign(new Error('Too many requests submitted.'), { statusCode: 429, code: 'RATE_LIMIT_EXCEEDED' }));
  });
  probeRouter.get('/s/500', (_req, _res, next) => {
    next(new Error('Simulated unhandled fault verification probe'));
  });
  probeRouter.get('/s/501', (_req, _res, next) => {
    next(Object.assign(new Error('Requested capability is not implemented.'), { statusCode: 501, code: 'NOT_IMPLEMENTED' }));
  });
  probeRouter.get('/s/502', (_req, _res, next) => {
    next(Object.assign(new Error('bad gw'), { code: 'ENOTFOUND', isBadGateway: true }));
  });
  probeRouter.get('/s/503', (_req, _res, next) => {
    next(Object.assign(new Error('db down'), { code: 'ECONNREFUSED' }));
  });
  probeRouter.get('/s/504', (_req, _res, next) => {
    next(Object.assign(new Error('gw timeout'), { code: 'ETIMEDOUT' }));
  });

  probeApp.use(createMethodGuardMiddleware(probeRouter));
  probeApp.use(probeRouter);
  probeApp.use(errorHandler);
  return probeApp;
}

async function rawHttpCall(port, method, urlPath, { headers = {}, body = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          'x-gbs-http-matrix-probe': '1',
          ...headers
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch (_) {
            json = null;
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: json,
            raw,
            latencyMs: Date.now() - startedAt
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

let cachedProbeReport = null;

async function runLiveHttpMatrixProbe({ useCache = false } = {}) {
  if (useCache && cachedProbeReport) {
    return cachedProbeReport;
  }

  const { createApp } = require('../app');
  const mainApp = createApp();
  const probeApp = createProbeSubApp();

  const mainServer = await new Promise((resolve) => {
    const s = http.createServer(mainApp);
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
  const probeServer = await new Promise((resolve) => {
    const s = http.createServer(probeApp);
    s.listen(0, '127.0.0.1', () => resolve(s));
  });

  const mainPort = mainServer.address().port;
  const probePort = probeServer.address().port;
  const results = [];

  try {
    // Prepare ETag first for 200 & 304 checks
    const r200 = await rawHttpCall(mainPort, 'GET', '/api/v1/translator/languages');
    const etag = r200.headers.etag || '';

    const checks = [
      { expected: 200, target: 'MAIN', method: 'GET', path: '/api/v1/rcce/status', res: await rawHttpCall(mainPort, 'GET', '/api/v1/rcce/status') },
      { expected: 201, target: 'PROBE', method: 'GET', path: '/s/201', res: await rawHttpCall(probePort, 'GET', '/s/201') },
      {
        expected: 202,
        target: 'MAIN',
        method: 'POST',
        path: '/api/v1/health/client-errors',
        res: await rawHttpCall(mainPort, 'POST', '/api/v1/health/client-errors', {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceLayer: 'FRONTEND',
            httpMethod: 'GET',
            requestPath: '/verify-http-engine',
            httpStatus: 500,
            errorCode: 'HTTP_MATRIX_202_CHECK',
            message: 'Automated HTTP 202 Accepted verification probe'
          })
        })
      },
      { expected: 204, target: 'PROBE', method: 'GET', path: '/s/204', res: await rawHttpCall(probePort, 'GET', '/s/204') },
      {
        expected: 304,
        target: 'MAIN',
        method: 'GET',
        path: '/api/v1/translator/languages',
        res: await rawHttpCall(mainPort, 'GET', '/api/v1/translator/languages', {
          headers: etag ? { 'If-None-Match': etag } : {}
        })
      },
      {
        expected: 400,
        target: 'MAIN',
        method: 'POST',
        path: '/api/v1/auth/login',
        res: await rawHttpCall(mainPort, 'POST', '/api/v1/auth/login', {
          headers: { 'Content-Type': 'application/json' },
          body: '{"broken'
        })
      },
      { expected: 401, target: 'MAIN', method: 'GET', path: '/api/v1/users/online', res: await rawHttpCall(mainPort, 'GET', '/api/v1/users/online') },
      { expected: 402, target: 'PROBE', method: 'GET', path: '/s/402', res: await rawHttpCall(probePort, 'GET', '/s/402') },
      { expected: 403, target: 'MAIN', method: 'GET', path: '/backend/src/app.js', res: await rawHttpCall(mainPort, 'GET', '/backend/src/app.js') },
      { expected: 404, target: 'MAIN', method: 'GET', path: '/api/v1/http-matrix-nonexistent', res: await rawHttpCall(mainPort, 'GET', '/api/v1/http-matrix-nonexistent') },
      { expected: 405, target: 'MAIN', method: 'DELETE', path: '/api/v1/rcce/status', res: await rawHttpCall(mainPort, 'DELETE', '/api/v1/rcce/status') },
      { expected: 408, target: 'PROBE', method: 'GET', path: '/s/408', res: await rawHttpCall(probePort, 'GET', '/s/408') },
      { expected: 409, target: 'PROBE', method: 'GET', path: '/s/409', res: await rawHttpCall(probePort, 'GET', '/s/409') },
      { expected: 413, target: 'PROBE', method: 'GET', path: '/s/413', res: await rawHttpCall(probePort, 'GET', '/s/413') },
      { expected: 422, target: 'PROBE', method: 'GET', path: '/s/422', res: await rawHttpCall(probePort, 'GET', '/s/422') },
      { expected: 423, target: 'PROBE', method: 'GET', path: '/s/423', res: await rawHttpCall(probePort, 'GET', '/s/423') },
      { expected: 429, target: 'PROBE', method: 'GET', path: '/s/429', res: await rawHttpCall(probePort, 'GET', '/s/429') },
      { expected: 500, target: 'PROBE', method: 'GET', path: '/s/500', res: await rawHttpCall(probePort, 'GET', '/s/500') },
      { expected: 501, target: 'PROBE', method: 'GET', path: '/s/501', res: await rawHttpCall(probePort, 'GET', '/s/501') },
      { expected: 502, target: 'PROBE', method: 'GET', path: '/s/502', res: await rawHttpCall(probePort, 'GET', '/s/502') },
      { expected: 503, target: 'PROBE', method: 'GET', path: '/s/503', res: await rawHttpCall(probePort, 'GET', '/s/503') },
      { expected: 504, target: 'PROBE', method: 'GET', path: '/s/504', res: await rawHttpCall(probePort, 'GET', '/s/504') }
    ];

    for (const c of checks) {
      const noBodyCode = c.expected === 204 || c.expected === 304;
      const meta = EXPECTED_HTTP_STATUS_MATRIX.find((m) => m.status === c.expected);
      const rcceCode = c.res.body?.code || c.res.body?.error?.code || (noBodyCode ? meta.code : null);
      const rcceValid = noBodyCode
        ? true
        : Boolean(c.res.body && typeof c.res.body.success === 'boolean' && (c.res.body.code || c.res.body.error?.code) && c.res.body.requestId);
      const passed = c.res.status === c.expected && rcceValid;

      results.push({
        expectedStatus: c.expected,
        actualStatus: c.res.status,
        label: meta ? meta.label : String(c.expected),
        source: c.target,
        endpoint: `${c.method} ${c.path}`,
        rcceCode: rcceCode || 'NONE',
        requestId: c.res.headers['x-request-id'] || c.res.body?.requestId || null,
        latencyMs: c.res.latencyMs,
        passed
      });
    }

    // Clean up probe telemetry events generated by the 202/5xx verification calls
    const { query } = require('../config/database');
    await query(
      `DELETE FROM public.reliability_error_events
       WHERE error_code = 'HTTP_MATRIX_202_CHECK'
          OR message = 'Simulated unhandled fault verification probe'`
    ).catch(() => {});
  } finally {
    await new Promise((resolve) => mainServer.close(() => resolve()));
    await new Promise((resolve) => probeServer.close(() => resolve()));
  }

  const passedCount = results.filter((r) => r.passed).length;
  cachedProbeReport = {
    executedAt: new Date().toISOString(),
    totalChecks: results.length,
    passedChecks: passedCount,
    failedChecks: results.length - passedCount,
    allPassed: passedCount === results.length,
    results
  };
  return cachedProbeReport;
}

function formatHttpMatrixTable(probeReport) {
  const border = '====================================================================================';
  const lines = [
    '',
    border,
    '  GBS REQUEST HTTP/HTTPS STATUS MATRIX VERIFICATION ENGINE (200 - 504)',
    `  Executed: ${probeReport.executedAt} | Passed: ${probeReport.passedChecks}/${probeReport.totalChecks}`,
    border
  ];
  for (const r of probeReport.results) {
    const tag = r.passed ? '[PASS]' : '[FAIL]';
    lines.push(
      `  ${tag} HTTP ${String(r.actualStatus).padEnd(3, ' ')} (expected ${r.expectedStatus}) | ${String(r.rcceCode).padEnd(28, ' ')} | ${r.endpoint} (${r.latencyMs}ms)`
    );
  }
  lines.push(border);
  lines.push(`  HTTP ENGINE RESULT: ${probeReport.allPassed ? 'ALL_22_STATUS_CODES_VERIFIED' : 'FAILED_CHECKS_DETECTED'}`);
  lines.push(border);
  return lines.join('\n');
}

module.exports = {
  EXPECTED_HTTP_STATUS_MATRIX,
  runLiveHttpMatrixProbe,
  formatHttpMatrixTable
};
