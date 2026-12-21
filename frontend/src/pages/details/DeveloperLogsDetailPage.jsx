import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { useListState } from '../../hooks/useListState';
import { apiRequest } from '../../services/api';

export default function DeveloperLogsDetailPage() {
  const { getParam, setParam, currentUrl } = useListState({ channel: '' });
  const channel = getParam('channel') || '';
  const setChannel = (val) => setParam('channel', val);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const q = channel ? `?channel=${encodeURIComponent(channel)}&limit=250` : '?limit=250';
      const res = await apiRequest(`/dev-control/logs${q}`, { isDeveloper: true });
      setLogs(res.logs || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [channel]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <DetailPageLayout
      title="5-Channel Developer Audit & Security Logs"
      subtitle={`${logs.length} immutable developer log entries`}
      breadcrumbs={[
        { label: 'Developer Control Center', to: '/gbs-dev-portal' },
        { label: 'Data Audit & Logs', to: '/gbs-dev-portal?tab=audit' },
        { label: 'Full 5-Channel Logs' }
      ]}
      fallbackTo="/gbs-dev-portal?tab=audit"
      isDeveloper={true}
      loading={loading}
      error={err}
      onRefresh={load}
      headerActions={
        <select value={channel} onChange={(e) => setChannel(e.target.value)} className="gbs-input py-1.5 text-xs w-36">
          <option value="">All Channels</option>
          <option value="AUDIT">AUDIT</option>
          <option value="SECURITY">SECURITY</option>
          <option value="DEVICE">DEVICE</option>
          <option value="SESSION">SESSION</option>
          <option value="ACTIVITY">ACTIVITY</option>
        </select>
      }
    >
      {logs.length === 0 ? (
        <EmptyState title="No records available" description="No developer logs recorded for this channel." />
      ) : (
        <div className="space-y-2 text-xs font-mono">
          {logs.map((l) => (
            <div key={l.id} className="gbs-panel p-3 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><strong className="text-sky-300">[{l.log_channel}]</strong> <strong className="text-white">{l.action}</strong> ({l.severity})</span>
                <div className="flex items-center gap-2">
                  <span className="text-slate-400">{new Date(l.created_at).toLocaleString()}</span>
                  <Link to={`/gbs-dev-portal/logs/${l.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2 text-[10px]">
                    Inspect <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              </div>
              {l.metadata && Object.keys(l.metadata).length > 0 && (
                <div className="text-[11px] text-slate-400 break-all">{JSON.stringify(l.metadata)}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </DetailPageLayout>
  );
}
