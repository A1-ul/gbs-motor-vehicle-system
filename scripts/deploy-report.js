'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { execSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(ROOT_DIR, '.build');
const DOCS_DIR = path.join(ROOT_DIR, 'docs');
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'database', 'migrations');
const ROLLBACKS_DIR = path.join(ROOT_DIR, 'database', 'rollbacks');

const SECRET_PATTERNS = [
  /postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/i,
  /BEGIN\s+(?:RSA\s+)?PRIVATE\s+KEY/i,
  /sk_(?:live|test)_[a-zA-Z0-9]{12,}/,
  /AIza[0-9A-Za-z\-_]{25,}/
];

function safeReadJson(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

function safeGit(command, fallback = 'unknown') {
  try {
    return execSync(command, { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || fallback;
  } catch (_) {
    return fallback;
  }
}

function listMigrationFiles() {
  const up = fs.existsSync(MIGRATIONS_DIR)
    ? fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d+_.*\.sql$/.test(f)).sort()
    : [];
  const down = fs.existsSync(ROLLBACKS_DIR)
    ? fs.readdirSync(ROLLBACKS_DIR).filter((f) => /^\d+_down\.sql$/.test(f)).sort()
    : [];
  return { up, down };
}

function fetchJsonOrStatus(urlString, timeoutMs = 15000) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(urlString);
      const client = parsed.protocol === 'https:' ? https : http;
      const req = client.get(
        urlString,
        { timeout: timeoutMs, headers: { 'User-Agent': 'GBS-UIMDES-Deploy-Report/1.0' } },
        (res) => {
          let body = '';
          res.on('data', (chunk) => {
            if (body.length < 250000) body += chunk.toString('utf8');
          });
          res.on('end', () => {
            let json = null;
            try {
              json = JSON.parse(body);
            } catch (_) {
              json = null;
            }
            resolve({
              ok: res.statusCode >= 200 && res.statusCode < 400,
              statusCode: res.statusCode,
              contentType: res.headers['content-type'] || '',
              json
            });
          });
        }
      );
      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, statusCode: 0, error: 'TIMEOUT' });
      });
      req.on('error', (err) => {
        resolve({ ok: false, statusCode: 0, error: err.message });
      });
    } catch (err) {
      resolve({ ok: false, statusCode: 0, error: err.message });
    }
  });
}

function assertNoSecrets(serializedText) {
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(serializedText)) {
      throw new Error(`Deployment report secret-leak guard tripped for pattern: ${pattern}`);
    }
  }
}

