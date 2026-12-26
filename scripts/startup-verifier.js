'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { config, validateEnvironment, getSafeConfigSummary } = require('../backend/src/config/env');
const { MODULE_REGISTRY } = require('../backend/src/config/constants');
const { verifyDatabaseConnection, closePool } = require('../backend/src/config/database');
const { verifyDemoDatabaseConnection } = require('../backend/src/config/demo-database');
const { verifyRedisConnection, closeRedis } = require('../backend/src/config/redis');
const { getEnvironmentStatus, resolveAppEnvironment } = require('../backend/src/config/environment');
const { evaluateWorkingSystemStatus } = require('../backend/src/monitoring/working-system.service');
const { runLiveHttpMatrixProbe } = require('../backend/src/monitoring/http-matrix.service');
const { verifyStorageSubsystems } = require('../storage/storage-manager');

const ROOT_DIR = path.resolve(__dirname, '..');

function verifySecurityPolicies() {
  const rbacPath = path.join(ROOT_DIR, 'security', 'RBAC_MATRIX.json');
  const safetyPath = path.join(ROOT_DIR, 'security', 'SAFETY_RULES_POLICY.json');
  const checks = {
    rbacMatrixLoaded: false,
    rolesCount: 0,
    safetyPolicyLoaded: false,
    strictSafetyRulesCount: 0,
    hardwareReadOnlyDefault: config.integrations.hardware.defaultMode === 'READ_ONLY'
  };

  if (fs.existsSync(rbacPath)) {
    const rbac = JSON.parse(fs.readFileSync(rbacPath, 'utf8'));
    checks.rbacMatrixLoaded = true;
    checks.rolesCount = Object.keys(rbac.roles || {}).length;
  }
  if (fs.existsSync(safetyPath)) {
    const safety = JSON.parse(fs.readFileSync(safetyPath, 'utf8'));
    checks.safetyPolicyLoaded = Boolean(safety.immutable);
    checks.strictSafetyRulesCount = Array.isArray(safety.strictSafetyRules) ? safety.strictSafetyRules.length : 0;
  }

  checks.status = checks.rbacMatrixLoaded && checks.safetyPolicyLoaded && checks.hardwareReadOnlyDefault
    ? 'VERIFIED'
    : 'FAILED';
  return checks;
}

function verifyBuildMemory() {
  const buildDir = path.join(ROOT_DIR, '.build');
  const requiredFiles = [
    'build-progress.json',
    'build-history.json',
    'build-checkpoints.json',
    'build-state.json',
    'module-status.json',
    'validation-report.json',
    'dependency-report.json',
    'architecture-report.json',
    'developer-platform-report.json',
    'developer-module-status.json',
    'developer-security-report.json',
    'requirement-traceability.json'
  ];

  const missing = requiredFiles.filter((f) => !fs.existsSync(path.join(buildDir, f)));
  return {
    status: missing.length === 0 ? 'VERIFIED' : 'INCOMPLETE',
    totalRequired: requiredFiles.length,
    present: requiredFiles.length - missing.length,
    missing
  };
}

function verifyFrontendBundle() {
  const indexHtml = path.join(ROOT_DIR, 'frontend', 'dist', 'index.html');
  return {
    built: fs.existsSync(indexHtml),
    status: fs.existsSync(indexHtml) ? 'COMPILED_READY' : 'AWAITING_PHASE_10_FRONTEND_BUILD',
    path: indexHtml
  };
}

