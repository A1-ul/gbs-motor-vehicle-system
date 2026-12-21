import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import { apiRequest } from '../../services/api';

export default function DeveloperCrashDetailPage() {
  const { crashId } = useParams();
  const [crash, setCrash] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/dev-control/crash-reports/${crashId}`, { isDeveloper: true });
      setCrash(res.crashReport || null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [crashId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleResolve = async () => {
    setErr('');
    try {
      await apiRequest(`/dev-control/crash-reports/${crashId}/resolve`, { method: 'PATCH', isDeveloper: true, body: {} });
      setMsg('Crash report marked RESOLVED cleanly.');
      await load();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <DetailPageLayout
      title={crash ? `Crash Report — ${crash.service_name || 'Backend Service'}` : 'Crash Report Details'}
      subtitle={crash ? `Severity: ${crash.severity} • Resolved: ${String(Boolean(crash.resolved))}` : 'Runtime diagnostic crash record'}
      breadcrumbs={[
        { label: 'Developer Control Center', to: '/gbs-dev-portal' },
        { label: 'System Ops', to: '/gbs-dev-portal?tab=ops' },
        { label: 'Crash Details' }
      ]}
      fallbackTo="/gbs-dev-portal?tab=ops"
      isDeveloper={true}
      loading={loading}
      error={err}
      isEmpty={!loading && !crash}
      onRefresh={load}
      headerActions={
        crash && !crash.resolved && (
          <button onClick={handleResolve} className="gbs-btn-primary py-1.5 px-3 text-xs">
            <CheckCircle2 className="w-3.5 h-3.5" /> Mark Resolved
          </button>
        )
      }
    >
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
      {crash && (
        <div className="space-y-6 text-xs">
          <div className="gbs-panel p-5 space-y-2">
            <h2 className="text-sm font-bold text-amber-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" /> {crash.message || crash.error_message || 'Unhandled Runtime Exception'}
            </h2>
            <div className="grid sm:grid-cols-2 gap-2 font-mono text-[11px] text-slate-300">
              <div>Crash ID: <strong className="text-white">{crash.id}</strong></div>
              <div>Service: <strong className="text-sky-300">{crash.service_name || 'gbs-motor-vehicle-system'}</strong></div>
              <div>Error Code: <strong className="text-slate-200">{crash.error_code || '—'}</strong></div>
              <div>Severity: <strong className="text-amber-300">{crash.severity}</strong></div>
              <div>Status: <strong className={crash.resolved ? 'text-emerald-300' : 'text-red-300'}>{crash.resolved ? 'RESOLVED' : 'OPEN'}</strong></div>
              <div>Occurred At: <strong>{crash.created_at ? new Date(crash.created_at).toLocaleString() : '—'}</strong></div>
              <div>Resolved By: <strong>{crash.resolved_by_email || '—'}</strong></div>
            </div>
          </div>

          <div className="gbs-panel p-5 space-y-2">
            <h3 className="text-sm font-bold text-white">Stack Trace &amp; Context</h3>
            <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-rose-200 overflow-x-auto whitespace-pre-wrap">
              {crash.stack_trace || JSON.stringify(crash.context || {}, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
