import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Database, Download, ShieldCheck, Link2 } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import { apiRequest } from '../../services/api';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export default function MigrationJobDetailPage() {
  const { jobId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}`);
      setData(res);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    load();
  }, [load]);

  const job = data?.job || null;
  const reconciliations = data?.reconciliations || [];
  const crosswalk = data?.crosswalk || [];
  const rowLogs = data?.rowLogs || [];

  const handleDownloadPdf = async () => {
    try {
      const token = localStorage.getItem('gbs_access_token') || sessionStorage.getItem('gbs_access_token');
      const res = await fetch(`${API_BASE}/migrations/jobs/${jobId}/report.pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Unable to generate PDF certificate');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `GBS-Migration-Certificate-${job?.migration_ref_code || jobId}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <DetailPageLayout
      title={job ? `Migration Job: ${job.original_filename}` : 'Data Migration Job Details'}
      subtitle={
        job
          ? `Ref: ${job.migration_ref_code || job.id} • Target: ${job.target_entity} [${job.record_category || 'ACTIVE'}] • Stage: ${job.stage}`
          : 'Enterprise Institutional Data Migration & Continuity Record'
      }
      breadcrumbs={[
        { label: 'Admin Dashboard', to: '/dashboard/admin' },
        { label: 'Data Migration', to: '/dashboard/admin?tab=migration' },
        { label: job?.migration_ref_code || job?.original_filename || 'Job Details' }
      ]}
      fallbackTo="/dashboard/admin?tab=migration"
      loading={loading}
      error={err}
      isEmpty={!loading && !job}
      onRefresh={load}
    >
      {job && (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-slate-300">
              Pre-Migration Backup: <span className="font-mono text-emerald-300">{job.pre_migration_backup_ref || 'Not recorded'}</span> ·
              Reconciliation: <span className="font-bold text-sky-300 ml-1">{job.reconciliation_status || 'PENDING'}</span>
            </div>
            <button type="button" onClick={handleDownloadPdf} className="gbs-btn-primary py-1.5 px-3 text-xs">
              <Download className="w-3.5 h-3.5" /> Download Official Certification PDF
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="gbs-panel p-4"><div className="text-slate-400">Stage</div><div className="text-base font-extrabold text-sky-300 mt-1">{job.stage}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Progress / Retries</div><div className="text-base font-extrabold text-white mt-1">{job.progress_pct ?? 0}% ({job.retry_count ?? 0} retries)</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Imported Rows</div><div className="text-base font-extrabold text-emerald-300 mt-1">{job.imported_count ?? 0}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Failed / Skipped</div><div className="text-base font-extrabold text-red-300 mt-1">{job.failed_count ?? 0}</div></div>
          </div>

          {reconciliations.length > 0 && (
            <div className="gbs-panel p-4 space-y-2">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" /> Post-Migration Reconciliation Reports ({reconciliations.length})
              </h3>
              {reconciliations.map((r) => (
                <div key={r.id} className="p-3 rounded bg-slate-900 border border-slate-800 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sky-300">{r.report_ref_code}</span>
                    <span className="gbs-badge bg-emerald-500/20 text-emerald-300">{r.reconciliation_status}</span>
                  </div>
                  <div className="text-slate-300">
                    Source: {r.source_count} · Imported: {r.imported_count} · Financial: ${Number(r.source_financial_total || 0).toFixed(2)} vs ${Number(r.destination_financial_total || 0).toFixed(2)}
                  </div>
                  {r.institutional_signoff_at && (
                    <div className="text-emerald-300">
                      Signed Off By: {r.institutional_signoff_by} ({r.institutional_signoff_role}) at {new Date(r.institutional_signoff_at).toLocaleString()}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {crosswalk.length > 0 && (
            <div className="gbs-panel p-4 space-y-2">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <Link2 className="w-4 h-4 text-sky-400" /> Source-to-GBS ID Crosswalk ({crosswalk.length} linked records)
              </h3>
              <div className="max-h-48 overflow-y-auto space-y-1">
                {crosswalk.slice(0, 50).map((c) => (
                  <div key={c.id} className="flex justify-between font-mono text-[11px] bg-slate-900 px-2.5 py-1 rounded">
                    <span className="text-slate-300">{c.legacy_source_id}</span>
                    <span className="text-emerald-300">→ {c.gbs_record_id}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="gbs-panel p-4 space-y-2">
            <h3 className="font-bold text-white text-sm flex items-center gap-2">
              <Database className="w-4 h-4 text-sky-400" /> Field Mapping, Role Mapping &amp; Validation Output ({rowLogs.length} row logs)
            </h3>
            <pre className="p-3 rounded bg-slate-950 border border-slate-800 text-[11px] overflow-x-auto text-slate-200 max-h-96">
              {JSON.stringify({ fieldMapping: job.field_mapping, roleMapping: job.role_mapping, errors: job.errors, warnings: job.warnings }, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
