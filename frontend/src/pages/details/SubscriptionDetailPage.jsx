import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, Clock } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function SubscriptionDetailPage() {
  const [subInfo, setSubInfo] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [s, inv] = await Promise.all([
        apiRequest('/tenants/me/subscription'),
        apiRequest('/tenants/me/invoices').catch(() => ({ invoices: [] }))
      ]);
      setSubInfo(s);
      setInvoices(inv.invoices || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <DetailPageLayout
      title="Organization Subscription & Billing Details"
      subtitle="Server-authoritative trial/paid countdown, plan quotas & invoice history"
      breadcrumbs={[
        { label: 'Admin Dashboard', to: '/dashboard/admin' },
        { label: 'Subscription & Billing' }
      ]}
      fallbackTo="/dashboard/admin?tab=billing"
      loading={loading}
      error={err}
      isEmpty={!loading && !subInfo?.tenant}
      onRefresh={load}
    >
      {subInfo?.tenant && (
        <div className="space-y-6 text-xs">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Active Plan</div>
              <div className="text-base font-extrabold text-sky-300 mt-1">{subInfo.tenant.planName || subInfo.tenant.planCode}</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Status</div>
              <div className="text-base font-extrabold text-emerald-300 mt-1">{subInfo.tenant.status}</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Remaining Time</div>
              <div className="text-base font-extrabold text-amber-300 mt-1 flex items-center gap-1.5">
                <Clock className="w-4 h-4" />
                {subInfo.countdown?.remainingDays ?? 0}d {subInfo.countdown?.remainingHours ?? 0}h {subInfo.countdown?.remainingMinutes ?? 0}m
              </div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">User / Machine Quota</div>
              <div className="text-base font-extrabold text-white mt-1">{subInfo.tenant.maxUsers} users / {subInfo.tenant.maxMachines} machines</div>
            </div>
          </div>

          <div className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm flex items-center gap-2"><CreditCard className="w-4 h-4 text-sky-400" /> Invoices ({invoices.length})</h3>
            {invoices.length === 0 ? (
              <EmptyState title="No records available" description="No billing invoices have been generated for this organization yet." />
            ) : (
              <div className="space-y-2">
                {invoices.map((inv) => (
                  <div key={inv.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap justify-between gap-2">
                    <div>
                      <div className="font-mono font-bold text-white">{inv.invoice_number}</div>
                      <div className="text-slate-400">{inv.billing_cycle} • Status: {inv.status}</div>
                    </div>
                    <div className="font-mono font-bold text-emerald-300">${Number(inv.amount_usd || 0).toFixed(2)}</div>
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
