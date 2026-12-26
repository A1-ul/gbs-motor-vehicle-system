import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  RefreshCw,
  FileDown,
  CheckCircle2,
  XCircle,
  CreditCard,
  Activity,
  ToggleLeft,
  ToggleRight
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../services/api';
import { connectNamespace } from '../../services/socket';
import EmptyState from '../../components/EmptyState';

export default function DeveloperPaymentsConsoleSection({ onFeedback, onError }) {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reviewNotes, setReviewNotes] = useState({});
  const [refundReasons, setRefundReasons] = useState({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest('/payments/developer/overview', { isDeveloper: true });
      setOverview(data);
      onError?.('');
    } catch (e) {
      onError?.(e.message || 'Unable to load Developer Payments Console.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    loadOverview();
    const sock = connectNamespace('/developer', true);
    const onPaymentLive = () => loadOverview();
    sock.on('developer:payment-updated', onPaymentLive);
    sock.on('developer:tenant-updated', onPaymentLive);
    return () => {
      sock.off('developer:payment-updated', onPaymentLive);
      sock.off('developer:tenant-updated', onPaymentLive);
      sock.disconnect();
    };
  }, [loadOverview]);

  const handleToggleGateway = async (providerCode, currentEnabled) => {
    setBusy(true);
    onError?.('');
    try {
      await apiRequest(`/payments/developer/gateways/${providerCode}`, {
        method: 'PATCH',
        isDeveloper: true,
        body: { isEnabled: !currentEnabled }
      });
      onFeedback?.(`Gateway ${providerCode} is now ${!currentEnabled ? 'ENABLED' : 'DISABLED'}.`);
      await loadOverview();
    } catch (e) {
      onError?.(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleReviewSubmission = async (submissionId, decision) => {
    setBusy(true);
    onError?.('');
    try {
      const res = await apiRequest(`/payments/developer/bank-submissions/${submissionId}/review`, {
        method: 'POST',
        isDeveloper: true,
        body: {
          decision,
          reviewNotes: reviewNotes[submissionId] || (decision === 'VERIFIED' ? 'Confirmed on GBS Agent MoMo 0554594193 / Bank ledger' : 'Payment reference could not be verified')
        }
      });
      onFeedback?.(`Developer Review: Submission ${res.submission.submission_uid} marked ${decision} (${res.code}).`);
      await loadOverview();
    } catch (e) {
      onError?.(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeveloperRefund = async (txId) => {
    const reason = String(refundReasons[txId] || '').trim();
    if (reason.length < 5) {
      onError?.('Provide a refund reason of at least 5 characters.');
      return;
    }
    setBusy(true);
    onError?.('');
    try {
      const res = await apiRequest(`/payments/developer/transactions/${txId}/refund`, {
        method: 'POST',
        isDeveloper: true,
        body: { reason }
      });
      onFeedback?.(`Developer Refund issued for ${res.transaction.payment_reference}.`);
      setRefundReasons((p) => ({ ...p, [txId]: '' }));
      await loadOverview();
    } catch (e) {
      onError?.(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeveloperReconcile = async (paymentRef) => {
    setBusy(true);
    onError?.('');
    try {
      const res = await apiRequest(`/payments/developer/transactions/${encodeURIComponent(paymentRef)}/reconcile`, {
        method: 'POST',
        isDeveloper: true,
        body: {}
      });
      onFeedback?.(`Reconciliation (${paymentRef}): ${res.verified ? 'SETTLED' : res.transaction?.transaction_status} — ${res.message}`);
      await loadOverview();
    } catch (e) {
      onError?.(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRetryWebhook = async (deliveryId) => {
    setBusy(true);
    onError?.('');
    try {
      const res = await apiRequest(`/payments/developer/webhooks/${deliveryId}/retry`, {
        method: 'POST',
        isDeveloper: true,
        body: {}
      });
      onFeedback?.(`Webhook delivery retried cleanly (${res.webhook.delivery_status}, retry #${res.webhook.retry_count}).`);
      await loadOverview();
    } catch (e) {
      onError?.(e.message);
    } finally {
      setBusy(false);
    }
  };

  const invSummary = overview?.summary?.invoices || {};
  const periodBreakdown = overview?.summary?.periodBreakdown || {};
  const agentMomo = overview?.channels?.companyAgentMomo || {
    number: '0554594193',
    accountName: 'Gabriel Kubi Osei-Appiah'
  };
  const providers = overview?.channels?.providers || [];
  const pendingSubmissions = overview?.pendingSubmissions || [];
  const recentTransactions = overview?.recentTransactions || [];
  const recentWebhooks = overview?.recentWebhooks || [];

  return (
    <div className="space-y-5 text-xs mt-6">
      <div className="gbs-panel p-4 border-2 border-[#D49A2A]/50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-amber-400" />
          <div>
            <h3 className="font-bold text-sm text-white">
              Developer Platform Payments Console &amp; Agent MoMo Settlement Verification
            </h3>
            <p className="text-[11px] text-slate-300">
              Official GBS Agent MoMo: <strong className="font-mono text-amber-300">{agentMomo.number}</strong> ({agentMomo.accountName}) • Cross-tenant ledger, gateway toggles &amp; cryptographic webhook audit
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => downloadProtectedFile('/payments/developer/reports/export', 'gbs-platform-payments-ledger.csv', true).catch((e) => onError?.(e.message))}
            className="gbs-btn-secondary py-1.5 px-2.5 text-[11px]"
          >
            <FileDown className="w-3.5 h-3.5" /> Export Global CSV
          </button>
          <button
            type="button"
            disabled={loading || busy}
            onClick={loadOverview}
            className="gbs-btn-secondary py-1.5 px-2.5 text-[11px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Platform KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="gbs-panel p-3">
          <div className="text-[11px] text-slate-400">Platform Total Invoiced</div>
          <div className="text-lg font-extrabold font-mono text-white">GHS {Number(invSummary.total_invoiced || 0).toFixed(2)}</div>
          <div className="text-[10px] text-slate-400">{invSummary.total_invoices || 0} invoices across all tenants</div>
        </div>
        <div className="gbs-panel p-3">
          <div className="text-[11px] text-slate-400">Verified Collections</div>
          <div className="text-lg font-extrabold font-mono text-emerald-300">GHS {Number(invSummary.total_collected || 0).toFixed(2)}</div>
          <div className="text-[10px] text-emerald-200/80">
            Today: {Number(periodBreakdown.daily?.amount || 0).toFixed(2)} · Week: {Number(periodBreakdown.weekly?.amount || 0).toFixed(2)} · Month: {Number(periodBreakdown.monthly?.amount || 0).toFixed(2)}
          </div>
        </div>
        <div className="gbs-panel p-3">
          <div className="text-[11px] text-slate-400">Pending Bank / MoMo Approvals</div>
          <div className="text-lg font-extrabold font-mono text-amber-300">{pendingSubmissions.length}</div>
          <div className="text-[10px] text-slate-400">Includes GBS Subscription claims</div>
        </div>
        <div className="gbs-panel p-3">
          <div className="text-[11px] text-slate-400">Webhook Deliveries Logged</div>
          <div className="text-lg font-extrabold font-mono text-sky-300">{recentWebhooks.length}</div>
          <div className="text-[10px] text-slate-400">HMAC-verified &amp; replay-guarded</div>
        </div>
      </div>

      {/* Pending GBS Subscription & Bank Submissions Queue */}
      <div className="gbs-panel p-4 space-y-3">
        <h4 className="font-bold text-white text-sm">Pending Bank &amp; Agent MoMo Verification Queue ({pendingSubmissions.length})</h4>
        {pendingSubmissions.length === 0 ? (
          <EmptyState title="No pending payment verifications" description="All submitted bank transfers and Agent MoMo references have been reviewed." />
        ) : (
          <div className="space-y-2">
            {pendingSubmissions.map((sub) => (
              <div key={sub.id} className="p-3 rounded-lg bg-slate-950/75 border border-amber-500/30 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-white">{sub.submission_uid}</span> • <strong className="text-amber-300">{sub.organization_name}</strong> ({sub.channel_type})
                    <div className="text-[11px] text-slate-400">
                      {sub.channel_kind} • {sub.institution_or_network} • Payer Ref: <strong className="font-mono text-sky-300">{sub.payer_reference}</strong> • Payment Ref: <span className="font-mono">{sub.payment_reference}</span>
                    </div>
                  </div>
                  <div className="font-mono font-bold text-emerald-300">
                    {sub.currency} {Number(sub.submitted_amount).toFixed(2)}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={reviewNotes[sub.id] || ''}
                    onChange={(e) => setReviewNotes((p) => ({ ...p, [sub.id]: e.target.value }))}
                    placeholder="Developer audit note / rejection reason"
                    className="gbs-input flex-1 min-w-[200px]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleReviewSubmission(sub.id, 'VERIFIED')}
                    className="gbs-btn-primary py-1.5 px-3 text-[11px]"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Verify &amp; Settle
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleReviewSubmission(sub.id, 'REJECTED')}
                    className="gbs-btn-secondary py-1.5 px-3 text-[11px] border-red-500/40 text-red-300"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Gateway Controls */}
      <div className="gbs-panel p-4 space-y-3">
        <h4 className="font-bold text-white text-sm flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-sky-400" /> Payment Gateway Provider Controls ({providers.length})
        </h4>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {providers.map((gw) => (
            <div key={gw.providerCode} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-white truncate">{gw.displayName}</div>
                <div className="text-[10px] font-mono text-slate-400">{gw.readinessStatus}</div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleToggleGateway(gw.providerCode, gw.isEnabled)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-mono shrink-0 ${gw.isEnabled ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40' : 'bg-slate-800 text-slate-400 border-slate-700'}`}
              >
                {gw.isEnabled ? <ToggleRight className="w-3.5 h-3.5" /> : <ToggleLeft className="w-3.5 h-3.5" />}
                {gw.isEnabled ? 'ENABLED' : 'DISABLED'}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Cross-Tenant Ledger & Webhook Audit */}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="gbs-panel p-4 space-y-2.5">
          <h4 className="font-bold text-white text-sm">Global Payment Transactions ({recentTransactions.length})</h4>
          {recentTransactions.length === 0 ? (
            <EmptyState title="No platform transactions yet" description="Transactions from all organizations appear here in real time." />
          ) : (
            <div data-scroll-container="dev-payment-ledger" className="max-h-72 overflow-y-auto space-y-2">
              {recentTransactions.map((tx) => (
                <div key={tx.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 space-y-1.5">
                  <div className="flex flex-wrap justify-between gap-1">
                    <span className="font-mono font-bold text-white">{tx.payment_reference}</span>
                    <span className="font-mono text-amber-300">{tx.transaction_status}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {tx.organization_name} • {tx.channel_type} • {tx.provider_code}/{tx.payment_method} • {tx.currency} {Number(tx.amount).toFixed(2)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {['CREATED', 'PENDING', 'REQUIRES_CUSTOMER_ACTION', 'PROCESSING', 'UNDER_REVIEW'].includes(tx.transaction_status) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeveloperReconcile(tx.payment_reference)}
                        className="gbs-btn-secondary py-1 px-2 text-[10px]"
                      >
                        <RefreshCw className="w-3 h-3" /> Reconcile
                      </button>
                    )}
                    {['SUCCESSFUL', 'REFUNDED'].includes(tx.transaction_status) && (
                      <button
                        type="button"
                        onClick={() => downloadProtectedFile(`/payments/developer/transactions/${encodeURIComponent(tx.payment_reference)}/receipt.pdf`, `${tx.receipt_number || tx.payment_reference}.pdf`, true).catch((e) => onError?.(e.message))}
                        className="gbs-btn-secondary py-1 px-2 text-[10px]"
                      >
                        <FileDown className="w-3 h-3" /> Receipt PDF
                      </button>
                    )}
                    {tx.transaction_status === 'SUCCESSFUL' && (
                      <>
                        <input
                          type="text"
                          value={refundReasons[tx.id] || ''}
                          onChange={(e) => setRefundReasons((p) => ({ ...p, [tx.id]: e.target.value }))}
                          placeholder="Refund reason"
                          className="gbs-input py-0.5 px-2 text-[10px] w-36"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeveloperRefund(tx.id)}
                          className="gbs-btn-secondary py-1 px-2 text-[10px] border-rose-500/40 text-rose-300"
                        >
                          Refund
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="gbs-panel p-4 space-y-2.5">
          <h4 className="font-bold text-white text-sm flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400" /> Cryptographic Webhook Deliveries ({recentWebhooks.length})
          </h4>
          {recentWebhooks.length === 0 ? (
            <EmptyState title="No webhook deliveries logged" description="Incoming Paystack, Hubtel, and MoMo webhook verifications appear here." />
          ) : (
            <div data-scroll-container="dev-payment-webhooks" className="max-h-72 overflow-y-auto space-y-2">
              {recentWebhooks.map((wh) => (
                <div key={wh.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
                  <div className="flex flex-wrap justify-between gap-1 font-mono">
                    <span className="text-white font-bold">{wh.provider_code} • {wh.payment_reference || 'NO_REF'}</span>
                    <span className={wh.signature_valid ? 'text-emerald-300' : 'text-red-300'}>
                      {wh.delivery_status}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    Signature: {wh.signature_valid ? 'VALID' : 'REJECTED'} • {wh.created_at ? new Date(wh.created_at).toLocaleString() : ''}
                    {wh.error_message ? ` • ${wh.error_message}` : ''}
                  </div>
                  {wh.signature_valid && wh.delivery_status === 'FAILED_RETRY_SCHEDULED' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRetryWebhook(wh.id)}
                      className="mt-1.5 gbs-btn-secondary py-1 px-2 text-[10px]"
                    >
                      <RefreshCw className="w-3 h-3" /> Retry Webhook Delivery
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
