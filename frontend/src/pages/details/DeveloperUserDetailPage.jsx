import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { User, Building2, Shield, Activity, ArrowRight } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function DeveloperUserDetailPage() {
  const { userId } = useParams();
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/dev-control/users/${userId}`, { isDeveloper: true });
      setData(res);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  const u = data?.user;

  return (
    <DetailPageLayout
      title={u ? u.full_name : 'System User Profile Details'}
      subtitle={u ? `${u.role_code} • ${u.email}` : 'Platform-wide user identity & provenance'}
      breadcrumbs={[
        { label: 'Developer Control Center', to: '/gbs-dev-portal' },
        { label: 'Organizations', to: '/gbs-dev-portal?tab=tenants' },
        { label: u?.full_name || 'User Details' }
      ]}
      fallbackTo="/gbs-dev-portal?tab=tenants"
      isDeveloper={true}
      loading={loading}
      error={err}
      isEmpty={!loading && !u}
      onRefresh={load}
    >
      {u && (
        <div className="space-y-6 text-xs">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="gbs-panel p-4"><div className="text-slate-400">Role</div><div className="text-base font-extrabold text-sky-300 mt-1 font-mono">{u.role_code}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Account Status</div><div className="text-base font-extrabold text-emerald-300 mt-1">{u.account_status}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Approval Status</div><div className="text-base font-extrabold text-amber-300 mt-1">{u.approval_status}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Active Sessions</div><div className="text-base font-extrabold text-white mt-1">{data?.activeSessions ?? 0}</div></div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-5 space-y-2">
              <h2 className="text-sm font-bold text-white flex items-center gap-2"><User className="w-4 h-4 text-sky-400" /> Identity &amp; Provenance</h2>
              <div className="space-y-1.5 text-slate-300">
                <div>Full Name: <strong className="text-white">{u.full_name}</strong></div>
                <div>Email: <strong className="text-white">{u.email}</strong></div>
                <div>Phone: <strong className="text-white">{u.phone || '—'}</strong></div>
                <div>Certification Ref: <strong className="font-mono text-slate-200">{u.certification_ref || 'None'}</strong></div>
                <div>Last Login: <strong className="font-mono text-slate-200">{u.last_login_at ? new Date(u.last_login_at).toLocaleString() : 'Never'}</strong></div>
                <div className="pt-2 border-t border-slate-800 font-mono text-[11px] text-slate-400">
                  Source: <span className="text-slate-200">{u.record_source || 'APPLICATION'}</span> · Env: <span className="text-slate-200">{u.app_environment || 'PRODUCTION'}</span> · Created: <span className="text-slate-200">{u.created_at ? new Date(u.created_at).toLocaleString() : '—'}</span>
                </div>
              </div>
            </div>

            <div className="gbs-panel p-5 space-y-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2"><Building2 className="w-4 h-4 text-sky-400" /> Parent Organization</h2>
              <div className="space-y-1.5 text-slate-300">
                <div>Organization: <strong className="text-white">{u.tenant_name || '—'}</strong></div>
                <div>UID / Code: <strong className="font-mono text-sky-300">{u.tenant_uid || '—'} ({u.tenant_code || '—'})</strong></div>
                <div>Organization Status: <strong className="text-emerald-300">{u.tenant_status || '—'}</strong></div>
              </div>
              {u.tenant_id && (
                <div className="flex flex-wrap gap-2 pt-2">
                  <Link to={`/gbs-dev-portal/tenants/${u.tenant_id}`} state={{ from: currentUrl }} className="gbs-btn-secondary text-xs">
                    <Shield className="w-3.5 h-3.5" /> Open Organization Profile <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                  <Link to={`/gbs-dev-portal/subscriptions/${u.tenant_id}`} state={{ from: currentUrl }} className="gbs-btn-secondary text-xs">
                    Subscription &amp; Billing <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              )}
            </div>
          </div>

          <div className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm flex items-center gap-2"><Activity className="w-4 h-4 text-sky-400" /> Recent Audited Actions ({(data?.recentAuditActions || []).length})</h3>
            {(data?.recentAuditActions || []).length === 0 ? (
              <EmptyState title="No records available" description="No audit actions recorded for this system user yet." />
            ) : (
              <div className="space-y-1.5 font-mono text-[11px]">
                {data.recentAuditActions.map((a) => (
                  <div key={a.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex flex-wrap justify-between gap-2">
                    <span><strong className="text-sky-300">{a.action}</strong> • {a.entity_type} • source={a.record_source || 'APPLICATION'}</span>
                    <span className="text-slate-500">{a.created_at ? new Date(a.created_at).toLocaleString() : '—'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
