import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CreditCard, Clock, CheckCircle2, ExternalLink, ArrowRight } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function SubscriptionDetailPage() {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [subInfo, setSubInfo] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [plans, setPlans] = useState([]);
  const [planCode, setPlanCode] = useState('PRO_ENGINEERING');
  const [billingCycle, setBillingCycle] = useState('MONTHLY');
  const [verifyRef, setVerifyRef] = useState('');
  const [checkoutRes, setCheckoutRes] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [s, inv, pl] = await Promise.all([
        apiRequest('/tenants/me/subscription'),
        apiRequest('/tenants/me/invoices').catch(() => ({ invoices: [] })),
        apiRequest('/tenants/plans').catch(() => ({ plans: [] }))
      ]);
      setSubInfo(s);
      setInvoices(inv.invoices || []);
      setPlans(pl.plans || []);
      if (s?.tenant?.planCode) setPlanCode(s.tenant.planCode);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCheckout = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/tenants/me/checkout', {
        method: 'POST',
        body: {
          planCode,
          billingCycle,
          callbackUrl: `${window.location.origin}/dashboard/subscription`
        }
      });
      setCheckoutRes(res);
      setMsg(
        res.authorizationUrl
          ? `Paystack checkout initialized (Reference: ${res.reference}). Click Open Paystack Checkout below to complete payment.`
          : res.message || `Invoice ${res.invoice?.invoice_number} created (${res.gatewayStatus}).`
      );
      await load();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleVerifyPaystack = async (e) => {
    e.preventDefault();
    if (!verifyRef.trim()) return;
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/tenants/me/payments/verify', {
        method: 'POST',
        body: { reference: verifyRef.trim() }
      });
      setMsg(`PAYMENT_SUCCESSFUL! Official Receipt: ${res.receiptNumber} • Subscription Status: ${res.subscriptionStatus}`);
      setVerifyRef('');
      await load();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  return (
    <DetailPageLayout
      title="Organization Subscription & Paystack Billing"
      subtitle="Server-authoritative trial/paid countdown, Paystack checkout, verified receipts & invoice history"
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
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2"><CheckCircle2 className="w-4 h-4 shrink-0" /><span>{msg}</span></div>}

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

          {/* Paystack Checkout & Verification */}
          <div className="grid lg:grid-cols-2 gap-6">
            <form onSubmit={handleCheckout} className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><CreditCard className="w-4 h-4 text-sky-400" /> Paystack Subscription Checkout</h3>
              <div className="grid sm:grid-cols-2 gap-2">
                <div>
                  <label className="gbs-label">Plan Tier</label>
                  <select value={planCode} onChange={(e) => setPlanCode(e.target.value)} className="gbs-input">
                    {plans.length === 0 ? <option value="PRO_ENGINEERING">PRO_ENGINEERING</option> : plans.map((p) => (
                      <option key={p.id} value={p.plan_code}>{p.plan_name} (${p.monthly_price_usd}/mo)</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="gbs-label">Billing Cycle</label>
                  <select value={billingCycle} onChange={(e) => setBillingCycle(e.target.value)} className="gbs-input">
                    <option value="MONTHLY">Monthly</option>
                    <option value="ANNUAL">Annual</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="gbs-btn-primary text-xs">Initialize Paystack Checkout</button>
                {checkoutRes?.authorizationUrl && (
                  <a href={checkoutRes.authorizationUrl} target="_blank" rel="noreferrer" className="gbs-btn-secondary text-xs border-emerald-500/40 text-emerald-300">
                    Open Paystack Payment Page <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </form>

            <form onSubmit={handleVerifyPaystack} className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm">Verify Completed Paystack Reference</h3>
              <p className="text-slate-400">Returned from Paystack? Enter your transaction reference to confirm payment, issue your receipt, and activate your paid cycle immediately.</p>
              <div className="flex gap-2">
                <input value={verifyRef} onChange={(e) => setVerifyRef(e.target.value)} placeholder="e.g., GBS-PS-..." className="gbs-input font-mono" />
                <button type="submit" className="gbs-btn-primary text-xs shrink-0">Verify Payment</button>
              </div>
            </form>
          </div>

          <div className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm flex items-center gap-2"><CreditCard className="w-4 h-4 text-sky-400" /> Invoices &amp; Official Receipts ({invoices.length})</h3>
            {invoices.length === 0 ? (
              <EmptyState title="No records available" description="No billing invoices have been generated for this organization yet." />
            ) : (
              <div className="space-y-2">
                {invoices.map((inv) => (
                  <div key={inv.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap justify-between gap-2">
                    <div>
                      <div className="font-mono font-bold text-white">
                        {inv.invoice_number}
                        {inv.receipt_number && <span className="ml-2 text-emerald-300">• Receipt: {inv.receipt_number}</span>}
                      </div>
                      <div className="text-slate-400">
                        Provider: {inv.payment_provider || 'paystack'} • Status: <strong className={inv.status === 'PAID' ? 'text-emerald-300' : 'text-amber-300'}>{inv.status === 'PAID' ? 'PAID (PAYMENT_SUCCESSFUL)' : inv.status}</strong>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        Source: {inv.record_source || 'APPLICATION'} • Env: {inv.app_environment || 'PRODUCTION'} • Created: {inv.created_at ? new Date(inv.created_at).toLocaleString() : '—'}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="font-mono font-bold text-emerald-300">${Number(inv.amount_usd || 0).toFixed(2)}</div>
                      <Link to={`/dashboard/invoices/${inv.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                        View Receipt <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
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
