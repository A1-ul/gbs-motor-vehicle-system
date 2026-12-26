import React, { useCallback, useEffect, useState } from 'react';
import {
  Database, FolderKanban, ShieldCheck, AlertTriangle, RefreshCw, Download, PlusCircle, CheckCircle2
} from 'lucide-react';
import { apiRequest } from '../../services/api';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export default function DeveloperMigrationsSection({ tenants = [], onFeedback, onError }) {
  const [overview, setOverview] = useState(null);
  const [filterTenantId, setFilterTenantId] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [newProj, setNewProj] = useState({
    tenantId: '',
    projectName: '',
    legacySystemName: '',
    legacyDatabaseType: 'EXCEL',
    authorizedRepresentative: '',
    cutoverMode: 'PHASED_SYNC'
  });

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const qs = filterTenantId ? `?tenantId=${encodeURIComponent(filterTenantId)}` : '';
      const res = await apiRequest(`/dev-control/migrations/overview${qs}`, { isDeveloper: true });
      setOverview(res);
    } catch (e) {
      if (onError) onError(e.message);
    } finally {
      setLoading(false);
    }
  }, [filterTenantId, onError]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleInitiateProject = async (e) => {
    e.preventDefault();
    if (!newProj.tenantId) return;
    setBusy(true);
    try {
      const res = await apiRequest('/dev-control/migrations/projects', {
        method: 'POST',
        isDeveloper: true,
        body: newProj
      });
      if (onFeedback) onFeedback(`Developer initiated tenant migration project ${res.project.project_ref_code}`);
      setNewProj({ tenantId: '', projectName: '', legacySystemName: '', legacyDatabaseType: 'EXCEL', authorizedRepresentative: '', cutoverMode: 'PHASED_SYNC' });
      await loadOverview();
    } catch (e2) {
      if (onError) onError(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDevReconcile = async (tenantId, jobId) => {
    setBusy(true);
    try {
      const res = await apiRequest(`/dev-control/migrations/tenants/${tenantId}/jobs/${jobId}/reconcile`, {
        method: 'POST',
        isDeveloper: true,
        body: {}
      });
      if (onFeedback) onFeedback(`Reconciliation completed (${res.reconciliation.report_ref_code}): ${res.reconciliation.reconciliation_status}`);
      await loadOverview();
    } catch (e) {
      if (onError) onError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDevDownloadPdf = async (tenantId, jobId, refCode) => {
    try {
      const token = sessionStorage.getItem('gbs_dev_token') || localStorage.getItem('gbs_dev_token');
      const res = await fetch(`${API_BASE}/dev-control/migrations/tenants/${tenantId}/jobs/${jobId}/report.pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Unable to download migration report PDF');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `GBS-Migration-Certificate-${refCode || jobId}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      if (onError) onError(e.message);
    }
  };

  const handleResolveIssue = async (tenantId, issueId) => {
    setBusy(true);
    try {
      await apiRequest(`/dev-control/migrations/tenants/${tenantId}/issues/${issueId}`, {
        method: 'PATCH',
        isDeveloper: true,
        body: { status: 'RESOLVED', resolutionNotes: 'Resolved by GBS Developer Migration Engineering.' }
      });
      if (onFeedback) onFeedback('Post-migration issue marked RESOLVED.');
      await loadOverview();
    } catch (e) {
      if (onError) onError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const kpis = overview?.kpis || {};
  const projects = overview?.projects || [];
  const jobs = overview?.jobs || [];
  const issues = overview?.issues || [];

  return (
    <div className="space-y-5">
      {/* Header & Tenant Filter */}
      <div className="gbs-panel p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Database className="w-5 h-5 text-[#F3CB6E]" /> Cross-Tenant Institutional Data Migration Oversight
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Monitor all institutional migrations, reconciliation certificates, failed jobs &amp; post-migration issues with strict tenant isolation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="gbs-input text-xs"
            value={filterTenantId}
            onChange={(e) => setFilterTenantId(e.target.value)}
          >
            <option value="">All Tenant Organizations</option>
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>{t.name} ({t.tenant_code})</option>
            ))}
          </select>
          <button type="button" onClick={loadOverview} disabled={loading} className="gbs-btn-secondary py-1.5 px-3 text-xs">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="gbs-panel p-4">
          <div className="text-slate-400">Migration Projects</div>
          <div className="text-xl font-extrabold text-white mt-1">{kpis.total_projects ?? 0}</div>
          <div className="text-[11px] text-emerald-300">{kpis.completed_projects ?? 0} Completed</div>
        </div>
        <div className="gbs-panel p-4">
          <div className="text-slate-400">Migrated Records</div>
          <div className="text-xl font-extrabold text-sky-300 mt-1">{kpis.total_migrated_records ?? 0}</div>
          <div className="text-[11px] text-slate-400">{kpis.total_jobs ?? 0} Jobs ({kpis.failed_jobs ?? 0} Failed)</div>
        </div>
        <div className="gbs-panel p-4">
          <div className="text-slate-400">Certified Reconciliations</div>
          <div className="text-xl font-extrabold text-emerald-300 mt-1">{kpis.certified_reconciliations ?? 0}</div>
          <div className="text-[11px] text-slate-400">{kpis.total_archived_documents ?? 0} Archived Docs</div>
        </div>
        <div className="gbs-panel p-4">
          <div className="text-slate-400">Open Migration Issues</div>
          <div className="text-xl font-extrabold text-amber-300 mt-1">{kpis.open_issues ?? 0}</div>
          <div className="text-[11px] text-slate-400">Post-Cutover Register</div>
        </div>
      </div>

      {/* Developer-Assisted Project Initiation */}
      <form onSubmit={handleInitiateProject} className="gbs-panel p-5 space-y-3">
        <h4 className="text-sm font-bold text-white flex items-center gap-2">
          <PlusCircle className="w-4 h-4 text-[#F3CB6E]" /> Developer-Assisted Institutional Migration Initiation
        </h4>
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <select
            required
            className="gbs-input text-xs"
            value={newProj.tenantId}
            onChange={(e) => setNewProj({ ...newProj, tenantId: e.target.value })}
          >
            <option value="">-- Select Target Tenant * --</option>
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>{t.name} ({t.tenant_code})</option>
            ))}
          </select>
          <input
            required
            className="gbs-input text-xs"
            placeholder="Project Name *"
            value={newProj.projectName}
            onChange={(e) => setNewProj({ ...newProj, projectName: e.target.value })}
          />
          <input
            required
            className="gbs-input text-xs"
            placeholder="Legacy System Name *"
            value={newProj.legacySystemName}
            onChange={(e) => setNewProj({ ...newProj, legacySystemName: e.target.value })}
          />
          <select
            className="gbs-input text-xs"
            value={newProj.cutoverMode}
            onChange={(e) => setNewProj({ ...newProj, cutoverMode: e.target.value })}
          >
            <option value="PHASED_SYNC">Phased / Parallel Sync</option>
            <option value="ONE_TIME">One-Time Cutover</option>
          </select>
          <button type="submit" disabled={busy} className="gbs-btn-primary text-xs">
            <FolderKanban className="w-4 h-4" /> Initiate Project
          </button>
        </div>
      </form>

      {/* Projects & Jobs Grid */}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="gbs-panel p-5 space-y-3">
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-sky-400" /> Tenant Migration Projects ({projects.length})
          </h4>
          {projects.length === 0 ? (
            <p className="text-xs text-slate-400">No institutional migration projects recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {projects.map((p) => (
                <div key={p.id} className="p-3 rounded-lg bg-slate-900 border border-slate-800 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">{p.tenant_name} — {p.project_name}</span>
                    <span className="gbs-badge bg-sky-500/20 text-sky-300 text-[10px]">{p.project_status}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {p.project_ref_code} · Legacy: {p.legacy_system_name} ({p.legacy_database_type}) · Jobs: {p.jobs_count || 0} · Imported: {p.total_imported_rows || 0}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="gbs-panel p-5 space-y-3">
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" /> Cross-Tenant Migration Jobs &amp; Certificates ({jobs.length})
          </h4>
          {jobs.length === 0 ? (
            <p className="text-xs text-slate-400">No migration jobs executed across tenants yet.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {jobs.map((j) => (
                <div key={j.id} className="p-3 rounded-lg bg-slate-900 border border-slate-800 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">{j.tenant_name}: {j.original_filename}</span>
                    <span className="gbs-badge bg-sky-500/20 text-sky-300 text-[10px]">{j.stage}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {j.migration_ref_code || j.id.slice(0, 8)} · {j.source_format} → {j.target_entity} · Imported: {j.imported_count} · Reconciliation: {j.latest_reconciliation_status || j.reconciliation_status || 'PENDING'}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {['COMPLETED_VERIFIED', 'FAILED'].includes(j.stage) && (
                      <button type="button" disabled={busy} onClick={() => handleDevReconcile(j.tenant_id, j.id)} className="gbs-btn-secondary py-1 px-2 text-[11px]">
                        <ShieldCheck className="w-3 h-3" /> Verify Reconciliation
                      </button>
                    )}
                    <button type="button" onClick={() => handleDevDownloadPdf(j.tenant_id, j.id, j.migration_ref_code)} className="gbs-btn-secondary py-1 px-2 text-[11px]">
                      <Download className="w-3 h-3" /> PDF Certificate
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Post-Migration Issues Oversight */}
      {issues.length > 0 && (
        <div className="gbs-panel p-5 space-y-3">
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" /> Post-Migration Issues Across Tenants ({issues.length})
          </h4>
          <div className="space-y-2">
            {issues.map((iss) => (
              <div key={iss.id} className="p-3 rounded-lg bg-slate-900 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-white">[{iss.tenant_name}] {iss.title} ({iss.issue_ref_code})</div>
                  <div className="text-[11px] text-slate-400">{iss.description}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="gbs-badge bg-amber-500/20 text-amber-300 text-[10px]">{iss.severity} · {iss.status}</span>
                  {['OPEN', 'INVESTIGATING'].includes(iss.status) && (
                    <button type="button" disabled={busy} onClick={() => handleResolveIssue(iss.tenant_id, iss.id)} className="gbs-btn-secondary py-1 px-2 text-[11px]">
                      <CheckCircle2 className="w-3 h-3" /> Resolve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
