import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Building2, Clock, MapPin, Shield, Users, ArrowRight, CreditCard } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function DeveloperTenantDetailPage() {
  const { tenantId } = useParams();
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [detail, setDetail] = useState(null);
  const [history, setHistory] = useState([]);
  const [orgUsers, setOrgUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [d, h, u] = await Promise.all([
        apiRequest(`/dev-control/tenants/${tenantId}`, { isDeveloper: true }),
        apiRequest(`/dev-control/locations/${tenantId}/history?limit=20`, { isDeveloper: true }).catch(() => ({ history: [] })),
        apiRequest(`/dev-control/users?tenantId=${tenantId}&limit=100`, { isDeveloper: true }).catch(() => ({ users: [] }))
      ]);
      setDetail(d);
      setHistory(h.history || []);
      setOrgUsers(u.users || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    load();
  }, [load]);

  const runCmd = async (command, body = {}) => {
    setErr('');
    try {
      await apiRequest(`/dev-control/tenants/${tenantId}/commands/${command}`, { method: 'POST', isDeveloper: true, body });
      setMsg(`Executed ${command} successfully.`);
      await load();
    } catch (e) {
      setErr(e.message);
    }
  };

  const t = detail?.tenant;

  return (
    <DetailPageLayout
      title={t ? `${t.name} (${t.tenant_code})` : 'Organization Profile Details'}
      subtitle={t ? `UID: ${t.tenant_uid} • Status: ${t.status}` : 'Developer tenant record'}
      breadcrumbs={[
        { label: 'Developer Control Center', to: '/gbs-dev-portal' },
        { label: 'Organizations', to: '/gbs-dev-portal?tab=tenants' },
        { label: t?.tenant_code || 'Organization Details' }
      ]}
      fallbackTo="/gbs-dev-portal?tab=tenants"
      isDeveloper={true}
      loading={loading}
      error={err}
      isEmpty={!loading && !t}
      onRefresh={load}
      headerActions={
        t && (
          <Link to={`/gbs-dev-portal/subscriptions/${t.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1.5 px-3 text-xs">
            <CreditCard className="w-3.5 h-3.5" /> Subscription &amp; Invoices <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )
      }
    >
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}

      {t && (
        <div className="space-y-6 text-xs">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="gbs-panel p-4"><div className="text-slate-400">Status</div><div className="text-base font-extrabold text-emerald-300 mt-1">{t.status}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Registered Users</div><div className="text-base font-extrabold text-white mt-1">{detail.usage?.usersCount ?? 0}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Registered Machines</div><div className="text-base font-extrabold text-sky-300 mt-1">{detail.usage?.machinesCount ?? 0}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Countdown</div><div className="text-base font-extrabold text-amber-300 mt-1 flex items-center gap-1"><Clock className="w-4 h-4" /> {detail.countdown?.remainingDays ?? 0}d {detail.countdown?.remainingHours ?? 0}h</div></div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-5 space-y-2">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Building2 className="w-4 h-4 text-sky-400" /> Organization &amp; Provenance</h3>
              <div className="space-y-1.5 text-slate-300">
                <div>Official Email: <strong className="text-white">{t.official_email || '—'}</strong></div>
                <div>Official Phone: <strong className="text-white">{t.official_phone || '—'}</strong></div>
                <div>Location: <strong className="text-white">{[t.city, t.region, t.country].filter(Boolean).join(', ') || '—'}</strong></div>
                <div>Plan: <strong className="text-sky-300">{t.plan_name || t.plan_code || '—'}</strong></div>
                <div>Provenance Source: <strong className="font-mono text-slate-200">{t.record_source || 'LEGACY_UNCLASSIFIED'}</strong></div>
                <div>Environment: <strong className="font-mono text-slate-200">{t.app_environment || 'PRE_PROVENANCE'}</strong></div>
                <div>Created At: <strong className="font-mono">{t.created_at ? new Date(t.created_at).toLocaleString() : '—'}</strong></div>
              </div>
            </div>

            <div className="gbs-panel p-5 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Shield className="w-4 h-4 text-amber-400" /> Developer Lifecycle Commands</h3>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => runCmd('LOCK', { reason: 'Locked from Organization Detail page' })} className="gbs-btn-danger py-1.5 px-3 text-xs">Lock</button>
                <button onClick={() => runCmd('UNLOCK', { reason: 'Unlocked from Organization Detail page' })} className="gbs-btn-primary py-1.5 px-3 text-xs">Unlock</button>
                <button onClick={() => runCmd('SUSPEND', { reason: 'Suspended from Organization Detail page' })} className="gbs-btn-secondary py-1.5 px-3 text-xs">Suspend</button>
                <button onClick={() => runCmd('REACTIVATE', { reason: 'Reactivated from Organization Detail page' })} className="gbs-btn-primary py-1.5 px-3 text-xs">Reactivate</button>
                <button onClick={() => runCmd('EXTEND_TRIAL', { days: 14, reason: 'Extended from Organization Detail page' })} className="gbs-btn-secondary py-1.5 px-3 text-xs">+14d Trial</button>
                <button onClick={() => runCmd('EXTEND_SUBSCRIPTION', { days: 30, reason: 'Extended from Organization Detail page' })} className="gbs-btn-secondary py-1.5 px-3 text-xs">+30d Paid</button>
                <button onClick={() => runCmd('ARCHIVE', { reason: 'Archived from Organization Detail page' })} className="gbs-btn-secondary py-1.5 px-3 text-xs">Archive</button>
                <button onClick={() => runCmd('RESTORE', { reason: 'Restored from Organization Detail page' })} className="gbs-btn-primary py-1.5 px-3 text-xs">Restore</button>
              </div>
            </div>
          </div>

          <div className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm flex items-center gap-2"><Users className="w-4 h-4 text-sky-400" /> Organization Users ({orgUsers.length})</h3>
            {orgUsers.length === 0 ? (
              <EmptyState title="No records available" description="No users are registered under this organization yet." />
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {orgUsers.map((u) => (
                  <div key={u.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-white">{u.full_name} <span className="font-mono text-sky-300">({u.role_code})</span></div>
                      <div className="text-slate-400 font-mono text-[11px]">{u.email} • {u.account_status} • source={u.record_source || 'APPLICATION'}</div>
                    </div>
                    <Link to={`/gbs-dev-portal/users/${u.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px] shrink-0">
                      User Details <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm flex items-center gap-2"><MapPin className="w-4 h-4 text-sky-400" /> Developer-Only GPS &amp; Geofence History ({history.length})</h3>
            {history.length === 0 ? (
              <EmptyState title="No records available" description="No GPS heartbeat or geofence history events logged for this organization yet." />
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto font-mono text-[11px]">
                {history.map((h) => (
                  <div key={h.id} className="p-2 rounded bg-slate-950/75 border border-slate-800 flex justify-between gap-2">
                    <span className="text-sky-300">{h.event_type} ({Number(h.latitude).toFixed(4)}, {Number(h.longitude).toFixed(4)})</span>
                    <span className="text-slate-500">{h.recorded_at ? new Date(h.recorded_at).toLocaleString() : ''}</span>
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
