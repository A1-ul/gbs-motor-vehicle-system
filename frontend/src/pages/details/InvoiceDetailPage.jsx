import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CreditCard, CheckCircle2, Receipt } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function InvoiceDetailPage() {
  const { invoiceId } = useParams();
  const [invoice, setInvoice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/tenants/me/invoices/${invoiceId}`);
      setInvoice(res.invoice || null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    load();
  }, [load]);

  const transactions = Array.isArray(invoice?.transactions) ? invoice.transactions : [];
  const lineItems = Array.isArray(invoice?.line_items) ? invoice.line_items : [];

  return (
    <DetailPageLayout
      title={invoice ? `Invoice ${invoice.invoice_number}` : 'Payment & Invoice Details'}
      subtitle={invoice ? `${invoice.receipt_number ? `Receipt: ${invoice.receipt_number} • ` : ''}Status: ${invoice.status}` : 'Organization billing invoice & payment receipt'}
      breadcrumbs={[
        { label: 'Admin Dashboard', to: '/dashboard/admin' },
        { label: 'Subscription & Billing', to: '/dashboard/subscription' },
        { label: invoice?.invoice_number || 'Invoice Details' }
      ]}
      fallbackTo="/dashboard/subscription"
      loading={loading}
      error={err}
      isEmpty={!loading && !invoice}
      onRefresh={load}
    >
      {invoice && (
        <div className="space-y-6 text-xs">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Amount Due / Paid</div>
              <div className="text-lg font-extrabold text-emerald-300 mt-1 font-mono">${Number(invoice.amount_usd || 0).toFixed(2)} {invoice.currency || 'USD'}</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Payment Status</div>
              <div className={`text-base font-extrabold mt-1 flex items-center gap-1.5 ${invoice.status === 'PAID' ? 'text-emerald-300' : 'text-amber-300'}`}>
                {invoice.status === 'PAID' && <CheckCircle2 className="w-4 h-4" />}
                {invoice.status === 'PAID' ? 'PAID (PAYMENT_SUCCESSFUL)' : invoice.status}
              </div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Official Receipt</div>
              <div className="text-base font-extrabold text-sky-300 mt-1 font-mono">{invoice.receipt_number || 'Pending payment'}</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Payment Gateway</div>
              <div className="text-base font-extrabold text-white mt-1 uppercase">{invoice.payment_provider || 'paystack'}</div>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-5 space-y-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2"><Receipt className="w-4 h-4 text-sky-400" /> Invoice Line Items &amp; Provenance</h2>
              {lineItems.length === 0 ? (
                <EmptyState title="No records available" description="No line items attached to this invoice." />
              ) : (
                <div className="space-y-2">
                  {lineItems.map((item, idx) => (
                    <div key={idx} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex justify-between gap-2">
                      <span className="text-white font-semibold">{item.description || 'Subscription Charge'}</span>
                      <span className="font-mono text-emerald-300">${Number(item.amountUsd ?? item.amount_usd ?? 0).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="pt-2 border-t border-slate-800 font-mono text-[11px] text-slate-400 space-y-1">
                <div>Plan: <span className="text-sky-300">{invoice.plan_name || invoice.plan_code || '—'}</span></div>
                <div>Due At: <span className="text-slate-200">{invoice.due_at ? new Date(invoice.due_at).toLocaleString() : '—'}</span></div>
                <div>Paid At: <span className="text-slate-200">{invoice.paid_at ? new Date(invoice.paid_at).toLocaleString() : '—'}</span></div>
                <div>Source: <span className="text-slate-200">{invoice.record_source || 'APPLICATION'}</span> · Env: <span className="text-slate-200">{invoice.app_environment || 'PRODUCTION'}</span> · Created: <span className="text-slate-200">{invoice.created_at ? new Date(invoice.created_at).toLocaleString() : '—'}</span></div>
              </div>
            </div>

            <div className="gbs-panel p-5 space-y-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2"><CreditCard className="w-4 h-4 text-sky-400" /> Gateway Transactions ({transactions.length})</h2>
              {transactions.length === 0 ? (
                <EmptyState title="No records available" description="No payment gateway transaction attempts logged for this invoice yet." />
              ) : (
                <div className="space-y-2 font-mono text-[11px]">
                  {transactions.map((tx) => (
                    <div key={tx.id} className="p-3 rounded bg-slate-950/75 border border-slate-800 space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="text-sky-300 font-bold">{tx.external_reference || tx.id}</span>
                        <span className="text-emerald-300">{tx.status}</span>
                      </div>
                      <div className="text-slate-400">Provider: {tx.provider} · Amount: ${Number(tx.amount_usd || 0).toFixed(2)}</div>
                      <div className="text-slate-500">{tx.created_at ? new Date(tx.created_at).toLocaleString() : '—'}</div>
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
