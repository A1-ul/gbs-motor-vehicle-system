import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { CreditCard, Clock, CalendarPlus, ArrowRight, History } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function DeveloperSubscriptionDetailPage() {
  const { tenantId } = useParams();
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/dev-control/subscriptions/${tenantId}`, { isDeveloper: true });
      setData(res);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    load();
  }, [load]);

  const runCmd = async (command, body) => {
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/dev-control/tenants/${tenantId}/commands/${command}`, { method: 'POST', isDeveloper: true, body });
      setMsg(`Executed ${command} cleanly.`);
      await load();
    } catch (e) {
      setErr(e.message);
    }
  };

  const t = data?.tenant;
  const invoices = data?.invoices || [];
  const history = data?.history || [];

  return (
    <DetailPageLayout
      title={t ? `Subscription — ${t.name}` : 'Subscription Details'}
      subtitle={t ? `${t.tenant_uid} • Plan: ${t.plan_name || t.plan_code || '—'} • Status: ${t.subscription_status || t.status}` : 'Developer subscription & billing console'}
      breadcrumbs={[
        { label: 'Developer Control Center', to: '/gbs-dev-portal' },
        { label: 'Countdowns & Revenue', to: '/gbs-dev-portal?tab=countdowns' },
        { label: t?.tenant_code || 'Subscription Details' }
      ]}
      fallbackTo="/gbs-dev-portal?tab=countdowns"
      isDeveloper={true}
      loading={loading}
      error={err}
      isEmpty={!loading && !t}
      onRefresh={load}
      headerActions={
        t && (
          <Link to={`/gbs-dev-portal/tenants/${t.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1.5 px-3 text-xs">
            Organization Profile <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )
      }
    >
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}

      {t && (
        <div className="space-y-6 text-xs">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="gbs-panel p-4"><div className="text-slate-400">Plan Tier</div><div className="text-base font-extrabold text-sky-300 mt-1">{t.plan_name || t.plan_code || '—'}</div></div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Subscription Status</div><div className="text-base font-extrabold text-emerald-300 mt-1">{t.subscription_status || t.status}</div></div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Server Countdown</div>
              <div className="text-base font-extrabold text-amber-300 mt-1 flex items-center gap-1">
                <Clock className="w-4 h-4" /> {data?.countdown?.formatted || `${data?.countdown?.remainingDays ?? 0}d ${data?.countdown?.remainingHours ?? 0}h`}
              </div>
            </div>
            <div className="gbs-panel p-4"><div className="text-slate-400">Quotas</div><div className="text-base font-extrabold text-white mt-1">{t.max_users ?? '—'} users / {t.max_machines ?? '—'} machines</div></div>
          </div>

          <div className="gbs-panel p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><CalendarPlus className="w-4 h-4 text-sky-400" /> Subscription Lifecycle Commands</h3>
              <span className="font-mono text-[11px] text-slate-400">
                Source: {t.sub_record_source || t.record_source || 'APPLICATION'} · Env: {t.sub_app_environment || t.app_environment || 'PRODUCTION'}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => runCmd('EXTEND_TRIAL', { days: 14, reason: 'Developer subscription detail +14d trial extension' })} className="gbs-btn-secondary py-1.5 px-3 text-xs">+14 Days Trial</button>
              <button onClick={() => runCmd('EXTEND_SUBSCRIPTION', { days: 30, reason: 'Developer subscription detail +30d paid extension' })} className="gbs-btn-primary py-1.5 px-3 text-xs">+30 Days Paid Cycle</button>
              <button onClick={() => runCmd('EXTEND_SUBSCRIPTION', { days: 365, reason: 'Developer subscription detail annual activation' })} className="gbs-btn-primary py-1.5 px-3 text-xs">+365 Days Annual</button>
              <button onClick={() => runCmd('SUSPEND', { reason: 'Suspended from Subscription Detail page' })} className="gbs-btn-danger py-1.5 px-3 text-xs">Suspend</button>
              <button onClick={() => runCmd('REACTIVATE', { reason: 'Reactivated from Subscription Detail page' })} className="gbs-btn-secondary py-1.5 px-3 text-xs">Reactivate</button>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><CreditCard className="w-4 h-4 text-sky-400" /> Organization Invoices &amp; Receipts ({invoices.length})</h3>
              {invoices.length === 0 ? (
                <EmptyState title="No records available" description="No billing invoices recorded for this organization yet." />
              ) : (
                <div className="space-y-2">
                  {invoices.map((inv) => (
                    <div key={inv.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                      <div className="flex justify-between gap-2 font-mono">
                        <span className="font-bold text-white">{inv.invoice_number}</span>
                        <span className="font-bold text-emerald-300">${Number(inv.amount_usd || 0).toFixed(2)}</span>
                      </div>
                      <div className="text-slate-400">
                        Status: <strong className={inv.status === 'PAID' ? 'text-emerald-300' : 'text-amber-300'}>{inv.status}</strong>
                        {inv.receipt_number && <span className="ml-2 text-sky-300">Receipt: {inv.receipt_number}</span>}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        Provider: {inv.payment_provider || 'paystack'} · Source: {inv.record_source || 'APPLICATION'} · Created: {inv.created_at ? new Date(inv.created_at).toLocaleString() : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><History className="w-4 h-4 text-sky-400" /> Subscription State History ({history.length})</h3>
              {history.length === 0 ? (
                <EmptyState title="No records available" description="No subscription transition history entries recorded yet." />
              ) : (
                <div className="space-y-1.5 font-mono text-[11px] max-h-72 overflow-y-auto">
                  {history.map((h) => (
                    <div key={h.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 space-y-0.5">
                      <div className="flex justify-between gap-2">
                        <span className="text-sky-300 font-bold">{h.event_type || `${h.previous_status} -> ${h.new_status}`}</span>
                        <span className="text-slate-500">{h.created_at ? new Date(h.created_at).toLocaleString() : '—'}</span>
                      </div>
                      {h.reason && <div className="text-slate-400">{h.reason}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
