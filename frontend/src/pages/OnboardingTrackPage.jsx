import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  FileUp,
  Layers,
  Save,
  Search,
  Send
} from 'lucide-react';
import DynamicFormRenderer from '../components/onboarding/DynamicFormRenderer';
import { apiRequest } from '../services/api';

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read file.'));
    reader.readAsDataURL(file);
  });
}

export default function OnboardingTrackPage() {
  const [referenceNumber, setReferenceNumber] = useState('');
  const [resumeToken, setResumeToken] = useState('');
  const [detail, setDetail] = useState(null);
  const [responses, setResponses] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('gbs_last_onboarding_draft') || 'null');
      if (saved?.referenceNumber && saved?.resumeToken) {
        setReferenceNumber(saved.referenceNumber);
        setResumeToken(saved.resumeToken);
      }
    } catch (_) {}
  }, []);

  const loadApplication = async (refNum = referenceNumber, token = resumeToken) => {
    if (!refNum.trim() || !token.trim()) return;
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const res = await apiRequest('/onboarding/applications/track', {
        method: 'POST',
        body: { referenceNumber: refNum.trim(), resumeToken: token.trim() }
      });
      setDetail(res);
      setResponses(res.responses || {});
    } catch (ex) {
      setDetail(null);
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const handleTrackSubmit = (e) => {
    e.preventDefault();
    loadApplication();
  };

  const canEdit = detail && ['DRAFT', 'IN_PROGRESS', 'CORRECTION_REQUIRED'].includes(detail.application?.status);

  const handleSaveEdits = async () => {
    if (!detail) return;
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      await apiRequest(`/onboarding/applications/${encodeURIComponent(detail.application.referenceNumber)}/draft`, {
        method: 'PATCH',
        headers: { 'x-onboarding-resume-token': resumeToken.trim() },
        body: { resumeToken: resumeToken.trim(), responses }
      });
      setMsg('Draft updates saved cleanly.');
      await loadApplication();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const handleResubmit = async () => {
    if (!detail) return;
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      await apiRequest(`/onboarding/applications/${encodeURIComponent(detail.application.referenceNumber)}/draft`, {
        method: 'PATCH',
        headers: { 'x-onboarding-resume-token': resumeToken.trim() },
        body: { resumeToken: resumeToken.trim(), responses }
      });
      const res = await apiRequest(`/onboarding/applications/${encodeURIComponent(detail.application.referenceNumber)}/submit`, {
        method: 'POST',
        headers: { 'x-onboarding-resume-token': resumeToken.trim() },
        body: {
          resumeToken: resumeToken.trim(),
          termsAccepted: true,
          privacyAccepted: true,
          dataProtectionConsent: true
        }
      });
      setMsg(res.message || `Application ${res.status} successfully.`);
      await loadApplication();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadDoc = async (docCategory, docLabel, file) => {
    if (!file || !detail) return;
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const contentBase64 = await fileToBase64(file);
      await apiRequest(`/onboarding/applications/${encodeURIComponent(detail.application.referenceNumber)}/documents`, {
        method: 'POST',
        headers: { 'x-onboarding-resume-token': resumeToken.trim() },
        body: {
          resumeToken: resumeToken.trim(),
          documentCategory: docCategory,
          documentName: docLabel,
          originalFilename: file.name,
          mimeType: file.type || 'application/pdf',
          contentBase64
        }
      });
      setMsg(`Uploaded replacement/supporting document "${file.name}".`);
      await loadApplication();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const openSignedDocument = async (docId) => {
    if (!detail) return;
    try {
      const res = await apiRequest(
        `/onboarding/applications/${encodeURIComponent(detail.application.referenceNumber)}/documents/${docId}/signed-url`,
        {
          method: 'POST',
          headers: { 'x-onboarding-resume-token': resumeToken.trim() },
          body: { resumeToken: resumeToken.trim() }
        }
      );
      if (res.downloadPath) {
        window.open(res.downloadPath, '_blank', 'noopener,noreferrer');
      }
    } catch (ex) {
      setErr(ex.message);
    }
  };

  return (
    <div className="min-h-screen bg-gbs-950 text-slate-100 p-4 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link to="/onboarding" className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Universal Onboarding Portal
          </Link>
          <Link to="/" className="gbs-btn-secondary text-xs py-1.5">Public Portal</Link>
        </div>

        <form onSubmit={handleTrackSubmit} className="gbs-panel p-6 space-y-4 text-xs">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-500/40 flex items-center justify-center text-sky-300">
              <Search className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-white">Application Status Tracker &amp; Draft Resume</h1>
              <p className="text-slate-400">Enter your private Reference Number and Resume Token to track verification progress, resume saved drafts, or respond to Developer correction requests.</p>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="gbs-label">Application Reference Number</label>
              <input
                required
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                placeholder="GBS-ONB-2026-..."
                className="gbs-input font-mono"
              />
            </div>
            <div>
              <label className="gbs-label">Private Resume Token</label>
              <input
                required
                value={resumeToken}
                onChange={(e) => setResumeToken(e.target.value)}
                placeholder="GBS-RES-..."
                className="gbs-input font-mono"
              />
            </div>
            <div className="flex items-end">
              <button type="submit" disabled={busy} className="gbs-btn-primary w-full text-xs">
                <Search className="w-4 h-4" /> {busy ? 'Looking up...' : 'Load Application'}
              </button>
            </div>
          </div>
        </form>

        {err && <div className="p-3.5 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}
        {msg && <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}

        {detail && (
          <div className="space-y-5 text-xs">
            {/* Status Summary */}
            <div className="gbs-panel p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-slate-400 font-mono">{detail.application.referenceNumber}</div>
                  <h2 className="text-lg font-extrabold text-white">
                    {detail.institutionProfile.institutionName} — {detail.application.productName}
                  </h2>
                </div>
                <span className={`px-3 py-1 rounded-full font-bold text-xs border ${
                  detail.application.status === 'ACTIVE' || detail.application.status === 'APPROVED'
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                    : detail.application.status === 'CORRECTION_REQUIRED' || detail.application.status === 'REJECTED'
                      ? 'bg-red-500/20 border-red-500/40 text-red-200'
                      : 'bg-sky-500/20 border-sky-500/40 text-sky-200'
                }`}>
                  {detail.application.status}
                </span>
              </div>

              {detail.application.correctionNotes && (
                <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 text-amber-300">
                    <AlertTriangle className="w-4 h-4" /> GBS Developer Correction Request
                  </div>
                  <div>{detail.application.correctionNotes}</div>
                </div>
              )}

              {detail.application.rejectionReason && (
                <div className="p-4 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 space-y-1">
                  <div className="font-bold">Recorded Rejection Reason</div>
                  <div>{detail.application.rejectionReason}</div>
                </div>
              )}

              <div className="grid sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="text-slate-400">Category</div>
                  <div className="font-bold text-white mt-0.5">{detail.institutionProfile.categoryCode}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="text-slate-400">Completion</div>
                  <div className="font-bold text-sky-300 mt-0.5">{detail.application.completionPercent}%</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="text-slate-400">Renewal Plan</div>
                  <div className="font-bold text-white mt-0.5">{detail.application.selectedBillingCycle}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="text-slate-400">Payment Verified</div>
                  <div className="font-bold text-emerald-300 mt-0.5">{detail.application.paymentVerified ? 'VERIFIED' : 'NOT YET'}</div>
                </div>
              </div>
            </div>

            {/* Editable or Read-Only Dynamic Form */}
            {detail.form && (
              <div className="gbs-panel p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-bold text-white text-sm flex items-center gap-2">
                    <Layers className="w-4 h-4 text-sky-400" /> Submitted Onboarding Details {canEdit ? '(Editable)' : '(Locked Under Review)'}
                  </h3>
                  {canEdit && (
                    <div className="flex gap-2">
                      <button type="button" onClick={handleSaveEdits} disabled={busy} className="gbs-btn-secondary text-xs py-1.5">
                        <Save className="w-3.5 h-3.5" /> Save Progress
                      </button>
                      <button type="button" onClick={handleResubmit} disabled={busy} className="gbs-btn-primary text-xs py-1.5 bg-emerald-600 hover:bg-emerald-500">
                        <Send className="w-3.5 h-3.5" /> {detail.application.status === 'CORRECTION_REQUIRED' ? 'Resubmit Corrections' : 'Submit Application'}
                      </button>
                    </div>
                  )}
                </div>

                <DynamicFormRenderer
                  sections={detail.form.sections}
                  fields={detail.form.fields}
                  conditionalRules={detail.form.conditionalRules}
                  responses={responses}
                  onChange={setResponses}
                  fieldErrors={detail.evaluation?.fieldErrors || []}
                  readOnly={!canEdit}
                />
              </div>
            )}

            {/* Private Documents */}
            <div className="gbs-panel p-5 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <FileText className="w-4 h-4 text-sky-400" /> Supporting Vault Documents ({detail.documents?.length || 0})
              </h3>
              <div className="space-y-2">
                {(detail.documents || []).map((doc) => (
                  <div key={doc.id} className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-white">{doc.document_name} <span className="text-slate-400 font-normal">({doc.original_filename})</span></div>
                      <div className="text-slate-400">
                        Status: <strong className={doc.verification_status === 'VERIFIED' ? 'text-emerald-300' : 'text-amber-300'}>{doc.verification_status}</strong> · v{doc.version_number} · Scan: {doc.malware_scan_status}
                      </div>
                      {doc.review_notes && <div className="text-amber-200 mt-0.5">Reviewer Note: {doc.review_notes}</div>}
                    </div>
                    <button type="button" onClick={() => openSignedDocument(doc.id)} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                      <ExternalLink className="w-3.5 h-3.5" /> Secure Temp View
                    </button>
                  </div>
                ))}
              </div>

              {canEdit && detail.form?.requiredDocuments?.length > 0 && (
                <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-2">
                  {detail.form.requiredDocuments.map((spec) => (
                    <label key={spec.key} className="gbs-btn-secondary text-[11px] py-1.5 cursor-pointer">
                      <FileUp className="w-3.5 h-3.5" /> Upload {spec.label}
                      <input
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleUploadDoc(spec.key, spec.label, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Workflow Status History */}
            <div className="gbs-panel p-5 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <Clock className="w-4 h-4 text-sky-400" /> Verified Status Timeline
              </h3>
              <div className="space-y-2">
                {(detail.statusHistory || []).map((h, i) => (
                  <div key={i} className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800 flex flex-wrap justify-between gap-2">
                    <div>
                      <span className="font-bold text-sky-300">{h.new_status}</span>
                      <span className="text-slate-400 ml-2">({h.changed_by_actor_type})</span>
                      <div className="text-slate-300 mt-0.5">{h.reason}</div>
                    </div>
                    <div className="text-slate-500 font-mono">{h.created_at ? new Date(h.created_at).toLocaleString() : '—'}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
