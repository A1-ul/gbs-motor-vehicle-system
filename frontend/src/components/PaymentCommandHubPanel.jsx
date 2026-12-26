import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Smartphone,
  Building2,
  ShieldCheck,
  RefreshCw,
  FileDown,
  CheckCircle2,
  XCircle,
  RotateCcw,
  AlertTriangle,
  ExternalLink,
  Receipt
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../services/api';
import { connectNamespace } from '../services/socket';
import EmptyState from './EmptyState';

const STATUS_BADGE = {
  CREATED: 'bg-slate-500/20 text-slate-200 border-slate-500/40',
  PENDING: 'bg-amber-500/20 text-amber-200 border-amber-500/40',
  REQUIRES_CUSTOMER_ACTION: 'bg-sky-500/20 text-sky-200 border-sky-500/40',
  PROCESSING: 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40',
  SUCCESSFUL: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40',
  FAILED: 'bg-red-500/20 text-red-200 border-red-500/40',
  CANCELLED: 'bg-slate-600/25 text-slate-300 border-slate-500/40',
  EXPIRED: 'bg-orange-500/20 text-orange-200 border-orange-500/40',
  REVERSED: 'bg-purple-500/20 text-purple-200 border-purple-500/40',
  REFUNDED: 'bg-rose-500/20 text-rose-200 border-rose-500/40',
  UNDER_REVIEW: 'bg-yellow-500/20 text-yellow-200 border-yellow-500/40'
};

const MOMO_METHODS = new Set(['MTN_MOMO', 'TELECEL_CASH', 'AT_MONEY']);

