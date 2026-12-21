import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import { apiRequest } from '../../services/api';

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest('/notifications');
      setNotifications(res.notifications || []);
      setUnreadCount(res.unreadCount || 0);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleMarkRead = async (id) => {
    await apiRequest(`/notifications/${id}/read`, { method: 'PATCH', body: {} }).catch(() => {});
    load();
  };

  const handleMarkAll = async () => {
    await apiRequest('/notifications/read-all', { method: 'POST', body: {} }).catch(() => {});
    load();
  };

  return (
    <DetailPageLayout
      title="Notifications Center"
      subtitle={`${unreadCount} unread • ${notifications.length} total live database notifications`}
      breadcrumbs={[{ label: 'Dashboard' }, { label: 'Notifications' }]}
      loading={loading}
      error={err}
      isEmpty={!loading && notifications.length === 0}
      emptyTitle="No records available"
      emptyDescription="No notifications have been recorded for your account yet."
      onRefresh={load}
      headerActions={unreadCount > 0 && (
        <button type="button" onClick={handleMarkAll} className="gbs-btn-primary py-1.5 px-3 text-xs">
          <CheckCheck className="w-3.5 h-3.5" /> Mark All Read
        </button>
      )}
    >
      <div className="space-y-2.5 text-xs">
        {notifications.map((n) => (
          <div
            key={n.id}
            className={`p-4 rounded-xl border flex flex-wrap items-start justify-between gap-3 ${
              n.is_read ? 'bg-slate-950/60 border-slate-800 text-slate-300' : 'bg-sky-500/10 border-sky-500/40 text-white'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 font-bold">
                <Bell className="w-3.5 h-3.5 text-sky-400" />
                <span>{n.title}</span>
                <span className="px-2 py-0.5 rounded bg-slate-900 font-mono text-[10px] text-amber-300">{n.severity}</span>
                <span className="text-[10px] font-mono text-slate-400">{n.category}</span>
              </div>
              <p className="text-slate-300">{n.message}</p>
              <div className="text-[11px] text-slate-500 font-mono">{n.created_at ? new Date(n.created_at).toLocaleString() : '—'}</div>
            </div>
            {!n.is_read && (
              <button onClick={() => handleMarkRead(n.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                Mark Read
              </button>
            )}
          </div>
        ))}
      </div>
    </DetailPageLayout>
  );
}
