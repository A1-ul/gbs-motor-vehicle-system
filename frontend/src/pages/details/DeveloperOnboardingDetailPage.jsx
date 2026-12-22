import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileText,
  Layers,
  Rocket,
  ShieldCheck,
  XCircle
} from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import DynamicFormRenderer from '../../components/onboarding/DynamicFormRenderer';
import { apiRequest } from '../../services/api';

export default function DeveloperOnboardingDetailPage() {
  const { applicationId } = useParams();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [internalNotes, setInternalNotes] = useState('');
  const [correctionFeedback, setCorrectionFeedback] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [payForm, setPayForm] = useState({
    provider: 'bank_transfer',
    paymentReference: '',
    amountUsd: 500,
    billingCycle: '4_MONTHS',
    verificationNotes: ''
  });
  const [trialDays, setTrialDays] = useState(90);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/dev-control/onboarding/applications/${applicationId}`, { isDeveloper: true });
      setDetail(res);
      if (res.application?.selected_billing_cycle) {
        setPayForm((p) => ({ ...p, billingCycle: res.application.selected_billing_cycle }));
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [applicationId]);

  useEffect(() => {
    load();
  }, [load]);

  const runReviewAction = async (action, extra = {}) => {
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const res = await apiRequest(`/dev-control/onboarding/applications/${applicationId}/review`, {
        method: 'POST',
        isDeveloper: true,
        body: { action, internalNotes, ...extra }
      });
      setMsg(`Action ${action} executed cleanly -> Status: ${res.status}`);
      setInternalNotes('');
      setCorrectionFeedback('');
      setRejectionReason('');
      await load();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyDocument = async (docId, verificationStatus) => {
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      await apiRequest(`/dev-control/onboarding/applications/${applicationId}/documents/${docId}/verify`, {
        method: 'POST',
        isDeveloper: true,
        body: { verificationStatus, reviewNotes: internalNotes || `Marked ${verificationStatus} by GBS Developer` }
      });
      setMsg(`Document marked ${verificationStatus}.`);
      await load();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const openSignedDoc = async (docId) => {
    try {
      const res = await apiRequest(`/dev-control/onboarding/applications/${applicationId}/documents/${docId}/signed-url`, {
        method: 'POST',
        isDeveloper: true
      });
      if (res.downloadPath) {
        window.open(res.downloadPath, '_blank', 'noopener,noreferrer');
      }
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const handleConfirmPayment = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const res = await apiRequest(`/dev-control/onboarding/applications/${applicationId}/payments/confirm`, {
        method: 'POST',
        isDeveloper: true,
        body: {
          ...payForm,
          amountUsd: Number(payForm.amountUsd || 0),
          screenshotOnly: false
        }
      });
      setMsg(`Verified payment recorded (${res.paymentRecord?.payment_reference}) -> Status: ${res.status}`);
      await load();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const handleProvision = async () => {
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const res = await apiRequest(`/dev-control/onboarding/applications/${applicationId}/provision`, {
        method: 'POST',
        isDeveloper: true,
        body: { trialDays: Number(trialDays || 90) }
      });
      setMsg(
        res.idempotentReplay
          ? `Idempotent replay: Tenant ${res.tenantCode} is already provisioned and connected to ${res.productConnection?.productName}.`
          : `Provisioning COMPLETED! Tenant ${res.tenantCode} connected cleanly to ${res.productConnection?.productName}.`
      );
      await load();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const app = detail?.application;

  return (
    <DetailPageLayout
      title={app ? `Application ${app.reference_number} — ${app.institution_name}` : 'Onboarding Application Review'}
      subtitle={app ? `${app.product_name} · ${app.category_code} · Status: ${app.status}` : 'Developer Verification, Payment Reconciliation & Tenant Provisioning'}
      breadcrumbs={[
        { label: 'Developer Control Center', to: '/gbs-dev-portal?tab=onboarding' },
        { label: app?.reference_number || 'Application Review' }
      ]}
      fallbackTo="/gbs-dev-portal?tab=onboarding"
      loading={loading}
      error={err}
      isEmpty={!loading && !app}
      onRefresh={load}
    >
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {app && (
        <div className="space-y-6 text-xs">
          {/* Top Identity & Status Summary */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Workflow Status</div>
              <div className="text-base font-extrabold text-sky-300 mt-1">{app.status}</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Completion: {app.completion_percent}%</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">GBS Product</div>
              <div className="text-sm font-bold text-white mt-1">{app.product_name}</div>
              <div className="text-[11px] font-mono text-slate-400">{app.product_code}</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Security / Access Tier</div>
              <div className="text-sm font-bold text-amber-300 mt-1">{app.restricted_access_tier}</div>
              <div className="text-[11px] text-slate-400">{app.profile_ownership} · {app.country}</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Provisioned Tenant</div>
              <div className="text-sm font-mono font-bold text-emerald-300 mt-1">{app.provisioned_tenant_code || 'NOT YET PROVISIONED'}</div>
              <div className="text-[11px] text-slate-400">Payment Verified: {app.payment_verified ? 'YES' : 'NO'}</div>
            </div>
          </div>

          {/* Institutional Profile Details */}
          <div className="gbs-panel p-4 grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div><span className="text-slate-400">Institution:</span> <strong className="text-white">{app.institution_name}</strong></div>
            <div><span className="text-slate-400">Official Email:</span> <strong className="text-white">{app.official_email}</strong></div>
            <div><span className="text-slate-400">Official Phone:</span> <strong className="text-white">{app.official_phone}</strong></div>
            <div><span className="text-slate-400">Location:</span> <span className="text-slate-200">{app.physical_address}, {app.region_or_state}, {app.country}</span></div>
            <div><span className="text-slate-400">Authorized Rep:</span> <span className="text-slate-200">{app.authorized_rep_name} ({app.authorized_rep_role})</span></div>
            <div><span className="text-slate-400">Registration #:</span> <span className="font-mono text-slate-200">{app.registration_number || '—'}</span></div>
          </div>

          {/* Developer Review & Decision Controls */}
          <div className="gbs-panel p-4 space-y-4">
            <h3 className="font-bold text-white text-sm flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-400" /> Developer Review &amp; Approval Commands
            </h3>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => runReviewAction('START_REVIEW')} className="gbs-btn-secondary text-xs py-1.5">
                Start Review
              </button>
              <button type="button" disabled={busy} onClick={() => runReviewAction('START_DOCUMENT_VERIFICATION')} className="gbs-btn-secondary text-xs py-1.5">
                Move to Document Verification
              </button>
              <button type="button" disabled={busy} onClick={() => runReviewAction('APPROVE')} className="gbs-btn-primary text-xs py-1.5 bg-emerald-600 hover:bg-emerald-500">
                <CheckCircle2 className="w-3.5 h-3.5" /> Approve Application
              </button>
            </div>

            <div className="grid md:grid-cols-3 gap-3 pt-2 border-t border-slate-800">
              <div className="space-y-2">
                <label className="gbs-label">Internal Review Note</label>
                <textarea rows={2} value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} placeholder="Private developer review note..." className="gbs-input" />
                <button type="button" disabled={busy || !internalNotes.trim()} onClick={() => runReviewAction('ADD_NOTE')} className="gbs-btn-secondary text-xs py-1">
                  Save Internal Note
                </button>
              </div>
              <div className="space-y-2">
                <label className="gbs-label">Request Corrections (Sent to Applicant)</label>
                <textarea rows={2} value={correctionFeedback} onChange={(e) => setCorrectionFeedback(e.target.value)} placeholder="Specify missing or incorrect details..." className="gbs-input" />
                <button
                  type="button"
                  disabled={busy || !correctionFeedback.trim()}
                  onClick={() => runReviewAction('REQUEST_CORRECTIONS', { applicantFeedback: correctionFeedback })}
                  className="gbs-btn-secondary text-xs py-1 border-amber-500/40 text-amber-300"
                >
                  <AlertTriangle className="w-3.5 h-3.5" /> Request Corrections
                </button>
              </div>
              <div className="space-y-2">
                <label className="gbs-label">Reject Application (Recorded Reason)</label>
                <textarea rows={2} value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} placeholder="Mandatory rejection reason..." className="gbs-input" />
                <button
                  type="button"
                  disabled={busy || !rejectionReason.trim()}
                  onClick={() => runReviewAction('REJECT', { reason: rejectionReason })}
                  className="gbs-btn-secondary text-xs py-1 border-red-500/40 text-red-300"
                >
                  <XCircle className="w-3.5 h-3.5" /> Reject Application
                </button>
              </div>
            </div>
          </div>

          {/* Payment Reconciliation & Idempotent Tenant Provisioning */}
          <div className="grid lg:grid-cols-2 gap-4">
            <form onSubmit={handleConfirmPayment} className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-sky-400" /> Verified Payment Reconciliation
              </h3>
              <p className="text-slate-400">Record gateway, bank transfer, or mobile money confirmation (never confirms unverified screenshots).</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <select value={payForm.provider} onChange={(e) => setPayForm((p) => ({ ...p, provider: e.target.value }))} className="gbs-input">
                  <option value="paystack">Paystack Gateway</option>
                  <option value="bank_transfer">Verified Bank Transfer</option>
                  <option value="mobile_money">Verified Mobile Money</option>
                  <option value="stripe">Stripe</option>
                  <option value="manual_verified">Manual Reconciled</option>
                </select>
                <select value={payForm.billingCycle} onChange={(e) => setPayForm((p) => ({ ...p, billingCycle: e.target.value }))} className="gbs-input">
                  <option value="4_MONTHS">4 Months</option>
                  <option value="8_MONTHS">8 Months</option>
                  <option value="12_MONTHS">12 Months</option>
                  <option value="LIFETIME">Lifetime</option>
                </select>
                <input required value={payForm.paymentReference} onChange={(e) => setPayForm((p) => ({ ...p, paymentReference: e.target.value }))} placeholder="Gateway / Bank Ref #" className="gbs-input font-mono" />
                <input required type="number" min="0" step="0.01" value={payForm.amountUsd} onChange={(e) => setPayForm((p) => ({ ...p, amountUsd: e.target.value }))} placeholder="Amount USD" className="gbs-input" />
              </div>
              <button type="submit" disabled={busy} className="gbs-btn-secondary text-xs border-emerald-500/40 text-emerald-300">
                Confirm Verified Payment
              </button>
            </form>

            <div className="gbs-panel p-4 space-y-3 border-sky-500/35">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <Rocket className="w-4 h-4 text-emerald-400" /> Automated Idempotent Tenant Provisioning
              </h3>
              <p className="text-slate-400">
                Creates the isolated tenant (or links an additional GBS product to an existing verified tenant), configures the 3-month (90-day) active period or paid renewal plan, issues administrator invitation, and verifies the product connection. Safe to retry after partial failures.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="gbs-label">Initial Active Usage Days (Default: 90 / 3 Months)</label>
                  <input type="number" min="1" max="365" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} className="gbs-input w-40 font-mono" />
                </div>
                <button type="button" disabled={busy} onClick={handleProvision} className="gbs-btn-primary text-xs bg-emerald-600 hover:bg-emerald-500">
                  <Rocket className="w-4 h-4" /> Provision Tenant &amp; Connect Product
                </button>
              </div>
            </div>
          </div>

          {/* Private Vault Documents Inspection */}
          <div className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-400" /> Submitted Institutional Documents ({detail.documents?.length || 0})
            </h3>
            {(detail.documents || []).map((doc) => (
              <div key={doc.id} className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-white">{doc.document_name} <span className="text-slate-400 font-normal">({doc.original_filename})</span></div>
                  <div className="text-slate-400 font-mono text-[11px]">
                    Category: {doc.document_category} · Status: <strong className="text-sky-300">{doc.verification_status}</strong> · Scan: {doc.malware_scan_status} · SHA-256: {String(doc.sha256_checksum || '').slice(0, 16)}…
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => openSignedDoc(doc.id)} className="gbs-btn-secondary py-1 px-2 text-[11px]">
                    <ExternalLink className="w-3 h-3" /> Signed View
                  </button>
                  <button type="button" disabled={busy} onClick={() => handleVerifyDocument(doc.id, 'VERIFIED')} className="gbs-btn-secondary py-1 px-2 text-[11px] border-emerald-500/40 text-emerald-300">
                    Verify
                  </button>
                  <button type="button" disabled={busy} onClick={() => handleVerifyDocument(doc.id, 'REJECTED')} className="gbs-btn-secondary py-1 px-2 text-[11px] border-red-500/40 text-red-300">
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Submitted Dynamic Form Responses */}
          {detail.form && (
            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <Layers className="w-4 h-4 text-sky-400" /> Submitted Dynamic Onboarding Responses ({detail.form.templateName} v{detail.form.versionNumber})
              </h3>
              <DynamicFormRenderer
                sections={detail.form.sections}
                fields={detail.form.fields}
                conditionalRules={detail.form.conditionalRules}
                responses={detail.responses || {}}
                readOnly
              />
            </div>
          )}

          {/* Status History & Provisioning Jobs */}
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="gbs-panel p-4 space-y-2">
              <h4 className="font-bold text-white">Immutable Status History ({detail.statusHistory?.length || 0})</h4>
              {(detail.statusHistory || []).map((h) => (
                <div key={h.id} className="p-2 rounded bg-slate-900/70 border border-slate-800">
                  <div className="font-bold text-sky-300">{h.previous_status || 'START'} → {h.new_status} <span className="text-slate-400 font-normal">({h.changed_by_actor_type})</span></div>
                  <div className="text-slate-300">{h.reason}</div>
                </div>
              ))}
            </div>
            <div className="gbs-panel p-4 space-y-2">
              <h4 className="font-bold text-white">Connected GBS Products &amp; Provisioning Jobs</h4>
              {(detail.productConnections || []).map((c) => (
                <div key={c.id} className="p-2 rounded bg-slate-900/70 border border-emerald-500/30">
                  <div className="font-bold text-emerald-300">{c.product_name} ({c.connection_status})</div>
                  <div className="text-slate-400 font-mono text-[11px]">{c.access_url}</div>
                </div>
              ))}
              {(detail.provisioningJobs || []).map((j) => (
                <div key={j.id} className="p-2 rounded bg-slate-900/70 border border-slate-800 font-mono text-[11px]">
                  Job {j.status} · Attempts: {j.attempts} · Key: {j.idempotency_key}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
