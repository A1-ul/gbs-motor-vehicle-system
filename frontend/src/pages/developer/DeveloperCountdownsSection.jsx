import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Clock, Play, BarChart3, ArrowRight } from 'lucide-react';
import { apiRequest } from '../../services/api';
import EmptyState from '../../components/EmptyState';

export default function DeveloperCountdownsSection({ countdowns = [], analytics = null, onRefresh, onFeedback, onError }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [sweeping, setSweeping] = useState(false);

  const handleSweep = async () => {
    setSweeping(true);
    onError('');
    try {
      const res = await apiRequest('/dev-control/countdowns/sweep', { method: 'POST', isDeveloper: true, body: {} });
      onFeedback(`Countdown sweep completed: evaluated ${res.evaluatedCount} subscriptions, executed ${res.actionsCount} status/warning actions.`);
      await onRefresh();
    } catch (e) {
      onError(e.message);
    } finally {
      setSweeping(false);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Clock className="w-4 h-4" />
            <span>Backend-Authoritative Tenant Countdowns ({countdowns.length})</span>
          </div>
          <button onClick={handleSweep} disabled={sweeping} className="gbs-btn-primary py-1.5 px-3 text-xs">
            <Play className="w-3.5 h-3.5" /> {sweeping ? 'Running Sweep...' : 'Run Expiration Sweep Now'}
          </button>
        </div>

        {countdowns.length === 0 ? (
          <EmptyState
            title="No records available"
            description="No active trial or paid tenant countdowns exist yet."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">Organization</th>
                  <th className="py-2 pr-3">Plan</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Remaining</th>
                  <th className="py-2 pr-3">Last Activity</th>
                  <th className="py-2 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {countdowns.map((c) => (
                  <tr key={c.tenantId}>
                    <td className="py-2 pr-3 font-semibold text-white">{c.tenantName} <span className="font-mono text-slate-400">({c.tenantUid})</span></td>
                    <td className="py-2 pr-3 text-sky-300">{c.planName}</td>
                    <td className="py-2 pr-3 font-mono text-emerald-300">{c.subscriptionStatus}</td>
                    <td className="py-2 pr-3 font-mono text-amber-300">{c.countdown?.formatted || '—'}</td>
                    <td className="py-2 pr-3 text-slate-400">{c.lastActivity ? new Date(c.lastActivity).toLocaleString() : '—'}</td>
                    <td className="py-2 text-right">
                      <Link
                        to={`/gbs-dev-portal/subscriptions/${c.tenantId}`}
                        state={{ from: currentUrl }}
                        className="gbs-btn-secondary py-1 px-2 text-[11px] inline-flex items-center gap-1"
                      >
                        View Subscription <ArrowRight className="w-3 h-3" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="gbs-panel p-4 space-y-3">
        <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
          <BarChart3 className="w-4 h-4" />
          <span>Live SaaS Revenue &amp; Plan Analytics (PostgreSQL)</span>
        </div>
        {!analytics?.revenueByPlan || analytics.revenueByPlan.length === 0 ? (
          <EmptyState title="No records available" description="No subscription plan analytics records found." />
        ) : (
          <div className="grid sm:grid-cols-3 gap-3">
            {analytics.revenueByPlan.map((p) => (
              <div key={p.plan_code} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                <div className="font-bold text-white">{p.plan_name}</div>
                <div className="text-slate-400 font-mono">{p.plan_code}</div>
                <div className="text-emerald-300 font-extrabold text-base">
                  ${Number(p.paid_revenue_usd || 0).toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-400">Subscriptions: {p.subscription_count ?? 0}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
