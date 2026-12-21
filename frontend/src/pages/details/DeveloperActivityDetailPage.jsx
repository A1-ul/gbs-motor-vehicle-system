import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ShieldAlert, ArrowRight } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import { apiRequest } from '../../services/api';

export default function DeveloperActivityDetailPage() {
  const { logId } = useParams();
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [log, setLog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/dev-control/logs/${logId}`, { isDeveloper: true });
      setLog(res.log || null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [logId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <DetailPageLayout
      title={log ? `[${log.log_channel}] ${log.action}` : 'System Activity Details'}
      subtitle={log ? `Severity: ${log.severity} • Recorded: ${log.created_at ? new Date(log.created_at).toLocaleString() : '—'}` : 'Immutable 5-channel developer audit entry'}
      breadcrumbs={[
        { label: 'Developer Control Center', to: '/gbs-dev-portal' },
        { label: 'Full 5-Channel Logs', to: '/gbs-dev-portal/logs' },
        { label: 'Activity Details' }
      ]}
      fallbackTo="/gbs-dev-portal/logs"
      isDeveloper={true}
      loading={loading}
      error={err}
      isEmpty={!loading && !log}
      onRefresh={load}
    >
      {log && (
        <div className="space-y-6 text-xs">
          <div className="gbs-panel p-5 space-y-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-sky-400" /> Activity Record Summary
            </h2>
            <div className="grid sm:grid-cols-2 gap-2 text-slate-300 font-mono text-[11px]">
              <div>Log ID: <strong className="text-white">{log.id}</strong></div>
              <div>Channel: <strong className="text-sky-300">{log.log_channel}</strong></div>
              <div>Action: <strong className="text-white">{log.action}</strong></div>
              <div>Severity: <strong className="text-amber-300">{log.severity}</strong></div>
              <div>Developer: <strong className="text-white">{log.developer_email || log.developer_id || 'SYSTEM'}</strong></div>
              <div>IP Address: <strong className="text-slate-200">{log.ip_address || '—'}</strong></div>
              <div>Device Fingerprint: <strong className="text-slate-200">{log.device_fingerprint || '—'}</strong></div>
              <div>Recorded At: <strong className="text-slate-200">{log.created_at ? new Date(log.created_at).toLocaleString() : '—'}</strong></div>
            </div>
            {log.target_tenant_id && (
              <div className="pt-2">
                <Link to={`/gbs-dev-portal/tenants/${log.target_tenant_id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1.5 px-3 text-xs">
                  Inspect Target Organization ({log.target_tenant_name || log.target_tenant_uid || log.target_tenant_id}) <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}
          </div>

          <div className="gbs-panel p-5 space-y-2">
            <h3 className="text-sm font-bold text-white">Structured Event Metadata (JSON)</h3>
            <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-sky-200 overflow-x-auto">
              {JSON.stringify(log.metadata || {}, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
