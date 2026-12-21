import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Activity, Wrench, AlertTriangle, Terminal, Server, CheckCircle2, ArrowRight } from 'lucide-react';
import { apiRequest } from '../../services/api';
import EmptyState from '../../components/EmptyState';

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
        <div className="gbs-panel p-4 space-y-2">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Activity className="w-4 h-4" /> Live Host, Database &amp; Queue Telemetry
          </div>
          {telemetry?.live ? (
            <pre className="p-3 rounded bg-slate-950 border border-slate-800 text-[11px] overflow-x-auto text-slate-300 max-h-64">
              {JSON.stringify(telemetry.live, null, 2)}
            </pre>
          ) : (
            <EmptyState title="No records available" description="Live telemetry not loaded yet." />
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
            <div className="p-2.5 rounded bg-slate-950/75 border border-slate-800"><div className="text-slate-400">1. Completed Changes</div><div className="text-white mt-0.5 truncate" title={deployments.lastDeploymentReport.eightFieldSummary.completedChanges}>{deployments.lastDeploymentReport.eightFieldSummary.completedChanges}</div></div>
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
    </div>
  );
}
