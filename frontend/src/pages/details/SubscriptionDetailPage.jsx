import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  CreditCard,
  Clock,
  CheckCircle2,
  ExternalLink,
  ArrowRight,
  Lock,
  Layers,
  PlusCircle,
  Infinity as InfinityIcon
} from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import PaymentCommandHubPanel from '../../components/PaymentCommandHubPanel';
import { apiRequest } from '../../services/api';

const RENEWAL_OPTIONS = [
  { code: '4_MONTHS', label: '4 Months Renewal', sub: '120 Days Active Access', priceKey: 'fourMonthUsd' },
  { code: '8_MONTHS', label: '8 Months Renewal', sub: '240 Days Active Access', priceKey: 'eightMonthUsd' },
  { code: '12_MONTHS', label: '12 Months Renewal', sub: '365 Days Active Access', priceKey: 'twelveMonthUsd' },
  { code: 'LIFETIME', label: 'Lifetime Subscription', sub: 'Permanent — Never Expires', priceKey: 'lifetimeUsd' }
];

export default function SubscriptionDetailPage() {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [subInfo, setSubInfo] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [plans, setPlans] = useState([]);
  const [planCode, setPlanCode] = useState('PRO_ENGINEERING');
  const [billingCycle, setBillingCycle] = useState('4_MONTHS');
  const [verifyRef, setVerifyRef] = useState('');
  const [checkoutRes, setCheckoutRes] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Multi-Product Expansion for Existing Verified Institution
  const [myProducts, setMyProducts] = useState({ productConnections: [], applications: [] });
  const [allGbsProducts, setAllGbsProducts] = useState([]);
  const [addProductCode, setAddProductCode] = useState('');
  const [addProdResult, setAddProdResult] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [s, inv, pl, myP, gbsP] = await Promise.all([
        apiRequest('/tenants/me/subscription'),
        apiRequest('/tenants/me/invoices').catch(() => ({ invoices: [] })),
        apiRequest('/tenants/plans').catch(() => ({ plans: [] })),
        apiRequest('/onboarding/institutions/my-products').catch(() => ({ productConnections: [], applications: [] })),
        apiRequest('/onboarding/products').catch(() => ({ products: [] }))
      ]);
      setSubInfo(s);
      setInvoices(inv.invoices || []);
      setPlans(pl.plans || []);
      setMyProducts(myP || { productConnections: [], applications: [] });
      setAllGbsProducts(gbsP.products || []);
      if (s?.tenant?.planCode) setPlanCode(s.tenant.planCode);
      if (gbsP.products?.length > 0 && !addProductCode) {
        setAddProductCode(gbsP.products[0].product_code);
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [addProductCode]);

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

  const handleRequestAdditionalProduct = async (e) => {
    e.preventDefault();
    if (!addProductCode) return;
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/onboarding/institutions/additional-product', {
        method: 'POST',
        body: {
          productCode: addProductCode,
          selectedBillingCycle: billingCycle
        }
      });
      setAddProdResult(res);
      setMsg(
        `Additional GBS Product request created (${res.referenceNumber}) reusing your verified institutional profile! Open the Onboarding Tracker with your reference & token to finish product-specific details.`
      );
      await load();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const isLockedExpired = Boolean(subInfo?.tenant?.isLocked || ['TRIAL_EXPIRED', 'LOCKED'].includes(subInfo?.tenant?.status));
  const isLifetime = Boolean(subInfo?.tenant?.isLifetime || subInfo?.countdown?.isLifetime);
  const selectedPlanObj = plans.find((p) => p.plan_code === planCode);

  const getRenewalPrice = (opt) => {
    if (selectedPlanObj) {
      if (opt.code === '4_MONTHS') return Number(selectedPlanObj.four_month_price_usd || 0);
      if (opt.code === '8_MONTHS') return Number(selectedPlanObj.eight_month_price_usd || 0);
      if (opt.code === '12_MONTHS') return Number(selectedPlanObj.twelve_month_price_usd || selectedPlanObj.annual_price_usd || 0);
      if (opt.code === 'LIFETIME') return Number(selectedPlanObj.lifetime_price_usd || 0);
    }
    return Number(subInfo?.tenant?.pricing?.[opt.priceKey] || 0);
  };

  return (
    <DetailPageLayout
      title="Organization Subscription, Renewals & GBS Product Connections"
      subtitle="3-month active term with data-preserving auto-lock, 4/8/12-month & Lifetime renewals, Paystack billing & multi-product expansion"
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
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {isLockedExpired && (
        <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-500/50 text-xs text-amber-100 space-y-1.5">
          <div className="font-extrabold text-amber-300 text-sm flex items-center gap-2">
            <Lock className="w-4 h-4" /> Workspace Locked After 3-Month / Subscription Expiry — 100% of Your Data Is Safely Preserved
          </div>
          <p className="text-amber-100/90">
            {subInfo?.tenant?.lockReason || 'Your active usage term has ended. None of your institutional records have been deleted. Renew below with a 4-Month, 8-Month, 12-Month, or Lifetime plan to unlock full access immediately.'}
          </p>
        </div>
      )}

      {subInfo?.tenant && (
        <div className="space-y-6 text-xs">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Active Plan</div>
              <div className="text-base font-extrabold text-sky-300 mt-1">{subInfo.tenant.planName || subInfo.tenant.planCode}</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Status</div>
              <div className={`text-base font-extrabold mt-1 ${isLockedExpired ? 'text-amber-300' : 'text-emerald-300'}`}>
                {subInfo.tenant.status}
              </div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Remaining Time</div>
              <div className="text-base font-extrabold text-amber-300 mt-1 flex items-center gap-1.5">
                {isLifetime ? (
                  <span className="text-emerald-300 inline-flex items-center gap-1.5">
                    <InfinityIcon className="w-4 h-4" /> Lifetime (Never Expires)
                  </span>
                ) : (
                  <>
                    <Clock className="w-4 h-4" />
                    {subInfo.countdown?.remainingDays ?? 0}d {subInfo.countdown?.remainingHours ?? 0}h {subInfo.countdown?.remainingMinutes ?? 0}m
                  </>
                )}
              </div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">User / Machine Quota</div>
              <div className="text-base font-extrabold text-white mt-1">{subInfo.tenant.maxUsers} users / {subInfo.tenant.maxMachines} machines</div>
            </div>
          </div>

          {/* 4 / 8 / 12-Month & Lifetime Renewal Selection Cards */}
          <div className="gbs-panel p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-white text-sm">Official GBS Subscription Renewal Options</h3>
              <span className="text-[11px] text-slate-400">Initial Term: 3 Months (90 Days) · Auto-Lock Preserves 100% Data</span>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {RENEWAL_OPTIONS.map((opt) => {
                const selected = billingCycle === opt.code;
                const price = getRenewalPrice(opt);
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setBillingCycle(opt.code)}
                    className={`p-3.5 rounded-xl border text-left transition ${
                      selected
                        ? 'bg-sky-500/20 border-sky-400 text-white'
                        : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="font-bold text-sm">{opt.label}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{opt.sub}</div>
                    <div className="font-mono font-extrabold text-emerald-300 text-base mt-2">
                      ${price.toFixed(2)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Paystack Checkout & Verification */}
          <div className="grid lg:grid-cols-2 gap-6">
            <form onSubmit={handleCheckout} className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-sky-400" /> Subscription Renewal Checkout
              </h3>
              <div className="grid sm:grid-cols-2 gap-2">
                <div>
                  <label className="gbs-label">Plan Tier</label>
                  <select value={planCode} onChange={(e) => setPlanCode(e.target.value)} className="gbs-input">
                    {plans.length === 0 ? (
                      <option value="PRO_ENGINEERING">PRO_ENGINEERING</option>
                    ) : (
                      plans.map((p) => (
                        <option key={p.id} value={p.plan_code}>{p.plan_name}</option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <label className="gbs-label">Renewal Term</label>
                  <select value={billingCycle} onChange={(e) => setBillingCycle(e.target.value)} className="gbs-input">
                    <option value="4_MONTHS">4 Months Renewal (120 Days)</option>
                    <option value="8_MONTHS">8 Months Renewal (240 Days)</option>
                    <option value="12_MONTHS">12 Months Renewal (365 Days)</option>
                    <option value="LIFETIME">Lifetime Subscription (Never Expires)</option>
                    <option value="MONTHLY">Monthly (Legacy)</option>
                    <option value="ANNUAL">Annual (12 Months)</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="gbs-btn-primary text-xs">Initialize Renewal Checkout</button>
                {checkoutRes?.authorizationUrl && (
                  <a href={checkoutRes.authorizationUrl} target="_blank" rel="noreferrer" className="gbs-btn-secondary text-xs border-emerald-500/40 text-emerald-300">
                    Open Paystack Payment Page <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </form>

            <form onSubmit={handleVerifyPaystack} className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm">Verify Completed Payment Reference</h3>
              <p className="text-slate-400">Returned from Paystack? Enter your transaction reference to confirm payment, issue your receipt, and unlock or extend your workspace immediately.</p>
              <div className="flex gap-2">
                <input value={verifyRef} onChange={(e) => setVerifyRef(e.target.value)} placeholder="e.g., GBS-PS-..." className="gbs-input font-mono" />
                <button type="submit" className="gbs-btn-primary text-xs shrink-0">Verify Payment</button>
              </div>
            </form>
          </div>

          {/* Connected GBS Products & Request Additional GBS Product (Reuses Verified Institutional Profile) */}
          <div className="gbs-panel p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <Layers className="w-4 h-4 text-sky-400" /> Connected GBS Systems &amp; Multi-Product Expansion
              </h3>
              <span className="text-[11px] text-slate-400">Reuses your verified institutional profile without re-registering from scratch</span>
            </div>

            {myProducts.productConnections?.length > 0 && (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {myProducts.productConnections.map((c) => (
                  <div key={c.id} className="p-3 rounded-lg bg-slate-900 border border-emerald-500/30 space-y-1">
                    <div className="font-bold text-white">{c.product_name}</div>
                    <div className="text-[11px] text-emerald-300 font-mono">{c.product_code} · {c.connection_status}</div>
                    <div className="text-[11px] text-slate-400">Cycle: {c.billing_cycle}</div>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleRequestAdditionalProduct} className="flex flex-wrap items-end gap-2 pt-2 border-t border-slate-800">
              <div className="flex-1 min-w-[220px]">
                <label className="gbs-label">Request Additional GBS System for This Institution</label>
                <select value={addProductCode} onChange={(e) => setAddProductCode(e.target.value)} className="gbs-input">
                  {allGbsProducts.map((p) => (
                    <option key={p.product_code} value={p.product_code}>{p.product_name} ({p.product_category})</option>
                  ))}
                </select>
              </div>
              <button type="submit" className="gbs-btn-secondary text-xs border-sky-500/40 text-sky-300">
                <PlusCircle className="w-4 h-4" /> Start Additional Product Request
              </button>
            </form>

            {addProdResult && (
              <div className="p-3 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-100 space-y-1">
                <div className="font-bold">Product Request Created: <span className="font-mono">{addProdResult.referenceNumber}</span></div>
                <div>Resume Token: <span className="font-mono text-white">{addProdResult.resumeToken}</span></div>
                <Link to="/onboarding/track" className="inline-flex items-center gap-1 text-sky-300 underline mt-1">
                  Continue Product-Specific Form in Tracker <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}
          </div>

          <div className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-sky-400" /> Invoices &amp; Official Receipts ({invoices.length})
            </h3>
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

          <PaymentCommandHubPanel roleMode="ADMIN" defaultChannel="GBS_SUBSCRIPTION" />
        </div>
      )}
    </DetailPageLayout>
  );
}