async function runStartupVerification(options = {}) {
  const startedAt = new Date().toISOString();
  const envCheck = validateEnvironment();
  const safeConfig = getSafeConfigSummary();
  const securityPolicies = verifySecurityPolicies();
  const buildMemory = verifyBuildMemory();
  const storage = verifyStorageSubsystems();
  const frontendBundle = verifyFrontendBundle();

  const [database, demoDatabase, redis, envStatus, workingSystem, httpMatrix] = await Promise.all([
    verifyDatabaseConnection(),
    verifyDemoDatabaseConnection(),
    verifyRedisConnection(),
    getEnvironmentStatus(),
    evaluateWorkingSystemStatus(),
    runLiveHttpMatrixProbe({ useCache: true })
  ]);

  const activeModules = MODULE_REGISTRY.filter((m) => m.status === 'ACTIVE');
  const pendingModules = MODULE_REGISTRY.filter((m) => m.status !== 'ACTIVE');

  const items = [
    {
      item: '01. Environment & Secret Policy',
      status: envCheck.valid ? 'OK' : 'FAIL',
      details: `env=${config.nodeEnv} | moduleSystem=CommonJS | node=${process.version} | secretsValid=${envCheck.valid} | hardwareDefault=${config.integrations.hardware.defaultMode}`
    },
    {
      item: '02. RBAC & Immutable Safety Rules',
      status: securityPolicies.status === 'VERIFIED' ? 'OK' : 'FAIL',
      details: `roles=${securityPolicies.rolesCount} (incl. Hidden DEVELOPER) | safetyRules=${securityPolicies.strictSafetyRulesCount} | readOnlyDefault=${securityPolicies.hardwareReadOnlyDefault}`
    },
    {
      item: '03. Persistent Build Memory (.build/)',
      status: buildMemory.status === 'VERIFIED' ? 'OK' : 'FAIL',
      details: `${buildMemory.present}/${buildMemory.totalRequired} build-memory state files verified`
    },
    {
      item: '04. PostgreSQL Authoritative Database',
      status: database.status === 'CONNECTED' ? 'OK' : 'FAIL',
      details: database.status === 'CONNECTED'
        ? `db=${database.database} | ${database.version} | latency=${database.latencyMs}ms | migrationsApplied=${database.migrationsApplied}`
        : `DISCONNECTED: ${database.error}`
    },
    {
      item: '05. Redis & Background Queue Engine',
      status: redis.status === 'CONNECTED' ? 'OK' : (redis.status === 'UNCONFIGURED' ? 'WARN' : 'FAIL'),
      details: redis.status === 'CONNECTED'
        ? `version=${redis.version} | latency=${redis.latencyMs}ms | bullmqReady=${redis.bullmqReady} | queueEngine=${redis.queueBackend}`
        : (redis.status === 'UNCONFIGURED'
          ? 'status=UNCONFIGURED | queueEngine=POSTGRESQL_DURABLE_QUEUE (active) | note=REDIS_URL not provided'
          : `${redis.status}: ${redis.note || redis.error}`)
    },
    {
      item: '06. Enterprise Storage Subsystems',
      status: storage.allWritable ? 'OK' : 'FAIL',
      details: Object.entries(storage.directories).map(([k, v]) => `${k}=${v.status}`).join(' | ')
    },
    {
      item: '07. Realtime Socket.IO Namespaces',
      status: options.socketInfo && options.socketInfo.status === 'READY' ? 'OK' : 'PENDING',
      details: options.socketInfo
        ? `namespaces=${options.socketInfo.namespaces.join(', ')}`
        : 'Initialized on HTTP server boot'
    },
    {
      item: '08. UIMDES Module Registry',
      status: 'OK',
      details: `registered=${MODULE_REGISTRY.length} | active=${activeModules.length} (${activeModules.map((m) => m.id).join(',')}) | scheduledPhases2To9=${pendingModules.length}`
    },
    {
      item: '09. External Integration Adapters (Truthful Status)',
      status: 'INFO',
      details: Object.entries(safeConfig.externalIntegrations).map(([k, v]) => `${k}=${v}`).join(' | ')
    },
    {
      item: '10. Frontend Production Bundle',
      status: frontendBundle.built ? 'OK' : 'INFO',
      details: frontendBundle.status
    },
    {
      item: '11. Environment & Database Identity',
      status: envStatus.criticalMismatch ? 'FAIL' : 'OK',
      details: `appEnv=${envStatus.appEnvironment} | dbEnv=${envStatus.databaseEnvironment} | db=${envStatus.databaseName} | host#=${envStatus.hostFingerprint} | matched=${envStatus.matched} | demoDb=${demoDatabase.status === 'CONNECTED' ? `ISOLATED(${demoDatabase.database})` : demoDatabase.mode}`
    },
    {
      item: '12. Working System & HTTP Status Engine',
      status: workingSystem.overallWorkingStatus === 'VERIFIED_WORKING_MANAGEMENT_SYSTEM' ? 'OK' : 'WARN',
      details: `status=${workingSystem.overallWorkingStatus} | 12Phases=${workingSystem.twelvePhasesVerified}/${workingSystem.twelvePhasesTotal} | layers=${workingSystem.layersCount} | conditions=${workingSystem.supportedResponseConditions.length} | httpCodes=${workingSystem.liveTelemetry.catalogueCodesCount}`
    },
    {
      item: '13. Request HTTP Status Engine (200-504)',
      status: httpMatrix.allPassed ? 'OK' : 'FAIL',
      details: `passed=${httpMatrix.passedChecks}/${httpMatrix.totalChecks} | statuses=${httpMatrix.results.map((r) => r.actualStatus).join(',')}`
    }
  ];

  const criticalFailures = items.filter((i) => i.status === 'FAIL');
  const overallReady = criticalFailures.length === 0;

  const warnings = [...envCheck.warnings];
  if (redis.note) {
    warnings.push(redis.note);
  }
  if (envStatus.note && !envStatus.criticalMismatch) {
    warnings.push(envStatus.note);
  }

  return {
    startedAt,
    system: config.appName,
    company: config.companyName,
    pid: process.pid,
    overallStatus: overallReady ? 'VERIFIED_READY' : 'FAILED',
    overallReady,
    criticalFailureCount: criticalFailures.length,
    warnings,
    items,
    details: {
      config: safeConfig,
      securityPolicies,
      buildMemory,
      database,
      demoDatabase,
      redis,
      storage,
      frontendBundle,
      environment: envStatus
    }
  };
}

