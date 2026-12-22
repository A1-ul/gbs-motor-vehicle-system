import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Copy,
  FileUp,
  Layers,
  Lock,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles
} from 'lucide-react';
import DynamicFormRenderer, { computeClientVisibility } from '../components/onboarding/DynamicFormRenderer';
import { apiRequest } from '../services/api';

const STEP_LABELS = [
  '1. Institution & GBS System',
  '2. Dynamic Onboarding Form',
  '3. Private Document Vault',
  '4. Review, Consent & Submit'
];

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export default function UniversalOnboardingPage() {
  const [step, setStep] = useState(1);
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [resolvedForm, setResolvedForm] = useState(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Step 1: Institutional Identification & Product Selection
  const [identity, setIdentity] = useState({
    categoryCode: 'SCHOOL',
    productCode: 'GBS_SCHOOL',
    institutionName: '',
    ownershipClassification: 'Private',
    authorizationStatus: 'REGISTERED',
    country: 'Ghana',
    countryCode: 'GH',
    regionOrState: 'Greater Accra',
    districtOrArea: 'Accra Metropolitan',
    physicalAddress: '',
    officialEmail: '',
    officialPhone: '',
    website: '',
    registrationNumber: '',
    taxOrLicenseNumber: '',
    authorizedRepName: '',
    authorizedRepRole: 'Chief Administrator',
    authorizedRepEmail: '',
    authorizedRepPhone: '',
    administratorName: '',
    administratorEmail: '',
    administratorPhone: '',
    adminPassword: '',
    selectedPlanCode: 'PRO_ENGINEERING',
    selectedBillingCycle: '4_MONTHS'
  });

  // Active Application Draft State
  const [draftSession, setDraftSession] = useState(null); // { applicationId, referenceNumber, resumeToken, status }
  const [responses, setResponses] = useState({});
  const [uploadedDocs, setUploadedDocs] = useState([]);
  const [fieldErrors, setFieldErrors] = useState([]);
  const [missingDocs, setMissingDocs] = useState([]);
  const [completionPercent, setCompletionPercent] = useState(0);

  // Step 4 Consent
  const [consent, setConsent] = useState({
    termsAccepted: false,
    privacyAccepted: false,
    dataProtectionConsent: false
  });
  const [submittedReceipt, setSubmittedReceipt] = useState(null);

  useEffect(() => {
    setLoadingCatalog(true);
    Promise.all([
      apiRequest('/onboarding/categories'),
      apiRequest('/onboarding/products')
    ])
      .then(([catRes, prodRes]) => {
        setCategories(catRes.categories || []);
        setProducts(prodRes.products || []);
      })
      .catch((e) => setErr(e.message))
      .finally(() => setLoadingCatalog(false));
  }, []);

  const compatibleProducts = useMemo(() => {
    if (!identity.categoryCode) return products;
    return products.filter((p) => {
      const list = Array.isArray(p.supported_institution_types) ? p.supported_institution_types : [];
      return list.length === 0 || list.includes(identity.categoryCode);
    });
  }, [products, identity.categoryCode]);

  const selectedCategory = useMemo(
    () => categories.find((c) => c.code === identity.categoryCode) || null,
    [categories, identity.categoryCode]
  );

  // Keep productCode synchronized when institution category changes
  useEffect(() => {
    if (compatibleProducts.length > 0 && !compatibleProducts.some((p) => p.product_code === identity.productCode)) {
      setIdentity((prev) => ({ ...prev, productCode: compatibleProducts[0].product_code }));
    }
  }, [compatibleProducts, identity.productCode]);

  // Load dynamic form preview whenever category or product changes
  useEffect(() => {
    if (!identity.productCode || !identity.categoryCode) return;
    apiRequest(
      `/onboarding/form-schema?productCode=${encodeURIComponent(identity.productCode)}&categoryCode=${encodeURIComponent(identity.categoryCode)}&countryCode=${encodeURIComponent(identity.countryCode || 'GH')}`
    )
      .then((res) => setResolvedForm(res.form || null))
      .catch(() => setResolvedForm(null));
  }, [identity.productCode, identity.categoryCode, identity.countryCode]);

  const effectiveRequiredDocs = useMemo(() => {
    const base = Array.isArray(resolvedForm?.requiredDocuments) ? resolvedForm.requiredDocuments : [];
    const { extraRequiredDocs } = computeClientVisibility(
      resolvedForm?.sections || [],
      resolvedForm?.fields || [],
      resolvedForm?.conditionalRules || [],
      responses
    );
    const merged = base.map((d) => ({
      ...d,
      required: Boolean(d.required) || extraRequiredDocs.has(d.key)
    }));
    for (const k of extraRequiredDocs) {
      if (!merged.some((d) => d.key === k)) merged.push({ key: k, label: k, required: true });
    }
    return merged;
  }, [resolvedForm, responses]);

  const updateId = (k, v) => setIdentity((p) => ({ ...p, [k]: v }));

  const handleStartOrContinueStep1 = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    if (draftSession) {
      setStep(2);
      return;
    }
    setBusy(true);
    try {
      const payload = {
        ...identity,
        authorizedRepEmail: identity.authorizedRepEmail || identity.officialEmail,
        authorizedRepPhone: identity.authorizedRepPhone || identity.officialPhone,
        administratorName: identity.administratorName || identity.authorizedRepName,
        administratorEmail: identity.administratorEmail || identity.officialEmail,
        administratorPhone: identity.administratorPhone || identity.officialPhone,
        responses
      };
      if (!payload.adminPassword) delete payload.adminPassword;
      if (!payload.website) delete payload.website;

      const res = await apiRequest('/onboarding/applications', { method: 'POST', body: payload });
      const sess = {
        applicationId: res.applicationId,
        referenceNumber: res.referenceNumber,
        resumeToken: res.resumeToken,
        status: res.status
      };
      setDraftSession(sess);
      setCompletionPercent(res.completionPercent || 0);
      try {
        localStorage.setItem('gbs_last_onboarding_draft', JSON.stringify(sess));
      } catch (_) {}
      setMsg(`Application draft ${res.referenceNumber} created! Save your reference number and resume token to continue anytime.`);
      setStep(2);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDraft = async (advanceToStep = null) => {
    if (!draftSession) return;
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const res = await apiRequest(`/onboarding/applications/${encodeURIComponent(draftSession.referenceNumber)}/draft`, {
        method: 'PATCH',
        headers: { 'x-onboarding-resume-token': draftSession.resumeToken },
        body: {
          resumeToken: draftSession.resumeToken,
          responses,
          selectedPlanCode: identity.selectedPlanCode,
          selectedBillingCycle: identity.selectedBillingCycle,
          ...consent
        }
      });
      setCompletionPercent(res.completionPercent || 0);
      setFieldErrors(res.evaluation?.fieldErrors || []);
      setMissingDocs(res.evaluation?.missingDocuments || []);
      setMsg(`Draft saved (${res.completionPercent || 0}% complete). You may resume later from the Application Tracker.`);
      if (advanceToStep) setStep(advanceToStep);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDocumentUpload = async (docCategory, docLabel, file) => {
    if (!file || !draftSession) return;
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const contentBase64 = await fileToBase64(file);
      const res = await apiRequest(`/onboarding/applications/${encodeURIComponent(draftSession.referenceNumber)}/documents`, {
        method: 'POST',
        headers: { 'x-onboarding-resume-token': draftSession.resumeToken },
        body: {
          resumeToken: draftSession.resumeToken,
          documentCategory: docCategory,
          documentName: docLabel,
          originalFilename: file.name,
          mimeType: file.type || 'application/pdf',
          contentBase64
        }
      });
      setUploadedDocs((prev) => [res.document, ...prev]);
      setMsg(`Uploaded "${file.name}" securely into the private GBS Document Vault (SHA-256 verified, Malware Scan: ${res.document.malware_scan_status}).`);
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const handleFinalSubmit = async (e) => {
    e.preventDefault();
    if (!draftSession) return;
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      // Save latest draft first so responses are synchronized
      await apiRequest(`/onboarding/applications/${encodeURIComponent(draftSession.referenceNumber)}/draft`, {
        method: 'PATCH',
        headers: { 'x-onboarding-resume-token': draftSession.resumeToken },
        body: {
          resumeToken: draftSession.resumeToken,
          responses,
          selectedPlanCode: identity.selectedPlanCode,
          selectedBillingCycle: identity.selectedBillingCycle,
          ...consent
        }
      });

      const res = await apiRequest(`/onboarding/applications/${encodeURIComponent(draftSession.referenceNumber)}/submit`, {
        method: 'POST',
        headers: { 'x-onboarding-resume-token': draftSession.resumeToken },
        body: {
          resumeToken: draftSession.resumeToken,
          ...consent,
          ...(identity.adminPassword ? { adminPassword: identity.adminPassword } : {})
        }
      });
      setSubmittedReceipt(res);
      setCompletionPercent(100);
      setFieldErrors([]);
      setMissingDocs([]);
    } catch (ex) {
      setErr(ex.message);
      if (ex.details?.fieldErrors) setFieldErrors(ex.details.fieldErrors);
      if (ex.details?.missingDocuments) setMissingDocs(ex.details.missingDocuments);
    } finally {
      setBusy(false);
    }
  };

  const copyCredentials = () => {
    if (!draftSession) return;
    navigator.clipboard?.writeText(`Reference: ${draftSession.referenceNumber}\nResume Token: ${draftSession.resumeToken}`).catch(() => {});
    setMsg('Copied reference number and resume token to clipboard.');
  };

  return (
    <div className="min-h-screen bg-gbs-950 text-slate-100 p-4 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" /> Return to GBS Public Portal
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/onboarding/track" className="gbs-btn-secondary text-xs py-1.5">
              <Search className="w-3.5 h-3.5" /> Track / Resume Application
            </Link>
            <Link to="/login" className="gbs-btn-secondary text-xs py-1.5 border-sky-500/40 text-sky-300">
              Sign In
            </Link>
          </div>
        </div>

        {/* Header Banner */}
        <div className="gbs-panel p-6 border-sky-500/35 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-sky-500/20 border border-sky-500/40 flex items-center justify-center text-sky-300 shrink-0">
                <Layers className="w-6 h-6" />
              </div>
              <div>
                <div className="text-[11px] font-bold tracking-widest uppercase text-sky-400">
                  GBS Universal Institutional Onboarding Engine (UIOE)
                </div>
                <h1 className="text-2xl font-extrabold text-white">
                  Register Any Institution onto Any GBS Management System
                </h1>
                <p className="text-xs text-slate-300 mt-1 max-w-2xl">
                  One central intelligent onboarding platform for Schools, Hospitals, Police &amp; Correctional Agencies, Universities, Automotive Centers, Companies &amp; Financial Institutions. Forms, conditional sections, and supporting documents adapt automatically to your institution type and chosen GBS product.
                </p>
              </div>
            </div>
            <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 max-w-xs">
              <div className="font-bold flex items-center gap-1.5 text-amber-300">
                <Lock className="w-3.5 h-3.5" /> 3-Month Usage + Data-Safe Lock Policy
              </div>
              <div className="mt-0.5">
                Approved tenants receive <strong>3 months (90 days)</strong> active usage. After 3 months, <strong>all data is safely preserved</strong> and workspace locks until renewed via <strong>4-Month, 8-Month, 12-Month, or Lifetime</strong> plan.
              </div>
            </div>
          </div>

          {/* Stepper Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2">
            {STEP_LABELS.map((label, idx) => {
              const sNum = idx + 1;
              const active = step === sNum;
              const done = step > sNum || Boolean(submittedReceipt);
              return (
                <button
                  key={label}
                  type="button"
                  disabled={sNum > 1 && !draftSession}
                  onClick={() => (sNum === 1 || draftSession) && setStep(sNum)}
                  className={`px-3 py-2 rounded-lg border text-left text-xs transition ${
                    active
                      ? 'bg-sky-500/20 border-sky-400 text-white font-bold'
                      : done
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                        : 'bg-slate-900/60 border-slate-800 text-slate-400 disabled:opacity-50'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {draftSession && (
            <div className="p-3 rounded-lg bg-slate-900/90 border border-sky-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5">
                <span className="text-slate-400">Reference Number: </span>
                <span className="font-mono font-bold text-white">{draftSession.referenceNumber}</span>
                <span className="mx-2 text-slate-600">|</span>
                <span className="text-slate-400">Resume Token: </span>
                <span className="font-mono text-sky-300">{draftSession.resumeToken}</span>
                <span className="mx-2 text-slate-600">|</span>
                <span className="text-emerald-300 font-semibold">{completionPercent}% Complete</span>
              </div>
              <button type="button" onClick={copyCredentials} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                <Copy className="w-3.5 h-3.5" /> Copy Save Credentials
              </button>
            </div>
          )}
        </div>

        {err && <div className="p-3.5 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}
        {msg && <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}

        {/* Final Submitted Receipt */}
        {submittedReceipt ? (
          <div className="gbs-panel p-6 border-emerald-500/40 space-y-4 text-xs">
            <div className="flex items-center gap-2 text-emerald-300 text-lg font-extrabold">
              <CheckCircle2 className="w-6 h-6" /> Application Submitted for GBS Developer Verification
            </div>
            <p className="text-slate-200">{submittedReceipt.message}</p>
            <div className="grid sm:grid-cols-3 gap-3">
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-slate-400">Application Reference</div>
                <div className="font-mono font-bold text-white text-sm mt-1">{submittedReceipt.referenceNumber}</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-slate-400">Workflow Status</div>
                <div className="font-bold text-emerald-300 text-sm mt-1">{submittedReceipt.status}</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                <div className="text-slate-400">Resume / Tracking Token</div>
                <div className="font-mono text-sky-300 mt-1 break-all">{draftSession?.resumeToken}</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <Link to="/onboarding/track" className="gbs-btn-primary text-xs">
                <Search className="w-4 h-4" /> Open Application Status Tracker
              </Link>
              <Link to="/" className="gbs-btn-secondary text-xs">Return to Public Portal</Link>
            </div>
          </div>
        ) : (
          <>
            {/* STEP 1: INSTITUTION IDENTIFICATION & GBS PRODUCT SELECTION */}
            {step === 1 && (
              <form onSubmit={handleStartOrContinueStep1} className="gbs-panel p-6 space-y-6 text-xs">
                <div className="space-y-3">
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-sky-400" /> Step 1A: Select Institution Type &amp; GBS System
                  </h2>
                  {loadingCatalog ? (
                    <div className="text-slate-400">Loading official GBS product catalog...</div>
                  ) : (
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <label className="gbs-label">Institution Category *</label>
                        <select
                          disabled={Boolean(draftSession)}
                          value={identity.categoryCode}
                          onChange={(e) => updateId('categoryCode', e.target.value)}
                          className="gbs-input"
                        >
                          {categories.map((c) => (
                            <option key={c.code} value={c.code}>{c.display_name} ({c.governance_group})</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="gbs-label">GBS Product / System *</label>
                        <select
                          disabled={Boolean(draftSession)}
                          value={identity.productCode}
                          onChange={(e) => updateId('productCode', e.target.value)}
                          className="gbs-input"
                        >
                          {compatibleProducts.map((p) => (
                            <option key={p.product_code} value={p.product_code}>{p.product_name}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  {resolvedForm?.restrictedDataNotice && (
                    <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 flex items-start gap-2">
                      <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>{resolvedForm.restrictedDataNotice}</span>
                    </div>
                  )}

                  {resolvedForm && (
                    <div className="p-3 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-100 flex items-start gap-2">
                      <Sparkles className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">Dynamic Form Matched: {resolvedForm.templateName} (v{resolvedForm.versionNumber})</div>
                        <div className="text-slate-300 mt-0.5">{resolvedForm.submissionInstructions}</div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-3 border-t border-slate-800 pt-4">
                  <h2 className="text-base font-bold text-white">Step 1B: Institutional Identity &amp; Authorized Contacts</h2>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="gbs-label">Institution / Organization Name *</label>
                      <input required value={identity.institutionName} onChange={(e) => updateId('institutionName', e.target.value)} className="gbs-input" placeholder="e.g. Korle Bu Medical Center / Achimota High School" />
                    </div>
                    <div>
                      <label className="gbs-label">Ownership / Governance *</label>
                      <select value={identity.ownershipClassification} onChange={(e) => updateId('ownershipClassification', e.target.value)} className="gbs-input">
                        {(selectedCategory?.default_ownership_options || ['Government', 'Private', 'Public', 'NGO']).map((o) => (
                          <option key={o} value={o}>{o}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="gbs-label">Country *</label>
                      <input required value={identity.country} onChange={(e) => updateId('country', e.target.value)} className="gbs-input" />
                    </div>
                    <div>
                      <label className="gbs-label">Region / State / Province *</label>
                      <input required value={identity.regionOrState} onChange={(e) => updateId('regionOrState', e.target.value)} className="gbs-input" />
                    </div>
                    <div>
                      <label className="gbs-label">District / Administrative Area</label>
                      <input value={identity.districtOrArea} onChange={(e) => updateId('districtOrArea', e.target.value)} className="gbs-input" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="gbs-label">Physical Address *</label>
                      <input required value={identity.physicalAddress} onChange={(e) => updateId('physicalAddress', e.target.value)} className="gbs-input" />
                    </div>
                    <div>
                      <label className="gbs-label">Official Website (optional)</label>
                      <input value={identity.website} onChange={(e) => updateId('website', e.target.value)} className="gbs-input" placeholder="https://..." />
                    </div>
                    <div>
                      <label className="gbs-label">Official Email *</label>
                      <input required type="email" value={identity.officialEmail} onChange={(e) => updateId('officialEmail', e.target.value)} className="gbs-input" />
                    </div>
                    <div>
                      <label className="gbs-label">Official Phone *</label>
                      <input required value={identity.officialPhone} onChange={(e) => updateId('officialPhone', e.target.value)} className="gbs-input" placeholder="+233..." />
                    </div>
                    <div>
                      <label className="gbs-label">Registration / Charter Number</label>
                      <input value={identity.registrationNumber} onChange={(e) => updateId('registrationNumber', e.target.value)} className="gbs-input" />
                    </div>
                    <div>
                      <label className="gbs-label">Authorized Representative Name *</label>
                      <input required value={identity.authorizedRepName} onChange={(e) => updateId('authorizedRepName', e.target.value)} className="gbs-input" />
                    </div>
                    <div>
                      <label className="gbs-label">Representative Position / Office *</label>
                      <input required value={identity.authorizedRepRole} onChange={(e) => updateId('authorizedRepRole', e.target.value)} className="gbs-input" />
                    </div>
                    <div>
                      <label className="gbs-label">Preferred Post-3-Month Renewal Plan</label>
                      <select value={identity.selectedBillingCycle} onChange={(e) => updateId('selectedBillingCycle', e.target.value)} className="gbs-input">
                        <option value="4_MONTHS">4 Months Renewal Plan</option>
                        <option value="8_MONTHS">8 Months Renewal Plan</option>
                        <option value="12_MONTHS">12 Months Renewal Plan</option>
                        <option value="LIFETIME">Lifetime Subscription (Never Expires)</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="gbs-label">Initial Administrator Password (for provisioned Tenant Admin account)</label>
                      <input
                        type="password"
                        value={identity.adminPassword}
                        onChange={(e) => updateId('adminPassword', e.target.value)}
                        className="gbs-input"
                        placeholder="Min 8 chars, upper, lower, digit, symbol (optional now)"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button type="submit" disabled={busy} className="gbs-btn-primary text-xs">
                    {busy ? 'Creating Secure Application Draft...' : 'Save & Continue to Dynamic Form'} <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </form>
            )}

            {/* STEP 2: DYNAMIC PRODUCT & INSTITUTION-SPECIFIC FORM */}
            {step === 2 && resolvedForm && (
              <div className="gbs-panel p-6 space-y-5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-white">{resolvedForm.templateName}</h2>
                    <p className="text-slate-400">Conditional questions appear automatically based on your answers. Save anytime to continue later.</p>
                  </div>
                  <button type="button" onClick={() => handleSaveDraft(null)} disabled={busy} className="gbs-btn-secondary text-xs">
                    <Save className="w-3.5 h-3.5" /> Save Draft &amp; Continue Later
                  </button>
                </div>

                <DynamicFormRenderer
                  sections={resolvedForm.sections}
                  fields={resolvedForm.fields}
                  conditionalRules={resolvedForm.conditionalRules}
                  responses={responses}
                  onChange={setResponses}
                  fieldErrors={fieldErrors}
                />

                <div className="flex flex-wrap justify-between gap-2 pt-2">
                  <button type="button" onClick={() => setStep(1)} className="gbs-btn-secondary text-xs">
                    <ArrowLeft className="w-3.5 h-3.5" /> Back
                  </button>
                  <button type="button" onClick={() => handleSaveDraft(3)} disabled={busy} className="gbs-btn-primary text-xs">
                    {busy ? 'Saving...' : 'Save & Proceed to Private Document Vault'} <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: PRIVATE INSTITUTIONAL DOCUMENT VAULT */}
            {step === 3 && resolvedForm && (
              <div className="gbs-panel p-6 space-y-5 text-xs">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <FileUp className="w-4 h-4 text-sky-400" /> Step 3: Private Supporting Document Upload
                  </h2>
                  <p className="text-slate-400 mt-1">
                    Documents are scanned, SHA-256 hashed, and stored privately outside public web URLs. Accepted formats: PDF, PNG, JPEG, WEBP, DOCX (max 10 MB).
                  </p>
                </div>

                <div className="space-y-3">
                  {effectiveRequiredDocs.map((docSpec) => {
                    const matched = uploadedDocs.filter((d) => d.document_category === docSpec.key);
                    return (
                      <div key={docSpec.key} className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="font-bold text-white">
                            {docSpec.label}
                            {docSpec.required ? (
                              <span className="ml-2 px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 text-[10px]">REQUIRED</span>
                            ) : (
                              <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px]">OPTIONAL</span>
                            )}
                          </div>
                          {matched.length > 0 ? (
                            <div className="text-emerald-300 mt-1">
                              Uploaded: <strong>{matched[0].original_filename}</strong> (v{matched[0].version_number} · Scan: {matched[0].malware_scan_status})
                            </div>
                          ) : (
                            <div className="text-slate-400 mt-1">No document uploaded yet.</div>
                          )}
                        </div>
                        <label className="gbs-btn-secondary text-xs cursor-pointer">
                          <FileUp className="w-3.5 h-3.5" /> {matched.length > 0 ? 'Upload New Version' : 'Select & Upload File'}
                          <input
                            type="file"
                            accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) handleDocumentUpload(docSpec.key, docSpec.label, file);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap justify-between gap-2 pt-2">
                  <button type="button" onClick={() => setStep(2)} className="gbs-btn-secondary text-xs">
                    <ArrowLeft className="w-3.5 h-3.5" /> Back to Dynamic Form
                  </button>
                  <button type="button" onClick={() => handleSaveDraft(4)} disabled={busy} className="gbs-btn-primary text-xs">
                    Continue to Review &amp; Submit <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 4: REVIEW, TERMS/PRIVACY CONSENT & SUBMISSION */}
            {step === 4 && (
              <form onSubmit={handleFinalSubmit} className="gbs-panel p-6 space-y-5 text-xs">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" /> Step 4: Review Application &amp; Accept Privacy / Compliance Consent
                </h2>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1.5">
                    <div className="font-bold text-sky-300">Institutional Profile</div>
                    <div><strong>Name:</strong> {identity.institutionName}</div>
                    <div><strong>Category:</strong> {identity.categoryCode} ({identity.ownershipClassification})</div>
                    <div><strong>GBS Product:</strong> {resolvedForm?.product?.productName || identity.productCode}</div>
                    <div><strong>Location:</strong> {identity.physicalAddress}, {identity.regionOrState}, {identity.country}</div>
                    <div><strong>Official Email:</strong> {identity.officialEmail}</div>
                    <div><strong>Renewal Plan Selection:</strong> {identity.selectedBillingCycle}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1.5">
                    <div className="font-bold text-sky-300">Uploaded Vault Documents ({uploadedDocs.length})</div>
                    {uploadedDocs.length === 0 ? (
                      <div className="text-amber-300">No documents uploaded yet.</div>
                    ) : (
                      uploadedDocs.map((d) => (
                        <div key={d.id} className="flex justify-between gap-2 text-slate-300">
                          <span>{d.document_name}</span>
                          <span className="text-emerald-300 font-mono">{d.malware_scan_status}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {(fieldErrors.length > 0 || missingDocs.length > 0) && (
                  <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 space-y-1">
                    <div className="font-bold">Items needed before submission:</div>
                    {fieldErrors.map((fe) => <div key={fe.fieldKey}>• {fe.message}</div>)}
                    {missingDocs.map((md) => <div key={md.key}>• {md.message}</div>)}
                  </div>
                )}

                <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2.5">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consent.termsAccepted}
                      onChange={(e) => setConsent((p) => ({ ...p, termsAccepted: e.target.checked }))}
                      className="mt-0.5"
                    />
                    <span>I accept the <strong>GBS Company Terms &amp; Conditions</strong>, including the 3-month active usage period followed by automatic data-preserving lock until renewal (4-Month, 8-Month, 12-Month, or Lifetime plan).</span>
                  </label>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consent.privacyAccepted}
                      onChange={(e) => setConsent((p) => ({ ...p, privacyAccepted: e.target.checked }))}
                      className="mt-0.5"
                    />
                    <span>I acknowledge the <strong>GBS Privacy Notice</strong> and confirm I have not uploaded classified operational records.</span>
                  </label>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consent.dataProtectionConsent}
                      onChange={(e) => setConsent((p) => ({ ...p, dataProtectionConsent: e.target.checked }))}
                      className="mt-0.5"
                    />
                    <span>I consent to lawful institutional verification under the <strong>Ghana Data Protection Act</strong> and applicable regional privacy laws.</span>
                  </label>
                </div>

                <div className="flex flex-wrap justify-between gap-2 pt-2">
                  <button type="button" onClick={() => setStep(3)} className="gbs-btn-secondary text-xs">
                    <ArrowLeft className="w-3.5 h-3.5" /> Back to Documents
                  </button>
                  <button type="submit" disabled={busy} className="gbs-btn-primary text-xs bg-emerald-600 hover:bg-emerald-500">
                    <CheckCircle2 className="w-4 h-4" /> {busy ? 'Submitting...' : 'Submit Official Application'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