async function generateDeploymentReport(options = {}) {
  const generatedAt = new Date().toISOString();
  const liveUrl = options.liveUrl || process.env.DEPLOY_REPORT_LIVE_URL || '';
  const writeFiles = options.writeFiles !== false;

  const gitCommit = process.env.GITHUB_SHA || process.env.RENDER_GIT_COMMIT || safeGit('git rev-parse HEAD');
  const gitShortSha = gitCommit && gitCommit !== 'unknown' ? gitCommit.slice(0, 7) : safeGit('git rev-parse --short HEAD');
  const gitBranch = process.env.GITHUB_REF_NAME || process.env.RENDER_GIT_BRANCH || safeGit('git rev-parse --abbrev-ref HEAD', 'main');
  const gitSubject = safeGit('git log -1 --pretty=%s', 'N/A');

  const progress = safeReadJson(path.join(BUILD_DIR, 'build-progress.json'), {});
  const traceability = safeReadJson(path.join(BUILD_DIR, 'requirement-traceability.json'), {});
  const registry = safeReadJson(path.join(BUILD_DIR, 'gbs-systems-registry.json'), { systems: [] });
  const migrations = listMigrationFiles();

  let liveProbe = { checked: false, url: liveUrl || null };
  if (liveUrl) {
    const base = liveUrl.replace(/\/+$/, '');
    const [rootRes, healthRes, startupRes, manifestRes] = await Promise.all([
      fetchJsonOrStatus(`${base}/`),
      fetchJsonOrStatus(`${base}/api/v1/health`),
      fetchJsonOrStatus(`${base}/api/v1/health/startup`),
      fetchJsonOrStatus(`${base}/manifest.webmanifest`)
    ]);
    liveProbe = {
      checked: true,
      url: base,
      rootHtmlOk: rootRes.ok && rootRes.statusCode === 200,
      healthOk: healthRes.ok && healthRes.json?.status === 'HEALTHY',
      databaseStatus: healthRes.json?.services?.database || 'UNKNOWN',
      startupVerifiedReady: startupRes.ok && startupRes.json?.startupVerification?.overallReady === true,
      startupStatus: startupRes.json?.startupVerification?.overallStatus || 'UNKNOWN',
      pwaManifestOk: manifestRes.ok && manifestRes.statusCode === 200
    };
  }

  const primarySystem = (registry.systems || []).find((s) => s.managementScope === 'ACTIVE_TARGET') || null;

  const report = {
    schemaVersion: '1.0.0',
    generatedAt,
    system: {
      name: primarySystem ? primarySystem.systemName : 'GBS Motor Vehicle System (UIMDES)',
      repository: primarySystem ? primarySystem.repository : 'https://github.com/A1-ul/gbs-motor-vehicle-system',
      renderServiceName: primarySystem ? primarySystem.renderService : 'gbs-motor-vehicle-system',
      renderServiceId: primarySystem ? primarySystem.renderServiceId : 'srv-dchiillg1s2s73ert8ug',
      liveUrl: primarySystem ? primarySystem.liveUrl : 'https://gbs-motor-vehicle-system.onrender.com',
      plan: primarySystem ? primarySystem.plan : 'Render Free + Neon Free'
    },
    release: {
      commit: gitCommit,
      shortSha: gitShortSha,
      branch: gitBranch,
      commitSubject: gitSubject,
      nodeVersion: process.version,
      ciRunId: process.env.GITHUB_RUN_ID || null,
      workflow: process.env.GITHUB_WORKFLOW || 'Local / Manual'
    },
    migrations: {
      upCount: migrations.up.length,
      downCount: migrations.down.length,
      pairedRollbackComplete: migrations.up.length > 0 && migrations.up.length === migrations.down.length,
      latestMigration: migrations.up[migrations.up.length - 1] || null,
      files: migrations.up
    },
    qualityAndTraceability: {
      completedPhases: Array.isArray(progress.completedPhases) ? progress.completedPhases.length : 0,
      totalPhases: progress.totalPhases || 24,
      requirementsTotal: traceability.totalRequirements || 93,
      requirementsComplete: traceability.satisfiedCount ?? traceability.completeCount ?? 0,
      requirementsPending: traceability.pendingCount ?? 0,
      rollbackRunbookPath: 'docs/ROLLBACK.md',
      systemsRegistryPath: '.build/gbs-systems-registry.json'
    },
    liveProbe,
    registeredSystemsCount: Array.isArray(registry.systems) ? registry.systems.length : 0
  };

  const markdown = [
    '# GBS UIMDES — Automated Deployment Verification Report',
    '',
    `> Generated automatically at \`${report.generatedAt}\` by \`scripts/deploy-report.js\` (REQ-070).`,
    '',
    '## 1. Release & Service Summary',
    '',
    '| Field | Value |',
    '|---|---|',
    `| **System** | ${report.system.name} |`,
    `| **Repository** | ${report.system.repository} |`,
    `| **Render Service** | \`${report.system.renderServiceName}\` (\`${report.system.renderServiceId}\`) |`,
    `| **Live URL** | ${report.system.liveUrl} |`,
    `| **Hosting Plan** | ${report.system.plan} |`,
    `| **Git Commit** | \`${report.release.shortSha}\` on \`${report.release.branch}\` |`,
    `| **Commit Message** | ${report.release.commitSubject.replace(/\|/g, '\\|')} |`,
    `| **Runtime** | Node.js \`${report.release.nodeVersion}\` (Backend CommonJS + Frontend React/Vite ESM) |`,
    `| **CI Run ID** | ${report.release.ciRunId || 'Local generation'} |`,
    '',
    '## 2. Database Migration & Rollback Safety',
    '',
    `- **Forward Migrations:** \`${report.migrations.upCount}\` (latest: \`${report.migrations.latestMigration || 'none'}\`)`,
    `- **Paired Rollback Scripts (\`*_down.sql\`):** \`${report.migrations.downCount}\` (all paired: \`${report.migrations.pairedRollbackComplete}\`)`,
    '- **Production Safety Policy:** Additive migrations only; `DEFERRABLE INITIALLY IMMEDIATE` FKs; zero destructive schema resets.',
    `- **Documented Rollback Runbook:** \`${report.qualityAndTraceability.rollbackRunbookPath}\``,
    `- **Central GBS Systems Registry:** \`${report.qualityAndTraceability.systemsRegistryPath}\` (\`${report.registeredSystemsCount}\` systems tracked)`,
    '',
    '## 3. Requirements & Procedure Traceability',
    '',
    `- **Build Phases Completed:** \`${report.qualityAndTraceability.completedPhases} / ${report.qualityAndTraceability.totalPhases}\``,
    `- **Requirements Complete:** \`${report.qualityAndTraceability.requirementsComplete} / ${report.qualityAndTraceability.requirementsTotal}\` (Pending: \`${report.qualityAndTraceability.requirementsPending}\`)`,
    '',
    '## 4. Live Production Probe',
    '',
    report.liveProbe.checked
      ? [
          `- **Target URL:** ${report.liveProbe.url}`,
          `- **Public SPA (\`/\`):** ${report.liveProbe.rootHtmlOk ? 'PASS (HTTP 200)' : 'FAIL'}`,
          `- **API Health (\`/api/v1/health\`):** ${report.liveProbe.healthOk ? 'PASS (HEALTHY)' : 'FAIL'} (Database: \`${report.liveProbe.databaseStatus}\`)`,
          `- **Startup Verification (\`/api/v1/health/startup\`):** ${report.liveProbe.startupVerifiedReady ? 'PASS (VERIFIED_READY)' : `CHECK (${report.liveProbe.startupStatus})`}`,
          `- **PWA Manifest (\`/manifest.webmanifest\`):** ${report.liveProbe.pwaManifestOk ? 'PASS (HTTP 200)' : 'FAIL'}`
        ].join('\n')
      : '- Live HTTPS probe skipped in offline/unit mode (run with `--live-url https://gbs-motor-vehicle-system.onrender.com` to probe live production).',
    ''
  ].join('\n');

  const jsonPayload = `${JSON.stringify(report, null, 2)}\n`;
  assertNoSecrets(jsonPayload);
  assertNoSecrets(markdown);

  if (writeFiles) {
    fs.mkdirSync(DOCS_DIR, { recursive: true });
    fs.mkdirSync(BUILD_DIR, { recursive: true });
    fs.writeFileSync(path.join(DOCS_DIR, 'DEPLOYMENT_REPORT.md'), markdown, 'utf8');
    fs.writeFileSync(path.join(BUILD_DIR, 'last-deployment-report.json'), jsonPayload, 'utf8');
  }

  return { report, markdown };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const liveIdx = args.indexOf('--live-url');
  const liveUrl = liveIdx >= 0 && args[liveIdx + 1] ? args[liveIdx + 1] : process.env.DEPLOY_REPORT_LIVE_URL || '';

  generateDeploymentReport({ liveUrl, writeFiles: true })
    .then(({ report }) => {
      console.log(
        `Deployment report generated cleanly: commit=${report.release.shortSha} migrations=${report.migrations.upCount} pairedRollback=${report.migrations.pairedRollbackComplete} liveChecked=${report.liveProbe.checked}`
      );
      if (report.liveProbe.checked && (!report.liveProbe.rootHtmlOk || !report.liveProbe.healthOk || !report.liveProbe.startupVerifiedReady)) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(`Deployment report failed: ${err.message}`);
      process.exit(1);
    });
}

module.exports = {
  generateDeploymentReport,
  listMigrationFiles,
  assertNoSecrets
};
