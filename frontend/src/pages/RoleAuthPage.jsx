import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, LogIn, UserPlus, CheckCircle2 } from 'lucide-react';
import { useAuth, ROLE_META, ROLE_ROUTE_MAP } from '../context/AuthContext';
import { apiRequest } from '../services/api';

export default function RoleAuthPage({ mode = 'login' }) {
  const { roleCode } = useParams();
  const normalizedRole = String(roleCode || '').toUpperCase();
  const roleMeta = ROLE_META[normalizedRole];
  const navigate = useNavigate();
  const { login, loading } = useAuth();

  const [tenantCode, setTenantCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [certificationRef, setCertificationRef] = useState('');
  const [err, setErr] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  if (!roleMeta) {
    return (
      <div className="min-h-screen bg-gbs-950 text-slate-100 flex items-center justify-center p-4">
        <div className="gbs-panel p-6 max-w-md w-full space-y-4 text-center">
          <h2 className="text-lg font-bold text-red-300">Role Portal Not Available</h2>
          <p className="text-xs text-slate-400">Select a valid organization role portal to authenticate.</p>
          <Link to="/" className="gbs-btn-primary text-xs">Return to Public Portal</Link>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErr('');
    setSuccessMsg('');
    try {
      if (mode === 'login') {
        const res = await login({ tenantCode, roleCode: normalizedRole, email, password });
        navigate(ROLE_ROUTE_MAP[res.user.roleCode] || '/');
      } else {
        const res = await apiRequest('/auth/register', {
          method: 'POST',
          body: {
            tenantCode,
            roleCode: normalizedRole,
            fullName,
            email,
            phone,
            certificationRef,
            password
          }
        });
        setSuccessMsg(res.message || 'Registration submitted! Your Organization Administrator must review and approve your account before login.');
      }
    } catch (error) {
      setErr(error.message);
    }
  };

  return (
    <div className="min-h-screen bg-gbs-950 text-slate-100 grid lg:grid-cols-2">
      {/* Real-life Photographic Role Visual */}
      <div className="relative hidden lg:block">
        <img src={roleMeta.image} alt={roleMeta.label} className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-gbs-950 via-gbs-950/60 to-transparent flex flex-col justify-end p-10 space-y-2">
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-sky-500/20 text-sky-300 border border-sky-500/40 w-fit">
            Compulsory Role-Specific Authentication
          </span>
          <h1 className="text-3xl font-extrabold text-white">{roleMeta.label}</h1>
          <p className="text-sm text-slate-300 max-w-lg">
            GBS COMPANY OF MANAGEMENT SYSTEMS enforces strict tenant code and role-bound JWT access alongside live DB-backed registration audit counts.
          </p>
        </div>
      </div>

      {/* Form Panel */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to GBS UIMDES Portal
          </Link>

          <div className="gbs-panel overflow-hidden lg:hidden">
            <img src={roleMeta.image} alt={roleMeta.label} className="w-full h-40 object-cover" />
          </div>

          <div className="gbs-panel p-6 space-y-5">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                Locked Role: {normalizedRole}
              </span>
              <h2 className="text-2xl font-extrabold text-white mt-0.5">
                {mode === 'login' ? `Sign In — ${roleMeta.shortLabel}` : `Register — ${roleMeta.shortLabel}`}
              </h2>
            </div>

            {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}
            {successMsg && (
              <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{successMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="gbs-label">Organization Tenant Code</label>
                <input
                  required
                  value={tenantCode}
                  onChange={(e) => setTenantCode(e.target.value)}
                  placeholder="e.g. GBS-ACM-0001"
                  className="gbs-input font-mono"
                />
              </div>

              {mode === 'signup' && (
                <>
                  <div>
                    <label className="gbs-label">Full Name</label>
                    <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Alex Rivera" className="gbs-input" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="gbs-label">Phone Number</label>
                      <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1-555-0192" className="gbs-input" />
                    </div>
                    <div>
                      <label className="gbs-label">Certification / License Ref</label>
                      <input value={certificationRef} onChange={(e) => setCertificationRef(e.target.value)} placeholder="ASE-L1 / OEM" className="gbs-input" />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="gbs-label">Work Email Address</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@organization.com"
                  className="gbs-input"
                />
              </div>

              <div>
                <label className="gbs-label">Password</label>
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="gbs-input"
                />
              </div>

              <button type="submit" disabled={loading} className="gbs-btn-primary w-full py-2.5">
                {mode === 'login' ? <LogIn className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
                <span>{mode === 'login' ? `Sign In as ${roleMeta.shortLabel}` : 'Submit Registration for Admin Approval'}</span>
              </button>
            </form>

            <div className="text-center text-xs text-slate-400 pt-2 border-t border-slate-800">
              {mode === 'login' ? (
                <span>Need an account? <Link to={`/signup/${normalizedRole}`} className="text-sky-400 hover:underline">Register for {roleMeta.shortLabel}</Link></span>
              ) : (
                <span>Already approved? <Link to={`/login/${normalizedRole}`} className="text-sky-400 hover:underline">Sign In as {roleMeta.shortLabel}</Link></span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
