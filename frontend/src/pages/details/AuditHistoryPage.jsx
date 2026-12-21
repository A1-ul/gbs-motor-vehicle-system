import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Search } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function AuditHistoryPage() {
  const [logs, setLogs] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest('/audit');
      setLogs(res.auditLogs || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = logs.filter((l) => {
    const q = search.trim().toLowerCase();
    return !q || [l.action, l.entity_type, l.actor_role].some((v) => String(v || '').toLowerCase().includes(q));
  });

  return (
    <DetailPageLayout
      title="Organization Immutable Audit Trail"
      subtitle={`${filtered.length} recorded audit events from PostgreSQL`}
      breadcrumbs={[
        { label: 'Admin Dashboard', to: '/dashboard/admin' },
        { label: 'Audit History' }
      ]}
      fallbackTo="/dashboard/admin?tab=billing"
      loading={loading}
      error={err}
      onRefresh={load}
    >
      <div className="gbs-panel p-4 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <ShieldCheck className="w-4 h-4" /> Complete Audit Trail
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter action, entity, role..." className="gbs-input pl-8 py-1.5 text-xs w-64" />
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState title="No records available" description="No audit log entries match the current filter." />
        ) : (
          <div className="space-y-2">
            {filtered.map((a) => (
              <div key={a.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1 font-mono">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sky-300 font-bold">{a.action}</span>
                    <span className="text-slate-400"> • {a.entity_type} • actor: {a.actor_role || a.actor_type}</span>
                  </div>
                  <span className="text-slate-500 text-[11px]">{a.created_at ? new Date(a.created_at).toLocaleString() : '—'}</span>
                </div>
                <div className="text-[10px] text-slate-500 flex flex-wrap gap-3">
                  <span>Source: <span className="text-slate-300">{a.record_source || 'APPLICATION'}</span></span>
                  <span>Env: <span className="text-slate-300">{a.app_environment || 'PRODUCTION'}</span></span>
                  {a.entity_id && <span>Entity ID: <span className="text-slate-300">{a.entity_id}</span></span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </DetailPageLayout>
  );
}