export default function PaymentCommandHubPanel({
  roleMode = 'ADMIN',
  machines = [],
  defaultChannel = 'WORKSHOP_SERVICE'
}) {
  const isAdmin = roleMode === 'ADMIN';
  const [channelsData, setChannelsData] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Create invoice form
  const [invForm, setInvForm] = useState({
    channelType: defaultChannel,
    serviceCategory: defaultChannel === 'GBS_SUBSCRIPTION' ? 'RENEWAL_PLAN' : 'DIAGNOSTIC_SCAN',
    description: '',
    totalAmount: '',
    currency: 'GHS',
    allowPartialPayment: defaultChannel !== 'GBS_SUBSCRIPTION',
    machineId: ''
  });

  // Initiate payment form
  const [payForm, setPayForm] = useState({
    invoiceId: '',
    providerCode: 'MTN_MOMO',
    paymentMethod: 'MTN_MOMO',
    amount: '',
    customerMomoNumber: '',
    appUnavailable: false
  });
  const [lastInitResult, setLastInitResult] = useState(null);

  // Bank / Agent MoMo Reference submission form
  const [refForm, setRefForm] = useState({
    transactionId: '',
    channelKind: 'MOMO_AGENT_TRANSFER',
    institutionOrNetwork: 'MTN MoMo Agent 0554594193',
    payerReference: '',
    submittedAmount: '',
    proofNotes: ''
  });

  // Inline refund & bank review notes
  const [refundReasons, setRefundReasons] = useState({});
  const [selectedInvoiceDetail, setSelectedInvoiceDetail] = useState(null);
  const [reviewNotes, setReviewNotes] = useState({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const reqs = [
        apiRequest('/payments/channels'),
        apiRequest('/payments/invoices'),
        apiRequest('/payments/transactions')
      ];
      if (isAdmin) {
        reqs.push(apiRequest('/payments/reports/summary').catch(() => null));
      }
      const [ch, inv, tx, rep] = await Promise.all(reqs);
      setChannelsData(ch);
      const invList = inv?.invoices || [];
      const txList = tx?.transactions || [];
      setInvoices(invList);
      setTransactions(txList);
      if (rep?.report) setReport(rep.report);

      const firstOpenInv = invList.find((i) => ['UNPAID', 'PARTIALLY_PAID', 'OVERDUE'].includes(i.invoice_status));
      if (firstOpenInv && !payForm.invoiceId) {
        setPayForm((p) => ({
          ...p,
          invoiceId: firstOpenInv.id,
          amount: String(Number(firstOpenInv.outstanding_balance).toFixed(2))
        }));
      }
      const firstActionTx = txList.find((t) => ['REQUIRES_CUSTOMER_ACTION', 'PENDING', 'CREATED'].includes(t.transaction_status));
      if (firstActionTx && !refForm.transactionId) {
        setRefForm((p) => ({
          ...p,
          transactionId: firstActionTx.id,
          submittedAmount: String(Number(firstActionTx.amount).toFixed(2))
        }));
      }
    } catch (e) {
      setErr(e.message || 'Unable to load payment hub data.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    loadAll();
    const sock = connectNamespace('/telemetry', false);
    const onLivePayment = (evt) => {
      if (!evt || !evt.sourceModule || evt.sourceModule === 'PAYMENT_ENGINE') {
        loadAll();
      }
    };
    sock.on('billing:payment-successful', onLivePayment);
    sock.on('rcce:domain-event', onLivePayment);
    return () => {
      sock.off('billing:payment-successful', onLivePayment);
      sock.off('rcce:domain-event', onLivePayment);
      sock.disconnect();
    };
  }, [loadAll]);

  const providers = channelsData?.providers || [];
  const activeProviderObj = useMemo(
    () => providers.find((p) => p.providerCode === payForm.providerCode) || null,
    [providers, payForm.providerCode]
  );
  const allowedMethodsForProvider = activeProviderObj?.supportedMethods || ['MTN_MOMO'];

  const handleProviderChange = (nextProvider) => {
    const found = providers.find((p) => p.providerCode === nextProvider);
    const nextMethod = found?.supportedMethods?.[0] || nextProvider;
    setPayForm((p) => ({ ...p, providerCode: nextProvider, paymentMethod: nextMethod }));
  };

  const handleCreateInvoice = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/payments/invoices', {
        method: 'POST',
        body: {
          channelType: invForm.channelType,
          serviceCategory: invForm.serviceCategory,
          description: invForm.description.trim(),
          totalAmount: Number(invForm.totalAmount),
          currency: invForm.currency,
          allowPartialPayment: invForm.allowPartialPayment,
          machineId: invForm.machineId || null
        }
      });
      setMsg(`Invoice ${res.invoice.invoice_uid} created (${res.invoice.currency} ${Number(res.invoice.total_amount).toFixed(2)}).`);
      setInvForm((p) => ({ ...p, description: '', totalAmount: '' }));
      setPayForm((p) => ({
        ...p,
        invoiceId: res.invoice.id,
        amount: String(Number(res.invoice.outstanding_balance).toFixed(2))
      }));
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleInitiatePayment = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const idemKey = `UI-${payForm.invoiceId.slice(0, 8)}-${payForm.providerCode}-${Date.now()}`;
      const res = await apiRequest('/payments/initiate', {
        method: 'POST',
        body: {
          invoiceId: payForm.invoiceId,
          providerCode: payForm.providerCode,
          paymentMethod: payForm.paymentMethod,
          amount: payForm.amount ? Number(payForm.amount) : undefined,
          customerMomoNumber: MOMO_METHODS.has(payForm.paymentMethod) ? payForm.customerMomoNumber.trim() : null,
          idempotencyKey: idemKey,
          callbackUrl: `${window.location.origin}/dashboard/subscription`,
          appUnavailable: Boolean(payForm.appUnavailable)
        }
      });
      setLastInitResult(res);
      setMsg(
        `Payment initiated (${res.transaction.payment_reference}) — Status: ${res.transaction.transaction_status}.`
      );
      setRefForm((p) => ({
        ...p,
        transactionId: res.transaction.id,
        submittedAmount: String(Number(res.transaction.amount).toFixed(2)),
        channelKind: ['BANK_TRANSFER', 'BANK_DEPOSIT'].includes(payForm.paymentMethod)
          ? payForm.paymentMethod
          : 'MOMO_AGENT_TRANSFER'
      }));
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReference = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest('/payments/bank-submissions', {
        method: 'POST',
        body: {
          transactionId: refForm.transactionId,
          channelKind: refForm.channelKind,
          institutionOrNetwork: refForm.institutionOrNetwork.trim(),
          payerReference: refForm.payerReference.trim(),
          submittedAmount: Number(refForm.submittedAmount),
          proofNotes: refForm.proofNotes.trim() || null
        }
      });
      setMsg(`Submission ${res.submission.submission_uid} recorded (UNDER_REVIEW) awaiting finance verification.`);
      setRefForm((p) => ({ ...p, payerReference: '', proofNotes: '' }));
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyStatus = async (ref) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/payments/transactions/${encodeURIComponent(ref)}/verify`, { method: 'POST' });
      setMsg(`${res.code}: ${res.message}`);
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelTx = async (txId) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/payments/transactions/${txId}/cancel`, {
        method: 'POST',
        body: { reason: 'Cancelled before settlement from payment hub' }
      });
      setMsg(`Transaction ${res.transaction.payment_reference} cancelled cleanly.`);
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRetryTx = async (tx) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/payments/transactions/${tx.id}/retry`, {
        method: 'POST',
        body: {
          providerCode: tx.provider_code,
          paymentMethod: tx.payment_method,
          customerMomoNumber: tx.customer_momo_number || null
        }
      });
      setLastInitResult(res);
      setMsg(`Safe retry initiated with new reference ${res.transaction.payment_reference}.`);
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRefundTx = async (txId) => {
    const reason = String(refundReasons[txId] || '').trim();
    if (reason.length < 5) {
      setErr('Enter a refund justification of at least 5 characters before issuing a refund.');
      return;
    }
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/payments/transactions/${txId}/refund`, {
        method: 'POST',
        body: { reason }
      });
      setMsg(`Refund issued for ${res.transaction.payment_reference}. Updated invoice status: ${res.invoice.invoice_status}.`);
      setRefundReasons((p) => ({ ...p, [txId]: '' }));
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const handleInspectInvoice = async (invoiceId) => {
    setErr('');
    try {
      const detail = await apiRequest(`/payments/invoices/${invoiceId}`);
      setSelectedInvoiceDetail(detail);
    } catch (e2) {
      setErr(e2.message);
    }
  };

  const handleReviewBankSubmission = async (submissionId, decision) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest(`/payments/bank-submissions/${submissionId}/review`, {
        method: 'POST',
        body: {
          decision,
          reviewNotes: reviewNotes[submissionId] || (decision === 'VERIFIED' ? 'Verified on bank/MoMo statement' : 'Reference could not be verified')
        }
      });
      setMsg(`Submission ${res.submission.submission_uid} marked ${decision} (${res.code}).`);
      if (selectedInvoiceDetail?.invoice?.id) {
        await handleInspectInvoice(selectedInvoiceDetail.invoice.id);
      }
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const agentMomo = channelsData?.companyAgentMomo || {
    number: '0554594193',
    accountName: 'Gabriel Kubi Osei-Appiah'
  };

  const openInvoices = invoices.filter((i) => !['PAID', 'VOID', 'REFUNDED'].includes(i.invoice_status));
  const submittableTxs = transactions.filter((t) =>
    ['CREATED', 'PENDING', 'REQUIRES_CUSTOMER_ACTION'].includes(t.transaction_status)
  );

  return (
    <div className="space-y-5 text-xs">
      {/* Official GBS Payment Security & Company Agent MoMo Banner */}
      <div className="gbs-panel p-4 border-2 border-[#D49A2A]/50 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-amber-400" />
            <div>
              <h3 className="font-bold text-sm text-white">
                GBS Multi-Channel Payment Command Hub (MoMo, Cards &amp; Bank Verification)
              </h3>
              <p className="text-[11px] text-slate-300">
                Official GBS Company Agent MoMo (MTN Ghana): <strong className="text-amber-300 font-mono">{agentMomo.number}</strong> — <strong className="text-white">{agentMomo.accountName}</strong>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={() => downloadProtectedFile('/payments/reports/export', 'workshop-payments-ledger.csv').catch((e) => setErr(e.message))}
                className="gbs-btn-secondary py-1.5 px-2.5 text-[11px]"
              >
                <FileDown className="w-3.5 h-3.5" /> Export CSV
              </button>
            )}
            <button
              type="button"
              onClick={loadAll}
              disabled={loading || busy}
              className="gbs-btn-secondary py-1.5 px-2.5 text-[11px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>
        <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-400/30 text-amber-100 text-[11px] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>
            Security Policy: Confirm recipient name <strong>{agentMomo.accountName} ({agentMomo.number})</strong> for GBS Subscription transfers. GBS NEVER requests or stores Mobile Money PINs, full debit/credit card numbers, CVVs, or banking OTP codes. Receipts issue strictly after verified settlement.
          </span>
        </div>
      </div>

      {err && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200 flex items-center gap-2">
          <XCircle className="w-4 h-4 shrink-0" /> <span>{err}</span>
        </div>
      )}
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> <span>{msg}</span>
        </div>
      )}

      {/* Finance Summary KPIs (Admin) */}
      {isAdmin && report?.invoices && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="gbs-panel p-3">
            <div className="text-[11px] text-slate-400">Total Invoiced</div>
            <div className="text-lg font-extrabold font-mono text-white">GHS {Number(report.invoices.total_invoiced || 0).toFixed(2)}</div>
            <div className="text-[10px] text-slate-400">{report.invoices.total_invoices} invoice(s)</div>
          </div>
          <div className="gbs-panel p-3">
            <div className="text-[11px] text-slate-400">Verified Collected</div>
            <div className="text-lg font-extrabold font-mono text-emerald-300">GHS {Number(report.invoices.total_collected || 0).toFixed(2)}</div>
            <div className="text-[10px] text-emerald-200/80">{report.invoices.paid_invoices} fully paid • {report.invoices.partial_invoices} partial</div>
          </div>
          <div className="gbs-panel p-3">
            <div className="text-[11px] text-slate-400">Outstanding Receivables</div>
            <div className="text-lg font-extrabold font-mono text-amber-300">GHS {Number(report.invoices.total_outstanding || 0).toFixed(2)}</div>
            <div className="text-[10px] text-slate-400">{report.invoices.unpaid_invoices} unpaid</div>
          </div>
          <div className="gbs-panel p-3">
            <div className="text-[11px] text-slate-400">Pending Bank / MoMo Reviews</div>
            <div className="text-lg font-extrabold font-mono text-sky-300">{report.bankReviews?.pending_bank_reviews ?? 0}</div>
            <div className="text-[10px] text-slate-400">{report.bankReviews?.verified_bank_reviews ?? 0} verified</div>
          </div>
        </div>
      )}

      {/* Live Gateway Readiness Strip */}
      {providers.length > 0 && (
        <div className="gbs-panel p-3.5 space-y-2">
          <div className="font-bold text-white text-xs">Active Payment Channels &amp; Honest Gateway Readiness</div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {providers.map((p) => (
              <div key={p.providerCode} className="p-2 rounded bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">{p.displayName}</div>
                  <div className="text-[10px] text-slate-400 font-mono">{p.supportedMethods.join(', ')}</div>
                </div>
                <span className={`px-2 py-0.5 rounded border text-[10px] font-mono shrink-0 ${p.configured ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40' : 'bg-amber-500/15 text-amber-200 border-amber-500/40'}`}>
                  {p.readinessStatus}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create Invoice (Admin) + Initiate Multi-Channel Payment */}
      <div className={`grid ${isAdmin ? 'lg:grid-cols-2' : 'grid-cols-1'} gap-4`}>
        {isAdmin && (
          <form onSubmit={handleCreateInvoice} className="gbs-panel p-4 space-y-3">
            <h4 className="font-bold text-white text-sm flex items-center gap-2">
              <Receipt className="w-4 h-4 text-amber-400" /> Issue New Payment Invoice
            </h4>
            <div className="grid sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Channel</label>
                <select
                  value={invForm.channelType}
                  onChange={(e) => setInvForm((p) => ({ ...p, channelType: e.target.value }))}
                  className="gbs-input w-full"
                >
                  <option value="WORKSHOP_SERVICE">Workshop / Diagnostic Service</option>
                  <option value="GBS_SUBSCRIPTION">GBS Subscription (Agent 0554594193)</option>
                  <option value="BANK_SETTLEMENT">Bank Settlement</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Service Category</label>
                <select
                  value={invForm.serviceCategory}
                  onChange={(e) => setInvForm((p) => ({ ...p, serviceCategory: e.target.value }))}
                  className="gbs-input w-full"
                >
                  <option value="DIAGNOSTIC_SCAN">Diagnostic Scan</option>
                  <option value="REPAIR_SERVICE">Repair Service</option>
                  <option value="SPARE_PARTS">Spare Parts</option>
                  <option value="HEAVY_DUTY_INSPECTION">Heavy-Duty Inspection</option>
                  <option value="MONTHLY_SUBSCRIPTION">Monthly Subscription</option>
                  <option value="RENEWAL_PLAN">Renewal Plan</option>
                  <option value="SYSTEM_ACTIVATION">System Activation</option>
                  <option value="OTHER_SERVICE">Other Service</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Total Amount</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={invForm.totalAmount}
                  onChange={(e) => setInvForm((p) => ({ ...p, totalAmount: e.target.value }))}
                  placeholder="e.g. 500.00"
                  className="gbs-input w-full"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Currency</label>
                <select
                  value={invForm.currency}
                  onChange={(e) => setInvForm((p) => ({ ...p, currency: e.target.value }))}
                  className="gbs-input w-full"
                >
                  <option value="GHS">GHS (Ghana Cedi)</option>
                  <option value="USD">USD (US Dollar)</option>
                </select>
              </div>
            </div>
            {machines.length > 0 && (
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Linked Vehicle / Machine (Optional)</label>
                <select
                  value={invForm.machineId}
                  onChange={(e) => setInvForm((p) => ({ ...p, machineId: e.target.value }))}
                  className="gbs-input w-full"
                >
                  <option value="">None (General Service / Subscription)</option>
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>{m.manufacturer_name} {m.model_name} — {m.vin_or_serial}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Description</label>
              <input
                type="text"
                required
                minLength={3}
                value={invForm.description}
                onChange={(e) => setInvForm((p) => ({ ...p, description: e.target.value }))}
                placeholder="e.g. Full ECU scan and hydraulic pressure test"
                className="gbs-input w-full"
              />
            </div>
            <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={invForm.allowPartialPayment}
                onChange={(e) => setInvForm((p) => ({ ...p, allowPartialPayment: e.target.checked }))}
              />
              Allow partial installment payments on this invoice
            </label>
            <button type="submit" disabled={busy} className="gbs-btn-primary w-full justify-center">
              Create Official Invoice
            </button>
          </form>
        )}

        {/* Initiate Payment Checkout */}
        <form onSubmit={handleInitiatePayment} className="gbs-panel p-4 space-y-3">
          <h4 className="font-bold text-white text-sm flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-sky-400" /> Initiate Multi-Channel Payment
          </h4>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Select Unpaid / Partial Invoice</label>
            <select
              required
              value={payForm.invoiceId}
              onChange={(e) => {
                const chosen = openInvoices.find((i) => i.id === e.target.value);
                setPayForm((p) => ({
                  ...p,
                  invoiceId: e.target.value,
                  amount: chosen ? String(Number(chosen.outstanding_balance).toFixed(2)) : p.amount
                }));
              }}
              className="gbs-input w-full"
            >
              <option value="">-- Choose Invoice --</option>
              {openInvoices.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.invoice_uid} • {inv.currency} {Number(inv.outstanding_balance).toFixed(2)} remaining ({inv.channel_type})
                </option>
              ))}
            </select>
          </div>
          <div className="grid sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Gateway / Provider</label>
              <select
                value={payForm.providerCode}
                onChange={(e) => handleProviderChange(e.target.value)}
                className="gbs-input w-full"
              >
                {providers.filter((p) => p.isEnabled).map((p) => (
                  <option key={p.providerCode} value={p.providerCode}>{p.displayName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Payment Method</label>
              <select
                value={payForm.paymentMethod}
                onChange={(e) => setPayForm((p) => ({ ...p, paymentMethod: e.target.value }))}
                className="gbs-input w-full"
              >
                {allowedMethodsForProvider.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Amount to Pay</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={payForm.amount}
                onChange={(e) => setPayForm((p) => ({ ...p, amount: e.target.value }))}
                className="gbs-input w-full"
              />
            </div>
            {MOMO_METHODS.has(payForm.paymentMethod) && (
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Customer Ghana MoMo Number</label>
                <input
                  type="tel"
                  required
                  value={payForm.customerMomoNumber}
                  onChange={(e) => setPayForm((p) => ({ ...p, customerMomoNumber: e.target.value }))}
                  placeholder="e.g. 055XXXXXXX"
                  className="gbs-input w-full"
                />
              </div>
            )}
          </div>
          <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={payForm.appUnavailable}
              onChange={(e) => setPayForm((p) => ({ ...p, appUnavailable: e.target.checked }))}
            />
            Mobile app unavailable on this device (request phone prompt / web fallback instructions)
          </label>
          <button type="submit" disabled={busy || !payForm.invoiceId} className="gbs-btn-primary w-full justify-center">
            <Smartphone className="w-4 h-4" /> Initiate Verified Payment
          </button>

          {lastInitResult && (
            <div className="p-3 rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-100 space-y-1.5">
              <div className="font-bold font-mono">
                Ref: {lastInitResult.transaction.payment_reference} ({lastInitResult.transaction.transaction_status})
              </div>
              <div className="text-[11px]">{lastInitResult.transaction.authorization_instruction}</div>
              {lastInitResult.transaction.checkout_url && (
                <a
                  href={lastInitResult.transaction.checkout_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 gbs-btn-primary py-1.5 px-3 text-[11px]"
                >
                  Open Official Provider Checkout <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {lastInitResult.fallback?.fallbackOptions?.length > 0 && (
                <div className="text-[10px] text-sky-200/80 font-mono">
                  Available Fallbacks: {lastInitResult.fallback.fallbackOptions.join(' • ')}
                </div>
              )}
            </div>
          )}
        </form>
      </div>

      {/* Bank Deposit / Bank Transfer / Agent MoMo Reference Submission */}
      <form onSubmit={handleSubmitReference} className="gbs-panel p-4 space-y-3">
        <h4 className="font-bold text-white text-sm flex items-center gap-2">
          <Building2 className="w-4 h-4 text-amber-400" /> Submit Bank Transfer, Bank Deposit Slip, or Agent MoMo Reference
        </h4>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Pending Transaction</label>
            <select
              required
              value={refForm.transactionId}
              onChange={(e) => {
                const t = submittableTxs.find((x) => x.id === e.target.value);
                setRefForm((p) => ({
                  ...p,
                  transactionId: e.target.value,
                  submittedAmount: t ? String(Number(t.amount).toFixed(2)) : p.submittedAmount
                }));
              }}
              className="gbs-input w-full"
            >
              <option value="">-- Select Transaction --</option>
              {submittableTxs.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.payment_reference} ({t.currency} {Number(t.amount).toFixed(2)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Transfer Channel</label>
            <select
              value={refForm.channelKind}
              onChange={(e) => setRefForm((p) => ({ ...p, channelKind: e.target.value }))}
              className="gbs-input w-full"
            >
              <option value="MOMO_AGENT_TRANSFER">Agent MoMo Transfer (0554594193)</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="BANK_DEPOSIT">Bank Branch Deposit Slip</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Bank / Mobile Network</label>
            <input
              type="text"
              required
              value={refForm.institutionOrNetwork}
              onChange={(e) => setRefForm((p) => ({ ...p, institutionOrNetwork: e.target.value }))}
              placeholder="e.g. GCB Bank or MTN MoMo"
              className="gbs-input w-full"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Official Bank / MoMo Transaction ID</label>
            <input
              type="text"
              required
              minLength={3}
              value={refForm.payerReference}
              onChange={(e) => setRefForm((p) => ({ ...p, payerReference: e.target.value }))}
              placeholder="e.g. MTN-TX-12345678"
              className="gbs-input w-full"
            />
          </div>
        </div>
        <div className="grid sm:grid-cols-3 gap-2.5 items-end">
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Exact Amount Paid</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={refForm.submittedAmount}
              onChange={(e) => setRefForm((p) => ({ ...p, submittedAmount: e.target.value }))}
              className="gbs-input w-full"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Proof Notes (Optional)</label>
            <input
              type="text"
              value={refForm.proofNotes}
              onChange={(e) => setRefForm((p) => ({ ...p, proofNotes: e.target.value }))}
              placeholder="Teller branch or payer name"
              className="gbs-input w-full"
            />
          </div>
          <button type="submit" disabled={busy || !refForm.transactionId} className="gbs-btn-secondary justify-center py-2">
            Submit Reference For Verification
          </button>
        </div>
      </form>

      {/* Invoices List + Bank Submission Review Drawer */}
      <div className="gbs-panel p-4 space-y-3">
        <h4 className="font-bold text-white text-sm">Payment Invoices ({invoices.length})</h4>
        {invoices.length === 0 ? (
          <EmptyState title="No payment invoices yet" description="Create a workshop service or GBS subscription invoice above to begin." />
        ) : (
          <div data-scroll-container="payment-invoices-list" className="max-h-64 overflow-y-auto space-y-2">
            {invoices.map((inv) => (
              <div key={inv.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-mono font-bold text-white">
                    {inv.invoice_uid} <span className="text-slate-400 font-sans font-normal">• {inv.description}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Channel: {inv.channel_type} • Recipient: {inv.destination_name} ({inv.destination_account}) • Status:{' '}
                    <strong className={inv.invoice_status === 'PAID' ? 'text-emerald-300' : 'text-amber-300'}>{inv.invoice_status}</strong>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right font-mono">
                    <div className="text-emerald-300 font-bold">Paid: {inv.currency} {Number(inv.paid_amount).toFixed(2)}</div>
                    <div className="text-amber-300 text-[11px]">Bal: {inv.currency} {Number(inv.outstanding_balance).toFixed(2)} / {Number(inv.total_amount).toFixed(2)}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleInspectInvoice(inv.id)}
                    className="gbs-btn-secondary py-1 px-2.5 text-[11px]"
                  >
                    Inspect &amp; Reviews
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {selectedInvoiceDetail && (
          <div className="mt-3 p-3 rounded-lg bg-slate-900/90 border border-[#D49A2A]/40 space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-bold text-amber-300 font-mono">
                Invoice Detail: {selectedInvoiceDetail.invoice.invoice_uid} ({selectedInvoiceDetail.invoice.invoice_status})
              </div>
              <button type="button" onClick={() => setSelectedInvoiceDetail(null)} className="text-slate-400 hover:text-white text-[11px]">
                Close
              </button>
            </div>
            {(selectedInvoiceDetail.bankSubmissions || []).length === 0 ? (
              <div className="text-slate-400 text-[11px]">No bank/agent reference submissions recorded on this invoice.</div>
            ) : (
              selectedInvoiceDetail.bankSubmissions.map((sub) => (
                <div key={sub.id} className="p-2.5 rounded bg-slate-950/80 border border-slate-800 space-y-2">
                  <div className="flex flex-wrap justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-white">{sub.submission_uid}</span> • {sub.channel_kind} • {sub.institution_or_network} • Ref: <strong className="font-mono text-sky-300">{sub.payer_reference}</strong>
                    </div>
                    <span className="font-mono text-amber-300">{sub.verification_status} ({sub.currency} {Number(sub.submitted_amount).toFixed(2)})</span>
                  </div>
                  {isAdmin && sub.verification_status === 'UNDER_REVIEW' && (
                    selectedInvoiceDetail.invoice.channel_type === 'GBS_SUBSCRIPTION' ? (
                      <div className="text-[11px] text-amber-200">
                        Awaiting GBS Platform Developer Finance Verification (Tenant Admins cannot self-approve GBS subscriptions).
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={reviewNotes[sub.id] || ''}
                          onChange={(e) => setReviewNotes((p) => ({ ...p, [sub.id]: e.target.value }))}
                          placeholder="Verification or rejection note"
                          className="gbs-input flex-1 min-w-[180px]"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleReviewBankSubmission(sub.id, 'VERIFIED')}
                          className="gbs-btn-primary py-1 px-2.5 text-[11px]"
                        >
                          Verify &amp; Issue Receipt
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleReviewBankSubmission(sub.id, 'REJECTED')}
                          className="gbs-btn-secondary py-1 px-2.5 text-[11px] border-red-500/40 text-red-300"
                        >
                          Reject
                        </button>
                      </div>
                    )
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* 11-State Transactions Ledger */}
      <div className="gbs-panel p-4 space-y-3">
        <h4 className="font-bold text-white text-sm">Payment Transactions Ledger ({transactions.length})</h4>
        {transactions.length === 0 ? (
          <EmptyState title="No payment transactions yet" description="Initiate a payment above to see live 11-state transaction tracking." />
        ) : (
          <div data-scroll-container="payment-transactions-list" className="max-h-80 overflow-y-auto space-y-2">
            {transactions.map((tx) => {
              const badge = STATUS_BADGE[tx.transaction_status] || STATUS_BADGE.CREATED;
              const canReceipt = ['SUCCESSFUL', 'REFUNDED'].includes(tx.transaction_status);
              const canCancel = ['CREATED', 'PENDING', 'REQUIRES_CUSTOMER_ACTION'].includes(tx.transaction_status);
              const canRetry = ['FAILED', 'CANCELLED', 'EXPIRED'].includes(tx.transaction_status);
              const canRefund = isAdmin && tx.transaction_status === 'SUCCESSFUL' && tx.channel_type !== 'GBS_SUBSCRIPTION';

              return (
                <div key={tx.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-mono font-bold text-white">
                        {tx.payment_reference}
                        {tx.receipt_number && <span className="ml-2 text-emerald-300">• {tx.receipt_number}</span>}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {tx.invoice_uid} • {tx.provider_code} / {tx.payment_method} • {tx.currency} <strong className="text-white">{Number(tx.amount).toFixed(2)}</strong>
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded border font-mono text-[10px] ${badge}`}>
                      {tx.transaction_status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleVerifyStatus(tx.payment_reference)}
                      className="gbs-btn-secondary py-1 px-2 text-[11px]"
                    >
                      Verify Status
                    </button>
                    {canReceipt && (
                      <button
                        type="button"
                        onClick={() => downloadProtectedFile(`/payments/transactions/${encodeURIComponent(tx.payment_reference)}/receipt.pdf`, `${tx.receipt_number || tx.payment_reference}.pdf`).catch((e) => setErr(e.message))}
                        className="gbs-btn-primary py-1 px-2.5 text-[11px]"
                      >
                        <FileDown className="w-3 h-3" /> Official Receipt PDF
                      </button>
                    )}
                    {canCancel && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCancelTx(tx.id)}
                        className="gbs-btn-secondary py-1 px-2 text-[11px] text-amber-300"
                      >
                        Cancel
                      </button>
                    )}
                    {canRetry && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRetryTx(tx)}
                        className="gbs-btn-secondary py-1 px-2 text-[11px] text-sky-300"
                      >
                        <RotateCcw className="w-3 h-3" /> Safe Retry
                      </button>
                    )}
                    {canRefund && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={refundReasons[tx.id] || ''}
                          onChange={(e) => setRefundReasons((p) => ({ ...p, [tx.id]: e.target.value }))}
                          placeholder="Refund reason (min 5 chars)"
                          className="gbs-input py-1 px-2 text-[11px] w-44"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRefundTx(tx.id)}
                          className="gbs-btn-secondary py-1 px-2 text-[11px] border-rose-500/40 text-rose-300"
                        >
                          Refund
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