function getLanIpv4Addresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const ifaces of Object.values(nets)) {
    if (!Array.isArray(ifaces)) continue;
    for (const iface of ifaces) {
      if (iface && iface.family === 'IPv4' && !iface.internal && iface.address) {
        addresses.push(iface.address);
      }
    }
  }
  return [...new Set(addresses)];
}

function formatStartupBanner(report, listenInfo = null) {
  const border = '====================================================================================';
  const lines = [
    '',
    border,
    `  ${report.company}`,
    `  ${report.system}`,
    `  SERVER STARTUP VERIFICATION LOG  |  PID: ${report.pid}  |  ${report.startedAt}`,
    border
  ];

  for (const row of report.items) {
    const tag = `[${row.status.padEnd(4, ' ')}]`;
    lines.push(`  ${tag} ${row.item}`);
    lines.push(`         -> ${row.details}`);
  }

  if (listenInfo) {
    const appEnv = (report.details && report.details.environment && report.details.environment.appEnvironment)
      || resolveAppEnvironment();
    lines.push('  [OK  ] 14. HTTP & WebSocket Server Listener');
    lines.push(`         -> bound=http://${listenInfo.host}:${listenInfo.port} | environment=${appEnv}`);
    lines.push(`         -> local      = http://localhost:${listenInfo.port}        (open in this computer's browser)`);
    if (listenInfo.host === '0.0.0.0' || listenInfo.host === '::') {
      const lanIps = getLanIpv4Addresses();
      for (const ip of lanIps) {
        lines.push(`         -> lan        = http://${ip}:${listenInfo.port}        (phones/laptops on same Wi-Fi)`);
      }
    }
    if (process.env.RENDER_EXTERNAL_URL) {
      lines.push(`         -> public     = ${process.env.RENDER_EXTERNAL_URL}`);
    }
    lines.push(`         -> health     = http://localhost:${listenInfo.port}${config.apiPrefix}/health`);
    lines.push(`         -> dev-portal = http://localhost:${listenInfo.port}/gbs-dev-portal`);
  }

  if (report.warnings.length > 0) {
    lines.push('------------------------------------------------------------------------------------');
    lines.push('  TRUTHFUL CONFIGURATION NOTICES (Unconfigured external adapters are NEVER faked):');
    for (const w of report.warnings) {
      lines.push(`   * ${w}`);
    }
  }

  lines.push(border);
  lines.push(`  STARTUP STATUS: ${report.overallStatus} (${report.criticalFailureCount} critical failures)`);
  lines.push(border);
  lines.push('');

  return lines.join('\n');
}

if (require.main === module) {
  runStartupVerification()
    .then(async (report) => {
      console.log(formatStartupBanner(report));
      await closePool();
      await closeRedis();
      process.exit(report.overallReady ? 0 : 1);
    })
    .catch(async (err) => {
      console.error('Startup verification crashed:', err);
      await closePool();
      await closeRedis();
      process.exit(1);
    });
}

module.exports = {
  runStartupVerification,
  formatStartupBanner,
  verifySecurityPolicies,
  verifyBuildMemory,
  verifyFrontendBundle
};
