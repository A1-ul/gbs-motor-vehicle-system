import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Database } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import { apiRequest } from '../../services/api';

export default function MigrationJobDetailPage() {
  const { jobId } = useParams();
  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/migrations/jobs/${jobId}`);
      setJob(res.job || null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <DetailPageLayout
      title={job ? `Migration Job: ${job.original_filename}` : 'Data Migration Job Details'}
      subtitle={job ? `Target: ${job.target_entity} • Stage: ${job.stage}` : '12-Stage Enterprise Data Migration Record'}
      breadcrumbs={[
        { label: 'Admin Dashboard', to: '/dashboard/admin' },
        { label: 'Data Migration', to: '/dashboard/admin?tab=migration' },
        { label: job?.original_filename || 'Job Details' }
      ]}
      fallbackTo="/dashboard/admin?tab=migration"
      loading={loading}
      error={err}
      isEmpty={!loading && !job}
      onRefresh={load}
    >
      {job && (
        <div className="space-y-4 text-xs">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="gbs-panel p-4"><div className="text-slate-400">Stage</div><div className="text-base font-extrabold text-sky-300 mt-1">{job.stage}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Progress</div><div className="text-base font-extrabold text-white mt-1">{job.progress_pct ?? 0}%</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Imported Rows</div><div className="text-base font-extrabold text-emerald-300 mt-1">{job.imported_count ?? 0}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Failed / Skipped</div><div className="text-base font-extrabold text-red-300 mt-1">{job.failed_count ?? 0}</div></div>
          </div>

          <div className="gbs-panel p-4 space-y-2">
            <h3 className="font-bold text-white text-sm flex items-center gap-2"><Database className="w-4 h-4 text-sky-400" /> Field Mapping &amp; Validation Output</h3>
            <pre className="p-3 rounded bg-slate-950 border border-slate-800 text-[11px] overflow-x-auto text-slate-200 max-h-96">
              {JSON.stringify({ fieldMapping: job.field_mapping, errors: job.errors, warnings: job.warnings }, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
