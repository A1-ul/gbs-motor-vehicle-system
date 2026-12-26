import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Building2, CheckCircle2, Mail, Phone, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../services/api';

export default function InstitutionRegisterPage() {
  const [plans, setPlans] = useState([]);
  const [form, setForm] = useState({
    institutionName: '',
    institutionType: 'AUTOMOTIVE_DIAGNOSTIC_CENTER',
    country: 'Ghana',
    region: 'Greater Accra',
    city: 'Accra',
    physicalAddress: '',
    gpsLatitude: '5.6037',
    gpsLongitude: '-0.1870',
    officialEmail: '',
    officialPhone: '',
    registrationNumber: '',
    businessLicenseNumber: '',
    taxIdNumber: '',
    repFullName: '',
    repPosition: 'Chief Operations Director',
    repEmail: '',
    repPhone: '',
    administratorName: '',
    administratorEmail: '',
    administratorPhone: '',
    adminPassword: '',
    confirmPassword: '',
    planCode: 'PRO_ENGINEERING',
    billingCycle: 'MONTHLY',
    termsAccepted: true,
    privacyAccepted: true,
    dataProcessingConsent: true
  });
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');

  // Onboarding real Email & Phone OTP verification state (REQ-075)
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [phoneOtpCode, setPhoneOtpCode] = useState('');
  const [verifMsg, setVerifMsg] = useState('');
  const [verifErr, setVerifErr] = useState('');
  const [emailVerified, setEmailVerified] = useState(false);
  const [phoneVerified, setPhoneVerified] = useState(false);

  useEffect(() => {
    apiRequest('/tenants/plans').then((r) => setPlans(r.plans || [])).catch(() => {});
  }, []);

  const update = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      const payload = {
        ...form,
        gpsLatitude: form.gpsLatitude ? Number(form.gpsLatitude) : null,
        gpsLongitude: form.gpsLongitude ? Number(form.gpsLongitude) : null
      };
      const res = await apiRequest('/tenants/register', { method: 'POST', body: payload });
      setResult(res);
    } catch (error) {
      setErr(error.message);
    }
  };

  const activeTenantCode = result?.tenantCode || result?.tenant?.tenantCode || '';

  const handleRequestOtp = async (channel) => {
    if (!activeTenantCode) return;
    setVerifErr('');
    setVerifMsg('');
    try {
      const res = await apiRequest('/tenants/verify-contact/request', {
        method: 'POST',
        body: { tenantCode: activeTenantCode, channel }
      });
      setVerifMsg(
        `${channel} verification code requested for ${res.maskedContact} — Delivery: ${res.deliveryStatus} (${res.providerResponse})`
      );
    } catch (e) {
      setVerifErr(e.message);
    }
  };

  const handleConfirmOtp = async (channel, code) => {
    if (!activeTenantCode || !code.trim()) return;
    setVerifErr('');
    setVerifMsg('');
    try {
      const res = await apiRequest('/tenants/verify-contact/confirm', {
        method: 'POST',
        body: { tenantCode: activeTenantCode, channel, code: code.trim() }
      });
      setEmailVerified(Boolean(res.emailVerified));
      setPhoneVerified(Boolean(res.phoneVerified));
      setVerifMsg(res.message);
    } catch (e) {
      setVerifErr(e.message);
    }
  };

  return (
    <div className="min-h-screen bg-gbs-950 text-slate-100 p-4 sm:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline">
          <ArrowLeft className="w-3.5 h-3.5" /> Return to Portal
        </Link>

        <div className="gbs-panel p-6 space-y-6">
          <div className="flex items-center gap-3">
            <Building2 className="w-6 h-6 text-sky-400" />
            <div>
              <h1 className="text-2xl font-extrabold text-white">Enterprise Organization Onboarding</h1>
              <p className="text-xs text-slate-400">
                Submitted applications enter PENDING Developer Review prior to automated tenant provisioning &amp; 3-month (90-day) active usage term.{' '}
                <Link to="/onboarding" className="text-sky-400 underline font-semibold">
                  Registering a School, Hospital, Police, Prison, University, Company, or other GBS System? Open Universal Onboarding Portal →
                </Link>
              </p>
            </div>
          </div>

          {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}
          {result && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200 space-y-1">
                <div className="font-bold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> Onboarding Submitted!</div>
                <div>
                  Tenant UID: <span className="font-mono">{result.tenantUid || result.tenant?.tenantUid}</span> •
                  Tenant Code: <span className="font-mono font-bold text-white">{activeTenantCode}</span>
                </div>
                <div>Status: <strong>{result.status || result.tenant?.status}</strong> (Awaiting Platform Developer Verification &amp; Approval)</div>
                <div className="pt-1 text-emerald-100/90">
                  Access Gate: Your organization Administrator and staff accounts remain locked until approved &amp; provisioned by the Platform Developer, at which point 100% access unlocks immediately.
                </div>
              </div>

              {/* Real Email & Phone OTP Verification Card (REQ-075) */}
              <div className="p-4 rounded-xl bg-slate-900/90 border border-sky-500/30 space-y-3 text-xs">
                <div className="flex items-center gap-2 text-sky-300 font-bold text-sm">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Step 2: Verify Official Organization Email &amp; Phone (Gmail SMTP &amp; Arkesel SMS)</span>
                </div>
                {verifMsg && <div className="p-2.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-200">{verifMsg}</div>}
                {verifErr && <div className="p-2.5 rounded bg-red-500/15 border border-red-500/30 text-red-200">{verifErr}</div>}

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between font-bold text-white">
                      <span className="inline-flex items-center gap-1.5"><Mail className="w-3.5 h-3.5 text-sky-400" /> Official Email</span>
                      <span className={emailVerified ? 'text-emerald-300' : 'text-amber-300'}>{emailVerified ? 'VERIFIED' : 'PENDING'}</span>
                    </div>
                    <button type="button" onClick={() => handleRequestOtp('EMAIL')} className="gbs-btn-secondary py-1.5 w-full text-xs">
                      Send Email Verification Code
                    </button>
                    <div className="flex gap-2">
                      <input
                        value={emailOtpCode}
                        onChange={(e) => setEmailOtpCode(e.target.value)}
                        placeholder="6-digit Email OTP"
                        className="gbs-input py-1.5 font-mono"
                      />
                      <button type="button" onClick={() => handleConfirmOtp('EMAIL', emailOtpCode)} className="gbs-btn-primary py-1.5 px-3 text-xs shrink-0">
                        Verify
                      </button>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between font-bold text-white">
                      <span className="inline-flex items-center gap-1.5"><Phone className="w-3.5 h-3.5 text-sky-400" /> Official Phone</span>
                      <span className={phoneVerified ? 'text-emerald-300' : 'text-amber-300'}>{phoneVerified ? 'VERIFIED' : 'PENDING'}</span>
                    </div>
                    <button type="button" onClick={() => handleRequestOtp('PHONE')} className="gbs-btn-secondary py-1.5 w-full text-xs">
                      Send SMS Verification Code
                    </button>
                    <div className="flex gap-2">
                      <input
                        value={phoneOtpCode}
                        onChange={(e) => setPhoneOtpCode(e.target.value)}
                        placeholder="6-digit SMS OTP"
                        className="gbs-input py-1.5 font-mono"
                      />
                      <button type="button" onClick={() => handleConfirmOtp('PHONE', phoneOtpCode)} className="gbs-btn-primary py-1.5 px-3 text-xs shrink-0">
                        Verify
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="grid sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="gbs-label">Institution Name</label>
              <input required value={form.institutionName} onChange={(e) => update('institutionName', e.target.value)} className="gbs-input" />
            </div>
            <div>
              <label className="gbs-label">Subscription Plan</label>
              <select value={form.planCode} onChange={(e) => update('planCode', e.target.value)} className="gbs-input">
                {plans.length === 0 ? <option value="PRO_ENGINEERING">PRO_ENGINEERING</option> : plans.map((p) => (
                  <option key={p.id} value={p.plan_code}>{p.plan_name} (${p.monthly_price_usd}/mo)</option>
                ))}
              </select>
            </div>
            <div>
              <label className="gbs-label">Physical Street Address</label>
              <input required value={form.physicalAddress} onChange={(e) => update('physicalAddress', e.target.value)} className="gbs-input" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="gbs-label">Country</label><input required value={form.country} onChange={(e) => update('country', e.target.value)} className="gbs-input" /></div>
              <div><label className="gbs-label">City</label><input required value={form.city} onChange={(e) => update('city', e.target.value)} className="gbs-input" /></div>
            </div>
            <div><label className="gbs-label">Official Organization Email</label><input required type="email" value={form.officialEmail} onChange={(e) => update('officialEmail', e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Official Phone</label><input required value={form.officialPhone} onChange={(e) => update('officialPhone', e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Business Registration #</label><input required value={form.registrationNumber} onChange={(e) => update('registrationNumber', e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Business License #</label><input required value={form.businessLicenseNumber} onChange={(e) => update('businessLicenseNumber', e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Tax ID #</label><input required value={form.taxIdNumber} onChange={(e) => update('taxIdNumber', e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Representative Full Name</label><input required value={form.repFullName} onChange={(e) => update('repFullName', e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Representative Email</label><input required type="email" value={form.repEmail} onChange={(e) => update('repEmail', e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Representative Phone</label><input required value={form.repPhone} onChange={(e) => update('repPhone', e.target.value)} className="gbs-input" /></div>

            <div className="sm:col-span-2 border-t border-slate-800 pt-3 font-bold text-sky-300">Initial Tenant Administrator Credentials</div>
            <div><label className="gbs-label">Administrator Full Name</label><input required value={form.administratorName} onChange={(e) => update('administratorName', e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Administrator Email</label><input required type="email" value={form.administratorEmail} onChange={(e) => update('administratorEmail', e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Administrator Phone</label><input required value={form.administratorPhone} onChange={(e) => update('administratorPhone', e.target.value)} className="gbs-input" /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="gbs-label">Password</label><input required type="password" value={form.adminPassword} onChange={(e) => update('adminPassword', e.target.value)} className="gbs-input" /></div>
              <div><label className="gbs-label">Confirm Password</label><input required type="password" value={form.confirmPassword} onChange={(e) => update('confirmPassword', e.target.value)} className="gbs-input" /></div>
            </div>

            <div className="sm:col-span-2 pt-2">
              <button type="submit" className="gbs-btn-primary w-full py-2.5">Submit Organization Registration</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
