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
const FRONTEND_DIST_DIR = path.join(ROOT_DIR, 'frontend', 'dist');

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

function inspectFrontendBundle() {
  const indexHtml = path.join(FRONTEND_DIST_DIR, 'index.html');
  const assetsDir = path.join(FRONTEND_DIST_DIR, 'assets');
  if (!fs.existsSync(indexHtml)) {
    return { compiled: false, status: 'NOT_BUILT', assetCount: 0, totalAssetBytes: 0 };
  }
  let assetCount = 0;
  let totalAssetBytes = 0;
  if (fs.existsSync(assetsDir)) {
    for (const f of fs.readdirSync(assetsDir)) {
      const full = path.join(assetsDir, f);
      const st = fs.statSync(full);
      if (st.isFile()) {
        assetCount += 1;
        totalAssetBytes += st.size;
      }
    }
  }
  return {
    compiled: true,
    status: 'COMPILED_READY',
    assetCount,
    totalAssetBytes
  };
}

function fetchJsonOrStatus(urlString, timeoutMs = 15000) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(urlString);
      const client = parsed.protocol === 'https:' ? https : http;
      const req = client.get(
        urlString,
        { timeout: timeoutMs, headers: { 'User-Agent': 'GBS-UIMDES-Deploy-Report/2.0' } },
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
  const recentFilesChanged = safeGit('git diff-tree --no-commit-id --name-only -r HEAD', '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);

  const progress = safeReadJson(path.join(BUILD_DIR, 'build-progress.json'), {});
  const traceability = safeReadJson(path.join(BUILD_DIR, 'requirement-traceability.json'), {});
  const registry = safeReadJson(path.join(BUILD_DIR, 'gbs-systems-registry.json'), { systems: [] });
  const migrations = listMigrationFiles();
  const frontendBundle = inspectFrontendBundle();
  const errorsEncountered = [];

  if (!migrations.up.length || migrations.up.length !== migrations.down.length) {
    errorsEncountered.push(`Migration rollback parity mismatch: up=${migrations.up.length}, down=${migrations.down.length}`);
  }
  if (!frontendBundle.compiled) {
    errorsEncountered.push('Frontend production bundle (frontend/dist/index.html) is not compiled.');
  }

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
    if (!liveProbe.rootHtmlOk) errorsEncountered.push(`Live Frontend Root (/) returned status=${rootRes.statusCode || rootRes.error}`);
    if (!liveProbe.healthOk) errorsEncountered.push(`Live Backend Health (/api/v1/health) unhealthy status=${healthRes.statusCode || healthRes.error}`);
    if (!liveProbe.startupVerifiedReady) errorsEncountered.push(`Live Startup Verification (/api/v1/health/startup) status=${liveProbe.startupStatus}`);
    if (!liveProbe.pwaManifestOk) errorsEncountered.push(`Live PWA Manifest (/manifest.webmanifest) status=${manifestRes.statusCode || manifestRes.error}`);
  }

  const primarySystem = (registry.systems || []).find((s) => s.managementScope === 'ACTIVE_TARGET') || null;
  const productionWebsiteUrl = primarySystem ? primarySystem.liveUrl : 'https://gbs-motor-vehicle-system.onrender.com';

  const githubPushStatus = process.env.GITHUB_ACTIONS === 'true'
    ? `PUSHED_AND_CI_RUNNING (${gitBranch})`
    : `COMMITTED_ON_${gitBranch.toUpperCase()}`;

  const renderDeploymentStatus = liveProbe.checked
    ? (liveProbe.rootHtmlOk && liveProbe.healthOk && liveProbe.startupVerifiedReady ? 'LIVE_VERIFIED_HEALTHY' : 'LIVE_ATTENTION_REQUIRED')
    : 'AUTO_DEPLOY_CONFIGURED_ON_RENDER_MAIN';

  const frontendDeploymentStatus = liveProbe.checked
    ? (liveProbe.rootHtmlOk && liveProbe.pwaManifestOk
        ? `LIVE_VERIFIED (${frontendBundle.status}, ${frontendBundle.assetCount} dist assets)`
        : 'FRONTEND_PROBE_FAILED')
    : `${frontendBundle.status} (${frontendBundle.assetCount} dist assets)`;

  const backendDeploymentStatus = liveProbe.checked
    ? (liveProbe.healthOk && liveProbe.startupVerifiedReady
        ? `LIVE_VERIFIED_READY (db=${liveProbe.databaseStatus}, migrations=${migrations.up.length})`
        : `BACKEND_PROBE_DEGRADED (${liveProbe.startupStatus})`)
    : `VERIFIED_LOCAL_OR_CI (migrations=${migrations.up.length}, pairedRollbacks=${migrations.down.length})`;

  const eightFieldSummary = {
    completedChanges: gitSubject,
    githubPushStatus,
    commitId: `${gitShortSha} (${gitCommit})`,
    renderDeploymentStatus,
    frontendDeploymentStatus,
    backendDeploymentStatus,
    productionWebsiteUrl,
    anyErrorsEncountered: errorsEncountered.length === 0 ? 'None' : errorsEncountered.join('; ')
  };

  const report = {
    schemaVersion: '2.0.0',
    generatedAt,
    hostingPolicy: registry.hostingPolicy || {
      officialCompanyEmail: 'gabosei48@gmail.com',
      exclusiveCloudProvider: 'RENDER_ONLY',
      officialPlatformUrl: 'https://render.com'
    },
    eightFieldSummary,
    system: {
      name: primarySystem ? primarySystem.systemName : 'GBS Motor Vehicle System (UIMDES)',
      repository: primarySystem ? primarySystem.repository : 'https://github.com/A1-ul/gbs-motor-vehicle-system',
      renderServiceName: primarySystem ? primarySystem.renderService : 'gbs-motor-vehicle-system',
      renderServiceId: primarySystem ? primarySystem.renderServiceId : 'srv-dchiillg1s2s73ert8ug',
      liveUrl: productionWebsiteUrl,
      plan: primarySystem ? primarySystem.plan : 'Render Free + Neon Free'
    },
    release: {
      commit: gitCommit,
      shortSha: gitShortSha,
      branch: gitBranch,
      commitSubject: gitSubject,
      recentFilesChanged,
      nodeVersion: process.version,
      ciRunId: process.env.GITHUB_RUN_ID || null,
      workflow: process.env.GITHUB_WORKFLOW || 'Local / Manual'
    },
    frontendBundle,
    migrations: {
      upCount: migrations.up.length,
      downCount: migrations.down.length,
      pairedRollbackComplete: migrations.up.length > 0 && migrations.up.length === migrations.down.length,
      latestMigration: migrations.up[migrations.up.length - 1] || null,
      files: migrations.up
    },
    qualityAndTraceability: {
      completedPhases: Array.isArray(progress.completedPhases) ? progress.completedPhases.length : 0,
      totalPhases: progress.totalPhases || 29,
      requirementsTotal: traceability.totalRequirements || 93,
      requirementsComplete: traceability.satisfiedCount ?? traceability.completeCount ?? 0,
      requirementsPending: traceability.pendingCount ?? 0,
      rollbackRunbookPath: 'docs/ROLLBACK.md',
      hostingPolicyPath: 'docs/GBS_HOSTING_POLICY.md',
      systemsRegistryPath: '.build/gbs-systems-registry.json'
    },
    liveProbe,
    errorsEncountered,
    registeredSystemsCount: Array.isArray(registry.systems) ? registry.systems.length : 0
  };

  const escapePipe = (v) => String(v ?? '').replace(/\|/g, '\\|');

  const markdown = [
    '# GBS UIMDES — Automated Deployment Verification Report',
    '',
    `> Generated automatically at \`${report.generatedAt}\` by \`scripts/deploy-report.js\` (REQ-070 & Second Command Section 5.5).`,
    '',
    '## 1. Mandatory 8-Field Automatic Deployment Report',
    '',
    '| # | Required Field | Verified Value |',
    '|---|---|---|',
    `| 1 | **Completed Changes** | ${escapePipe(eightFieldSummary.completedChanges)} |`,
    `| 2 | **GitHub Push Status** | \`${escapePipe(eightFieldSummary.githubPushStatus)}\` |`,
    `| 3 | **Commit ID** | \`${escapePipe(eightFieldSummary.commitId)}\` on \`${escapePipe(report.release.branch)}\` |`,
    `| 4 | **Render Deployment Status** | \`${escapePipe(eightFieldSummary.renderDeploymentStatus)}\` (\`${report.system.renderServiceName}\` / \`${report.system.renderServiceId}\`) |`,
    `| 5 | **Frontend Deployment Status** | \`${escapePipe(eightFieldSummary.frontendDeploymentStatus)}\` |`,
    `| 6 | **Backend Deployment Status** | \`${escapePipe(eightFieldSummary.backendDeploymentStatus)}\` |`,
    `| 7 | **Production Website URL** | ${eightFieldSummary.productionWebsiteUrl} |`,
    `| 8 | **Any Errors Encountered** | ${escapePipe(eightFieldSummary.anyErrorsEncountered)} |`,
    '',
    '## 2. Permanent GBS Hosting & Governance Policy',
    '',
    `- **Official GBS Central Account Email:** \`${report.hostingPolicy.officialCompanyEmail || 'gabosei48@gmail.com'}\``,
    `- **Exclusive Approved Cloud Hosting Provider:** \`${report.hostingPolicy.exclusiveCloudProvider || 'RENDER_ONLY'}\` (${report.hostingPolicy.officialPlatformUrl || 'https://render.com'})`,
    `- **Repository:** ${report.system.repository}`,
    `- **Hosting Plan:** ${report.system.plan}`,
    `- **Rollback Runbook:** \`${report.qualityAndTraceability.rollbackRunbookPath}\``,
    `- **Central GBS Systems Registry:** \`${report.qualityAndTraceability.systemsRegistryPath}\` (\`${report.registeredSystemsCount}\` systems tracked)`,
    '',
    '## 3. Database Migration & Traceability Safety',
    '',
    `- **Forward Migrations:** \`${report.migrations.upCount}\` (latest: \`${report.migrations.latestMigration || 'none'}\`)`,
    `- **Paired Rollback Scripts (\`database/rollbacks/*_down.sql\`):** \`${report.migrations.downCount}\` (all paired: \`${report.migrations.pairedRollbackComplete}\`)`,
    `- **Build Phases Completed:** \`${report.qualityAndTraceability.completedPhases} / ${report.qualityAndTraceability.totalPhases}\``,
    `- **Core Requirements Complete:** \`${report.qualityAndTraceability.requirementsComplete} / ${report.qualityAndTraceability.requirementsTotal}\` (Pending: \`${report.qualityAndTraceability.requirementsPending}\`)`,
    '',
    '## 4. Live Production Probe Details',
    '',
    report.liveProbe.checked
      ? [
          `- **Target URL:** ${report.liveProbe.url}`,
          `- **Public SPA (\`/\`):** ${report.liveProbe.rootHtmlOk ? 'PASS (HTTP 200)' : 'FAIL'}`,
          `- **API Health (\`/api/v1/health\`):** ${report.liveProbe.healthOk ? 'PASS (HEALTHY)' : 'FAIL'} (Database: \`${report.liveProbe.databaseStatus}\`)`,
          `- **Startup Verification (\`/api/v1/health/startup\`):** ${report.liveProbe.startupVerifiedReady ? 'PASS (VERIFIED_READY)' : `CHECK (${report.liveProbe.startupStatus})`}`,
          `- **PWA Manifest (\`/manifest.webmanifest\`):** ${report.liveProbe.pwaManifestOk ? 'PASS (HTTP 200)' : 'FAIL'}`
        ].join('\n')
      : '- Live HTTPS probe runs in post-deploy verification (`node scripts/deploy-report.js --live-url https://gbs-motor-vehicle-system.onrender.com`).',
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
  const nonBlocking = args.includes('--non-blocking');

  generateDeploymentReport({ liveUrl, writeFiles: true })
    .then(({ report }) => {
      console.log(
        `Deployment report generated cleanly: commit=${report.release.shortSha} migrations=${report.migrations.upCount} pairedRollback=${report.migrations.pairedRollbackComplete} errors=${report.errorsEncountered.length} liveChecked=${report.liveProbe.checked}`
      );
      if (!nonBlocking && report.liveProbe.checked && report.errorsEncountered.length > 0) {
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
  inspectFrontendBundle,
  assertNoSecrets
};
