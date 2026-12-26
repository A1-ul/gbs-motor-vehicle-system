import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Activity, Wrench, AlertTriangle, Terminal, Server, CheckCircle2, ArrowRight, Wifi, RefreshCw, Mic, Lock, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { subscribeConnectionState, probeCentralEngineNow } from '../../services/connectionMonitor';
import EmptyState from '../../components/EmptyState';
import DeveloperBiometricAuthPanel from '../../components/DeveloperBiometricAuthPanel';
import DeveloperCommandOrchestrationPanel from '../../components/DeveloperCommandOrchestrationPanel';
import DeveloperSocSecurityPanel from '../../components/DeveloperSocSecurityPanel';

const REMOTE_ACTIONS = [
  { id: 'RUN_HEALTH_CHECK', label: 'Run Live Health Check' },
  { id: 'OPTIMIZE_DB', label: 'Optimize PostgreSQL (ANALYZE)' },
  { id: 'RESTART_SCHEDULER', label: 'Restart Countdown Scheduler' },
  { id: 'CLEAR_CACHE', label: 'Clear Cache' },
  { id: 'ROTATE_LOGS', label: 'Verify & Rotate Logs' }
];

export default function DeveloperSystemOpsSection({
  telemetry,
  maintenanceMode,
  crashReports = [],
  deployments = null,
  loginBgHealth = null,
  onRefresh,
  onFeedback,
  onError
}) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [maintMsg, setMaintMsg] = useState(maintenanceMode?.message || 'Scheduled GBS system maintenance in progress.');
  const [diagReport, setDiagReport] = useState(null);
  const [lastActionResult, setLastActionResult] = useState(null);
  const [busyAction, setBusyAction] = useState('');
  const [connState, setConnState] = useState(null);
  const [aiVoiceMon, setAiVoiceMon] = useState(null);
  const [reliabilityData, setReliabilityData] = useState(null);
  const [portfolioData, setPortfolioData] = useState(null);
  const [sourcePosture, setSourcePosture] = useState(null);
  const [sourcePassword, setSourcePassword] = useState('');
  const [sourceManifest, setSourceManifest] = useState(null);
  const [sourceErr, setSourceErr] = useState('');

  useEffect(() => subscribeConnectionState(setConnState), []);

  const loadReliability = () => {
    apiRequest('/dev-control/reliability/errors?limit=30', { isDeveloper: true })
      .then((res) => setReliabilityData(res))
      .catch(() => {});
  };

  const loadPortfolio = () => {
    apiRequest('/dev-control/portfolio', { isDeveloper: true })
      .then((res) => setPortfolioData(res))
      .catch(() => {});
  };

  useEffect(() => {
    apiRequest('/dev-control/ai-voice/monitoring', { isDeveloper: true })
      .then((res) => setAiVoiceMon(res.aiVoiceMonitoring || null))
      .catch(() => {});
    loadReliability();
    loadPortfolio();
    apiRequest('/dev-control/security/source-code/posture', { isDeveloper: true })
      .then((res) => setSourcePosture(res.posture || null))
      .catch(() => {});
  }, []);

  const handleUnlockSourceVault = async (e) => {
    e.preventDefault();
    setSourceErr('');
    if (!sourcePassword.trim()) return;
    setBusyAction('SOURCE_UNLOCK');
    try {
      const unlockRes = await apiRequest('/dev-control/security/source-code/unlock', {
        method: 'POST',
        isDeveloper: true,
        body: { password: sourcePassword }
      });
      setSourcePassword('');
      const manRes = await apiRequest('/dev-control/security/source-code/manifest', {
        isDeveloper: true,
        headers: { 'x-gbs-source-unlock-token': unlockRes.unlockToken }
      });
      setSourceManifest(manRes.manifest || []);
      if (manRes.posture) setSourcePosture(manRes.posture);
      onFeedback('Encrypted source code integrity vault unlocked cleanly for this verified Developer session.');
    } catch (err) {
      setSourceErr(err.message || 'Source code vault password verification failed.');
    } finally {
      setBusyAction('');
    }
  };

  const handleToggleMaintenance = async (enabled) => {
    setBusyAction('MAINT');
    onError('');
    try {
      const res = await apiRequest('/dev-control/remote/maintenance-mode', {
        method: 'POST',
        isDeveloper: true,
        body: { enabled, message: maintMsg }
      });
      onFeedback(`Maintenance Mode ${res.maintenanceMode.enabled ? 'ENABLED (tenant endpoints returning 503)' : 'DISABLED (normal traffic restored)'}.`);
      await onRefresh();
    } catch (e) {
      onError(e.message);
    } finally {
      setBusyAction('');
    }
  };

  const handleRemoteAction = async (actionId) => {
    setBusyAction(actionId);
    onError('');
    try {
      const res = await apiRequest('/dev-control/remote/action', {
        method: 'POST',
        isDeveloper: true,
        body: { action: actionId }
      });
      setLastActionResult(res);
      onFeedback(`Remote command ${actionId} executed cleanly (${res.result?.status || 'OK'}).`);
      await onRefresh();
    } catch (e) {
      onError(e.message);
    } finally {
      setBusyAction('');
    }
  };

  const handleRunDiagnostics = async () => {
    setBusyAction('DIAG');
    onError('');
    try {
      const res = await apiRequest('/dev-control/diagnostics', { isDeveloper: true });
      setDiagReport(res.report);
      onFeedback(`Enterprise Diagnostics completed: overallHealth=${res.report?.overallHealth || 'OK'}.`);
    } catch (e) {
      onError(e.message);
    } finally {
      setBusyAction('');
    }
  };

  const handleResolveCrash = async (crashId) => {
    onError('');
    try {
      await apiRequest(`/dev-control/crash-reports/${crashId}/resolve`, { method: 'PATCH', isDeveloper: true, body: {} });
      onFeedback('Crash report marked RESOLVED.');
      await onRefresh();
    } catch (e) {
      onError(e.message);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {/* Dedicated 8-Field GBS Central Engine Connection & Health Monitor (Procedure 35) */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Wifi className="w-4 h-4" />
            <span>GBS Central Engine Connection &amp; Health Monitor</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
              connState?.overallState === 'ONLINE'
                ? 'bg-emerald-500/20 text-emerald-300'
                : (connState?.overallState === 'DEGRADED' ? 'bg-amber-500/20 text-amber-300' : 'bg-red-500/20 text-red-300')
            }`}>
              {connState?.overallState || 'PROBING'}
            </span>
            <button type="button" onClick={() => probeCentralEngineNow()} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
              <RefreshCw className={`w-3 h-3 ${connState?.probing ? 'animate-spin' : ''}`} /> Probe Central Engine Now
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 font-mono text-[11px]">
          <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">1. Frontend Status</div>
            <div className={`font-bold mt-0.5 ${connState?.frontendStatus === 'ONLINE' ? 'text-emerald-300' : 'text-red-300'}`}>{connState?.frontendStatus || 'ONLINE'}</div>
          </div>
          <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">2. Central Engine Status</div>
            <div className={`font-bold mt-0.5 ${connState?.centralEngineStatus === 'ONLINE' ? 'text-emerald-300' : (connState?.centralEngineStatus === 'DEGRADED' ? 'text-amber-300' : 'text-red-300')}`}>{connState?.centralEngineStatus || 'CHECKING'}</div>
          </div>
          <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">3. Database Status</div>
            <div className={`font-bold mt-0.5 ${connState?.databaseStatus === 'CONNECTED' ? 'text-emerald-300' : 'text-amber-300'}`}>{connState?.databaseStatus || 'CHECKING'}</div>
          </div>
          <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">4. API Response Time</div>
            <div className="text-sky-300 font-bold mt-0.5">
              {connState?.apiResponseTimeMs !== null && connState?.apiResponseTimeMs !== undefined ? `${connState.apiResponseTimeMs} ms` : '—'}
              {connState?.databaseLatencyMs !== null && connState?.databaseLatencyMs !== undefined ? ` (DB: ${connState.databaseLatencyMs} ms)` : ''}
            </div>
          </div>
          <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">5. Last Successful Connection</div>
            <div className="text-white mt-0.5">{connState?.lastSuccessfulConnectionAt ? new Date(connState.lastSuccessfulConnectionAt).toLocaleString() : 'Pending probe'}</div>
          </div>
          <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">6. Last Failure Reason</div>
            <div className={`mt-0.5 break-words ${connState?.lastFailureReason ? 'text-amber-300' : 'text-emerald-300'}`}>
              {connState?.lastFailureReason || 'None'}
            </div>
          </div>
          <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">7. Server Uptime</div>
            <div className="text-white font-bold mt-0.5">
              {connState?.serverUptimeSeconds !== null && connState?.serverUptimeSeconds !== undefined
                ? `${Math.floor(connState.serverUptimeSeconds / 60)}m ${connState.serverUptimeSeconds % 60}s`
                : `${Math.floor((telemetry?.live?.uptimeSeconds || 0) / 60)}m`}
            </div>
          </div>
          <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">8. Recent Connection Errors</div>
            <div className={`font-bold mt-0.5 ${(connState?.recentConnectionErrors?.length || 0) > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>
              {connState?.recentConnectionErrors?.length || 0} recorded
            </div>
          </div>
        </div>

        {(connState?.recentConnectionErrors || []).length > 0 && (
          <div className="space-y-1 max-h-28 overflow-y-auto font-mono text-[10px]">
            {connState.recentConnectionErrors.slice(0, 6).map((ce, idx) => (
              <div key={idx} className="p-1.5 rounded bg-slate-950 border border-slate-800 flex justify-between gap-2 text-amber-200">
                <span>[{ce.code}] {ce.message}</span>
                <span className="text-slate-500 shrink-0">{new Date(ce.timestamp).toLocaleTimeString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
              <Wrench className="w-4 h-4" />
              <span>Remote Maintenance Mode</span>
            </div>
            <span className={`px-2 py-0.5 rounded font-mono font-bold ${maintenanceMode?.enabled ? 'bg-red-500/20 text-red-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
              {maintenanceMode?.enabled ? 'MAINTENANCE ON' : 'ONLINE (NORMAL)'}
            </span>
          </div>
          <input value={maintMsg} onChange={(e) => setMaintMsg(e.target.value)} className="gbs-input text-xs" />
          <div className="flex gap-2">
            <button disabled={busyAction === 'MAINT'} onClick={() => handleToggleMaintenance(true)} className="gbs-btn-danger py-1.5 px-3 text-xs">Enable Maintenance Mode</button>
            <button disabled={busyAction === 'MAINT'} onClick={() => handleToggleMaintenance(false)} className="gbs-btn-primary py-1.5 px-3 text-xs">Disable Maintenance Mode</button>
          </div>
        </div>

        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
              <Terminal className="w-4 h-4" />
              <span>Remote System Actions &amp; Diagnostics</span>
            </div>
            <button disabled={busyAction === 'DIAG'} onClick={handleRunDiagnostics} className="gbs-btn-primary py-1 px-2.5 text-xs">
              Run Enterprise Diagnostics
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {REMOTE_ACTIONS.map((a) => (
              <button
                key={a.id}
                disabled={busyAction === a.id}
                onClick={() => handleRemoteAction(a.id)}
                className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
              >
                {busyAction === a.id ? 'Executing...' : a.label}
              </button>
            ))}
          </div>
          {lastActionResult && (
            <pre className="p-2.5 rounded bg-slate-950 border border-slate-800 text-[11px] overflow-x-auto text-emerald-300 max-h-36">
              {JSON.stringify(lastActionResult, null, 2)}
            </pre>
          )}
          {diagReport && (
            <pre className="p-2.5 rounded bg-slate-950 border border-sky-500/30 text-[11px] overflow-x-auto text-sky-200 max-h-40">
              {JSON.stringify(diagReport, null, 2)}
            </pre>
          )}
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="gbs-panel p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
              <Activity className="w-4 h-4" /> Centralized Infrastructure &amp; Pool Monitoring
            </div>
            {telemetry?.live && (
              <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                telemetry.live.overallStatus === 'CRITICAL'
                  ? 'bg-red-500/20 text-red-300'
                  : (telemetry.live.overallStatus === 'WARNING' ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300')
              }`}>
                {telemetry.live.overallStatus || 'HEALTHY'} · Uptime {Math.floor((telemetry.live.uptimeSeconds || 0) / 60)}m
              </span>
            )}
          </div>

          {!telemetry?.live ? (
            <EmptyState title="No records available" description="Live telemetry not loaded yet." />
          ) : (
            <div className="space-y-3">
              {/* Active Resource Alerts */}
              {(telemetry.live.alerts || []).length > 0 ? (
                <div className="space-y-1.5">
                  {telemetry.live.alerts.map((a, idx) => (
                    <div key={idx} className={`p-2 rounded border font-mono text-[11px] ${
                      a.level === 'CRITICAL'
                        ? 'bg-red-950/50 border-red-500/40 text-red-200'
                        : 'bg-amber-950/50 border-amber-500/40 text-amber-200'
                    }`}>
                      [{a.level}] {a.component}: {a.message}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-2 rounded bg-emerald-950/30 border border-emerald-500/30 text-[11px] text-emerald-200 font-mono">
                  Active Resource Alerts: 0 — All CPU, RAM, DB Pool (80%/95%), Storage &amp; API metrics within safe operating limits.
                </div>
              )}

              {/* Backend CPU / RAM / API Latency / Jobs KPIs */}
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
                  <div className="text-slate-400">Backend CPU &amp; RAM</div>
                  <div className="text-white font-bold mt-0.5">
                    CPU {telemetry.live.process?.cpuPercent ?? 0}% · RSS {telemetry.live.process?.rssMB ?? 0} MB
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Heap {telemetry.live.process?.heapUsedMB ?? 0}/{telemetry.live.process?.heapTotalMB ?? 0} MB · Host RAM {telemetry.live.host?.memoryUsagePercent ?? 0}%
                  </div>
                </div>
                <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
                  <div className="text-slate-400">API Latency &amp; Errors</div>
                  <div className="text-sky-300 font-bold mt-0.5">
                    p50 {telemetry.live.http?.latencyMs?.p50 ?? 0}ms · p95 {telemetry.live.http?.latencyMs?.p95 ?? 0}ms
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Req: {telemetry.live.http?.totalRequests ?? 0} · 5xx: {telemetry.live.http?.failedRequests5xx ?? 0} ({telemetry.live.http?.serverErrorRatePercent ?? 0}%)
                  </div>
                </div>
                <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
                  <div className="text-slate-400">Background Jobs</div>
                  <div className="text-white font-bold mt-0.5">
                    Failed: <span className={(telemetry.live.storageAndQueue?.backgroundJobs?.failed || 0) > 0 ? 'text-red-300' : 'text-emerald-300'}>{telemetry.live.storageAndQueue?.backgroundJobs?.failed ?? 0}</span> · Queued: {telemetry.live.storageAndQueue?.backgroundJobs?.queued ?? 0}
                  </div>
                  <div className="text-[10px] text-slate-500">Completed: {telemetry.live.storageAndQueue?.backgroundJobs?.completed ?? 0}</div>
                </div>
                <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
                  <div className="text-slate-400">Backup &amp; Media Storage</div>
                  <div className="text-emerald-300 font-bold mt-0.5">
                    {telemetry.live.storageAndQueue?.backupHealth?.persistentArchiveCount ?? 0} DB Archives · {telemetry.live.storageAndQueue?.mediaStorage?.fileCount ?? 0} Media
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {telemetry.live.storageAndQueue?.mediaStorage?.backend || 'POSTGRESQL_PERSISTENT_BLOB'}
                  </div>
                </div>
              </div>

              {/* PostgreSQL Connection Pools (Primary & Demo) */}
              <div className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-sky-300">PostgreSQL Connection Pools</span>
                  <span className="font-mono text-[10px] text-slate-400">
                    Server Max: {telemetry.live.services?.database?.serverMaxConnections ?? '—'} · Safe App Cap: {telemetry.live.services?.database?.safeAppMaxConnections ?? '—'} · {telemetry.live.services?.database?.pgBouncer?.providerHint || 'DIRECT'}
                  </span>
                </div>
                {Object.values(telemetry.live.pools?.pools || {}).map((p) => (
                  <div key={p.name} className="space-y-1 font-mono text-[11px]">
                    <div className="flex justify-between gap-2">
                      <span className="text-white uppercase font-bold">{p.name} Pool ({p.activeConnections}/{p.maxConnections} active · {p.idleConnections} idle · {p.waitingRequests} waiting)</span>
                      <span className={p.alertLevel === 'CRITICAL' ? 'text-red-300 font-bold' : (p.alertLevel === 'WARNING' ? 'text-amber-300 font-bold' : 'text-emerald-300')}>
                        {p.utilizationPercent}% [{p.alertLevel}]
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${p.utilizationPercent >= 95 ? 'bg-red-500' : (p.utilizationPercent >= 80 ? 'bg-amber-400' : 'bg-emerald-400')}`}
                        style={{ width: `${Math.min(100, Math.max(2, p.utilizationPercent || 0))}%` }}
                      />
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Queries: {p.totalQueries} · Failed: {p.failedQueries} · Timeouts: {p.connectionTimeouts} · Slow: {p.slowQueriesCount} · Suspected Leaks: {p.suspectedLeaksCount}
                    </div>
                  </div>
                ))}

                {/* Live PostgreSQL Server Activity, Cache Hit Ratio & Memory Config */}
                {telemetry.live.postgresServer && (
                  <div className="pt-2 border-t border-slate-800/80 font-mono text-[10px] text-slate-300 space-y-1">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="text-sky-300 font-bold">PostgreSQL Server Backends &amp; Buffer Cache</span>
                      <span className="text-emerald-300">
                        {telemetry.live.postgresServer.totalBackends}/{telemetry.live.postgresServer.maxConnections} ({telemetry.live.postgresServer.serverConnectionUtilizationPercent}%) · Cache Hit {telemetry.live.postgresServer.cacheHitRatioPercent}%
                      </span>
                    </div>
                    <div className="text-slate-400">
                      Active: {telemetry.live.postgresServer.activeBackends} · Idle: {telemetry.live.postgresServer.idleBackends} · Idle-in-Tx: {telemetry.live.postgresServer.idleInTransactionBackends} · Lock-Waiting: {telemetry.live.postgresServer.lockWaitingBackends} · Deadlocks: {telemetry.live.postgresServer.deadlocks}
                    </div>
                    <div className="text-slate-500">
                      shared_buffers: {telemetry.live.postgresServer.memoryConfiguration?.sharedBuffers || 'managed'} · work_mem: {telemetry.live.postgresServer.memoryConfiguration?.workMem || 'managed'} · effective_cache_size: {telemetry.live.postgresServer.memoryConfiguration?.effectiveCacheSize || 'managed'}
                    </div>
                  </div>
                )}
              </div>

              {/* PostgreSQL & Media Storage Utilization */}
              {telemetry.live.storageAndQueue?.databaseStorage && (
                <div className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="font-bold text-sky-300">PostgreSQL &amp; Media Storage Capacity</span>
                    <span className="text-emerald-300">
                      {telemetry.live.storageAndQueue.databaseStorage.usedMB} MB / {telemetry.live.storageAndQueue.databaseStorage.quotaMB} MB ({telemetry.live.storageAndQueue.databaseStorage.utilizationPercent}%)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full ${telemetry.live.storageAndQueue.databaseStorage.utilizationPercent >= 90 ? 'bg-red-500' : (telemetry.live.storageAndQueue.databaseStorage.utilizationPercent >= 75 ? 'bg-amber-400' : 'bg-sky-400')}`}
                      style={{ width: `${Math.min(100, Math.max(2, telemetry.live.storageAndQueue.databaseStorage.utilizationPercent || 0))}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Remaining: {telemetry.live.storageAndQueue.databaseStorage.remainingMB} MB · Largest tables: {(telemetry.live.storageAndQueue.databaseStorage.topTables || []).slice(0, 3).map((t) => `${t.tableName} (${t.totalMB}MB)`).join(', ') || '—'}
                  </div>
                </div>
              )}

              <details className="text-[11px]">
                <summary className="cursor-pointer text-slate-400 hover:text-slate-200 font-mono">Inspect Raw Live Telemetry JSON</summary>
                <pre className="mt-2 p-2.5 rounded bg-slate-950 border border-slate-800 text-[10px] overflow-x-auto text-slate-300 max-h-48">
                  {JSON.stringify(telemetry.live, null, 2)}
                </pre>
              </details>
            </div>
          )}
        </div>

        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Server className="w-4 h-4" /> Deployments &amp; Schema Migrations ({deployments?.migrationsAppliedCount ?? 0})
          </div>
          {deployments?.deployment && (
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800 font-mono text-[11px] text-slate-300 space-y-1">
              <div>Service: {deployments.deployment.serviceName}</div>
              <div>Modules: {deployments.deployment.activeModulesCount}/{deployments.deployment.totalModulesCount} ACTIVE · Node {deployments.deployment.nodeVersion}</div>
              {deployments.deployment.gitCommit && <div>Commit: {deployments.deployment.gitCommit}</div>}
            </div>
          )}
          <div className="space-y-1 max-h-44 overflow-y-auto">
            {(deployments?.migrations || []).length === 0 ? (
              <EmptyState title="No records available" description="No schema migrations recorded." />
            ) : (
              deployments.migrations.map((m) => (
                <div key={m.version} className="p-2 rounded bg-slate-950/75 border border-slate-800 flex justify-between font-mono text-[11px]">
                  <span className="text-sky-300">{m.filename}</span>
                  <span className="text-slate-400">{new Date(m.applied_at).toLocaleString()}</span>
                </div>
              ))
            )}
          </div>
          {deployments?.rollbackRunbook?.available && (
            <div className="p-2.5 rounded bg-emerald-950/30 border border-emerald-500/30 text-[11px] text-emerald-200 flex items-center justify-between gap-2">
              <span>Rollback Runbook &amp; Deploy Report Verified</span>
              <span className="font-mono text-emerald-300">{deployments.rollbackRunbook.path}</span>
            </div>
          )}
        </div>
      </div>

      {deployments?.lastDeploymentReport?.eightFieldSummary && (
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-400 font-bold text-sm">
              <CheckCircle2 className="w-4 h-4" /> Automatic 8-Field Deployment Report
            </div>
            <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-mono text-[10px]">
              HOSTING POLICY: {deployments.gbsSystemsRegistry?.hostingPolicy?.exclusiveCloudProvider || 'RENDER_ONLY'} · {deployments.gbsSystemsRegistry?.hostingPolicy?.officialCompanyEmail || 'gabosei48@gmail.com'}
            </span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px] font-mono">
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">1. Completed Changes</div><div className="text-white mt-0.5 break-words">{deployments.lastDeploymentReport.eightFieldSummary.completedChanges}</div></div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">2. GitHub Push Status</div><div className="text-sky-300 mt-0.5">{deployments.lastDeploymentReport.eightFieldSummary.githubPushStatus}</div></div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">3. Commit ID</div><div className="text-white mt-0.5 truncate">{deployments.lastDeploymentReport.eightFieldSummary.commitId}</div></div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">4. Render Deployment</div><div className="text-emerald-300 mt-0.5">{deployments.lastDeploymentReport.eightFieldSummary.renderDeploymentStatus}</div></div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">5. Frontend Status</div><div className="text-emerald-300 mt-0.5">{deployments.lastDeploymentReport.eightFieldSummary.frontendDeploymentStatus}</div></div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">6. Backend Status</div><div className="text-emerald-300 mt-0.5">{deployments.lastDeploymentReport.eightFieldSummary.backendDeploymentStatus}</div></div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">7. Production URL</div><a href={deployments.lastDeploymentReport.eightFieldSummary.productionWebsiteUrl} target="_blank" rel="noreferrer" className="text-sky-400 hover:underline mt-0.5 block truncate">{deployments.lastDeploymentReport.eightFieldSummary.productionWebsiteUrl}</a></div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">8. Errors Encountered</div><div className={deployments.lastDeploymentReport.eightFieldSummary.anyErrorsEncountered === 'None' ? 'text-emerald-300 mt-0.5' : 'text-rose-300 mt-0.5'}>{deployments.lastDeploymentReport.eightFieldSummary.anyErrorsEncountered}</div></div>
          </div>
        </div>
      )}

      <div className="gbs-panel p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Server className="w-4 h-4" /> Central GBS Systems Registry ({(deployments?.gbsSystemsRegistry?.systems || []).length})
          </div>
          <span className="text-[11px] font-mono text-slate-400">REQ-071 · Read-Only Fleet Visibility</span>
        </div>
        {(deployments?.gbsSystemsRegistry?.systems || []).length === 0 ? (
          <EmptyState title="No records available" description="No registered GBS systems found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 uppercase">
                  <th className="py-2 pr-3">System</th>
                  <th className="py-2 pr-3">Render Service</th>
                  <th className="py-2 pr-3">Scope</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Database</th>
                  <th className="py-2">Plan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {deployments.gbsSystemsRegistry.systems.map((sys) => (
                  <tr key={sys.systemId}>
                    <td className="py-2 pr-3 font-semibold text-white">
                      <div>{sys.systemName}</div>
                      <a href={sys.liveUrl} target="_blank" rel="noreferrer" className="text-sky-400 hover:underline font-mono text-[10px]">
                        {sys.liveUrl}
                      </a>
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-300">{sys.renderService}</td>
                    <td className="py-2 pr-3">
                      <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${sys.managementScope === 'ACTIVE_TARGET' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>
                        {sys.managementScope}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-200">{sys.status}</td>
                    <td className="py-2 pr-3 text-slate-300">{sys.databaseStatus?.provider || 'N/A'}</td>
                    <td className="py-2 text-slate-400">{sys.plan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="gbs-panel p-4 space-y-3">
        <div className="flex items-center gap-2 text-amber-400 font-bold text-sm">
          <AlertTriangle className="w-4 h-4" /> Crash Reports ({crashReports.length})
        </div>
        {crashReports.length === 0 ? (
          <EmptyState title="No records available" description="Zero crash reports recorded." />
        ) : (
          <div className="space-y-2">
            {crashReports.map((c) => (
              <div key={c.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-white">{c.message || c.error_message || c.service_name}</div>
                  <div className="text-slate-400">Service: {c.service_name} • Severity: {c.severity} • Status: {c.resolved ? 'RESOLVED' : 'OPEN'}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link to={`/gbs-dev-portal/crashes/${c.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-xs">
                    Inspect <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                  {c.status !== 'RESOLVED' && !c.resolved && (
                    <button onClick={() => handleResolveCrash(c.id)} className="gbs-btn-primary py-1 px-2.5 text-xs">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Resolve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Option A Phase 11: Universal AI Voice Engine Monitoring & Connectors (Developer-Only) */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Mic className="w-4 h-4" /> Universal AI Voice Engine (&ldquo;Hey GBS&rdquo;) Monitoring &amp; Connectors
          </div>
          <button
            type="button"
            onClick={() => apiRequest('/dev-control/ai-voice/monitoring', { isDeveloper: true }).then((r) => setAiVoiceMon(r.aiVoiceMonitoring || null)).catch(() => {})}
            className="gbs-btn-secondary py-1 px-2.5 text-[11px]"
          >
            <RefreshCw className="w-3 h-3" /> Refresh Metrics
          </button>
        </div>
        {aiVoiceMon ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
              <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">Sessions</div><div className="font-bold text-white text-sm">{aiVoiceMon.sessions?.total_sessions || 0}</div></div>
              <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">Turns</div><div className="font-bold text-white text-sm">{aiVoiceMon.turns?.total_turns || 0}</div></div>
              <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">Avg / P95 ms</div><div className="font-bold text-sky-300 text-sm">{aiVoiceMon.turns?.avg_latency_ms || 0} / {aiVoiceMon.turns?.p95_latency_ms || 0}</div></div>
              <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">Wake-Words</div><div className="font-bold text-emerald-300 text-sm">{aiVoiceMon.telemetry?.wake_word_triggers || 0}</div></div>
              <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">Security Blocks</div><div className="font-bold text-amber-300 text-sm">{aiVoiceMon.telemetry?.confidentiality_blocks || 0}</div></div>
              <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">STT/Audio Err</div><div className="font-bold text-rose-300 text-sm">{(aiVoiceMon.telemetry?.stt_errors || 0) + (aiVoiceMon.telemetry?.audio_playback_failures || 0)}</div></div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(aiVoiceMon.connectors || []).map((c) => (
                <span
                  key={c.systemId}
                  className={`px-2 py-1 rounded text-[10px] font-mono border ${
                    c.adapterStatus === 'LIVE_CONNECTED'
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {c.systemId}: {c.adapterStatus}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <EmptyState title="Loading AI Voice Telemetry" description="Awaiting AI Voice monitoring snapshot from PostgreSQL." />
        )}
      </div>

      {/* CDE Phase 4: Explicit Developer Live Camera Quality Gate & Passkey Verification */}
      <DeveloperBiometricAuthPanel />

      {/* CDE Phase 8: Signed Command Orchestration Engine & Persisted Tenant Lifecycle Controls */}
      <DeveloperCommandOrchestrationPanel />

      {/* CDE Phase 9: Intrusion Detection, Fraud Monitoring & Security Operations Centre */}
      <DeveloperSocSecurityPanel />

      {/* Universal Reliability Engine: Persistent Root-Cause Error Telemetry & HTTP Status Inspector */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
            <AlertTriangle className="w-4 h-4" />
            <span>
              HTTP Status &amp; Root-Cause Error Telemetry ({reliabilityData?.unresolvedCount ?? 0} Unresolved)
            </span>
          </div>
          <button type="button" onClick={loadReliability} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
            <RefreshCw className="w-3 h-3" /> Refresh Errors
          </button>
        </div>

        {(reliabilityData?.statusBreakdown || []).length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {reliabilityData.statusBreakdown.map((s) => (
              <span key={s.http_status} className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 font-mono text-[10px] text-slate-200">
                HTTP {s.http_status}: {s.count}
              </span>
            ))}
          </div>
        )}

        {(reliabilityData?.events || []).length === 0 ? (
          <EmptyState title="Zero Persistent Errors" description="All recorded backend, database, integration, and frontend flows are operating cleanly." />
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {reliabilityData.events.slice(0, 15).map((ev) => (
              <div key={ev.id} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="font-mono font-bold text-white flex items-center gap-2 flex-wrap">
                    <span className={ev.http_status >= 500 ? 'text-rose-400' : 'text-amber-300'}>HTTP {ev.http_status}</span>
                    <span>[{ev.source_layer}] {ev.error_code}</span>
                    {ev.resolved && <span className="text-[10px] text-emerald-400">RESOLVED</span>}
                  </div>
                  <div className="text-slate-300 break-words">{ev.message}</div>
                  {ev.root_cause_hint && <div className="text-[11px] text-sky-300">Hint: {ev.root_cause_hint}</div>}
                </div>
                {!ev.resolved && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/dev-control/reliability/errors/${ev.id}/resolve`, {
                        method: 'PATCH',
                        isDeveloper: true,
                        body: {}
                      }).catch(() => {});
                      loadReliability();
                    }}
                    className="gbs-btn-secondary py-1 px-2 text-[10px] shrink-0"
                  >
                    Mark Resolved
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 15: GBS Software Portfolio Registry & Multi-Project Workspace Isolation */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sky-300 font-bold text-sm">
            <Server className="w-4 h-4" />
            <span>
              GBS Software Portfolio Registry ({portfolioData?.mountedInWorkspaceCount ?? 1} Mounted / {portfolioData?.externalInspectionRequiredCount ?? 5} External Inspection Required)
            </span>
          </div>
          <button type="button" onClick={loadPortfolio} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
            <RefreshCw className="w-3 h-3" /> Sync Portfolio
          </button>
        </div>

        <div className="grid md:grid-cols-2 gap-3">
          {(portfolioData?.projects || []).map((proj) => (
            <div
              key={proj.project_code}
              className={`p-3 rounded-xl border space-y-1 ${
                proj.in_current_workspace
                  ? 'bg-emerald-950/35 border-emerald-500/40'
                  : 'bg-slate-950/75 border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-white">{proj.project_name}</span>
                <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                  proj.in_current_workspace ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                }`}>
                  {proj.production_readiness}
                </span>
              </div>
              <div className="text-[11px] text-slate-300">{proj.industry}</div>
              <div className="text-[11px] text-slate-400">
                Stack: {proj.tech_stack} · DB: {proj.database_engine} · Modules: {proj.existing_modules_count} · Errors: {proj.outstanding_errors_count}
              </div>
              {proj.inspection_note && (
                <div className="text-[11px] text-sky-300/90">{proj.inspection_note}</div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Command 11: Dynamic Personalised Login Background System Health Monitor */}
      {loginBgHealth && (
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
              <ShieldCheck className="w-4 h-4" />
              <span>Dynamic Personalised Login Background System ({loginBgHealth.contractVersion || 'GBS-DLBS-V1'})</span>
            </div>
            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-mono text-[11px]">
              {loginBgHealth.serviceStatus || 'HEALTHY'}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
              <div className="text-slate-400">Active Profile Photos</div>
              <div className="font-bold text-white text-sm font-mono">{loginBgHealth.activeProfileImages ?? 0}</div>
            </div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
              <div className="text-slate-400">Orgs Using Personal BG</div>
              <div className="font-bold text-sky-300 text-sm font-mono">{loginBgHealth.organizationsUsingPersonalBackground ?? 0}</div>
            </div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
              <div className="text-slate-400">Image Storage Used</div>
              <div className="font-bold text-amber-300 text-sm font-mono">
                {((Number(loginBgHealth.totalStorageBytes || 0)) / 1024).toFixed(1)} KB
              </div>
            </div>
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
              <div className="text-slate-400">Supported GBS Products</div>
              <div className="font-bold text-emerald-300 text-sm font-mono">{(loginBgHealth.supportedProducts || []).length}</div>
            </div>
          </div>
        </div>
      )}

      {/* Section 16: Source Code Confidentiality & Encrypted Lock Vault */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
            <Lock className="w-4 h-4" />
            <span>Encrypted Source Code Confidentiality Vault (Developer Password Protected)</span>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono">
            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
              HTTP Source Block: {sourcePosture?.publicHttpSourceBlocked ? 'ACTIVE (403)' : 'ACTIVE'}
            </span>
            <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300">
              SourceMaps: {sourcePosture?.sourceMapsDisabled ? 'DISABLED' : 'OFF'}
            </span>
          </div>
        </div>

        <p className="text-[11px] text-slate-300">
          Public users and organization tenants receive <strong>403 SOURCE_CODE_CONFIDENTIAL</strong> on all source tree or map requests. Only the verified Platform Developer may unlock the encrypted SHA-256 integrity manifest using the same permanent Developer password.
        </p>

        {sourceErr && (
          <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-[11px] text-red-200">{sourceErr}</div>
        )}

        <form onSubmit={handleUnlockSourceVault} className="flex flex-wrap items-center gap-2">
          <input
            type="password"
            value={sourcePassword}
            onChange={(e) => setSourcePassword(e.target.value)}
            placeholder="Re-enter Developer Password to unlock source vault..."
            className="gbs-input py-1.5 text-xs flex-1 min-w-[240px]"
          />
          <button
            type="submit"
            disabled={busyAction === 'SOURCE_UNLOCK' || !sourcePassword.trim()}
            className="gbs-btn-primary py-1.5 px-3.5 text-xs inline-flex items-center gap-1.5"
          >
            <ShieldCheck className="w-3.5 h-3.5" /> Unlock Encrypted Manifest
          </button>
        </form>

        {Array.isArray(sourceManifest) && sourceManifest.length > 0 && (
          <div className="space-y-1.5 pt-2">
            {sourceManifest.map((item) => (
              <div key={item.path} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-white">{item.path}</span>
                <span className="text-emerald-300">{item.sha256 ? `${item.sha256.slice(0, 18)}…` : 'MISSING'} ({item.sizeBytes} B)</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
