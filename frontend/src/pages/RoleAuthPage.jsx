import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  LogIn,
  UserPlus,
  CheckCircle2,
  Eye,
  EyeOff,
  Building2,
  Mail,
  Lock,
  ShieldCheck,
  Sun,
  Moon
} from 'lucide-react';
import { useAuth, ROLE_META, ROLE_ROUTE_MAP } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import GbsSystemLogo from '../components/GbsSystemLogo';
import { apiRequest } from '../services/api';

export default function RoleAuthPage({ mode = 'login' }) {
  const { roleCode } = useParams();
  const normalizedRole = String(roleCode || '').toUpperCase();
  const roleMeta = ROLE_META[normalizedRole];
  const navigate = useNavigate();
  const { login, loading } = useAuth();
  const { isDark, setTheme } = useTheme();

  const [tenantCode, setTenantCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [certificationRef, setCertificationRef] = useState('');
  const [err, setErr] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  if (!roleMeta) {
    return (
      <div className={`min-h-screen flex items-center justify-center p-4 ${isDark ? 'bg-[#17090C] text-[#F8EFE2]' : 'bg-[#FDF9F2] text-[#2B1014]'}`}>
        <div className={`rounded-2xl border p-7 max-w-md w-full space-y-4 text-center shadow-xl ${isDark ? 'bg-[#260D12] border-[#D49A2A]/30' : 'bg-white border-[#E5CFA6]'}`}>
          <div className="flex justify-center">
            <GbsSystemLogo size={54} />
          </div>
          <h2 className="text-lg font-extrabold text-[#7A1220] dark:text-amber-300">Role Portal Not Available</h2>
          <p className={`text-xs ${isDark ? 'text-amber-100/75' : 'text-[#6B4A3E]'}`}>
            Please choose a valid organization role from the Main Login Page to sign in or register.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <Link to="/login" className="gbs-btn-primary text-xs">
              <LogIn className="w-4 h-4" /> Go to Main Login
            </Link>
            <Link to="/" className="gbs-btn-secondary text-xs">
              Public Portal
            </Link>
          </div>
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
        const res = await login({ roleCode: normalizedRole, email: email.trim(), password });
        navigate(ROLE_ROUTE_MAP[res.user.roleCode] || '/login');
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
        setSuccessMsg(
          res.message ||
            'Registration submitted! Your Organization Administrator will review and approve your account before you sign in.'
        );
      }
    } catch (error) {
      setErr(error.message);
    }
  };

  return (
    <div
      className={`min-h-screen grid lg:grid-cols-2 transition-colors ${
        isDark ? 'bg-[#17090C] text-[#F8EFE2]' : 'bg-[#FDF9F2] text-[#2B1014]'
      }`}
    >
      {/* Left Column: Royal Maroon & Gold Role Hero Visual */}
      <div className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-[#46060E]">
        <img src={roleMeta.image} alt={roleMeta.label} className="absolute inset-0 w-full h-full object-cover opacity-70" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#3B040B] via-[#5B0812]/70 to-[#46060E]/65" />
        <div className="absolute top-0 right-0 bottom-0 w-1.5 bg-gradient-to-b from-[#F3C969] via-[#D49A2A] to-[#B07A18]" />

        {/* Top System Brand Lockup (Actual GBS UIMDES Crest) */}
        <div className="relative z-10 p-8 flex items-center gap-3.5">
          <GbsSystemLogo size={54} />
          <div>
            <div className="text-xl font-black tracking-wide text-white leading-tight">GBS COMPANY</div>
            <div className="text-[11px] font-bold tracking-[0.18em] text-[#F3C969] uppercase">
              INTELLIGENCE TALKS TO WISDOM
            </div>
          </div>
        </div>

        {/* Bottom Role Description */}
        <div className="relative z-10 p-10 space-y-3">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#D49A2A]/20 text-[#F3C969] border border-[#D49A2A]/45 w-fit">
            <ShieldCheck className="w-3.5 h-3.5" /> Role-Specific Secure Access · {roleMeta.badge}
          </span>
          <h1 className="text-3xl font-black text-white leading-tight">{roleMeta.label}</h1>
          <p className="text-sm text-amber-100/85 max-w-lg leading-relaxed">
            GBS UIMDES enforces verified organization accounts and role-bound access so every staff member signs in cleanly with their Gmail/email and password into the exact right workspace.
          </p>
          <div className="pt-2 text-[11px] text-amber-200/75 font-medium">
            Need to switch roles?{' '}
            <Link to="/login" className="text-[#F3C969] font-bold underline hover:text-white">
              Open Main Login Page
            </Link>
          </div>
        </div>
      </div>

      {/* Right Column: Royal Crimson & Gold Auth Form */}
      <div className="flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to="/login"
              className={`inline-flex items-center gap-1.5 text-xs font-bold transition ${
                isDark ? 'text-amber-300 hover:text-white' : 'text-[#7A1220] hover:text-[#4F0710]'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Main Login Page
            </Link>
            <span className="text-xs opacity-40">|</span>
            <Link
              to="/"
              className={`text-xs font-semibold hover:underline ${isDark ? 'text-amber-200/75' : 'text-[#7B5546]'}`}
            >
              Public Portal
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setTheme(isDark ? 'light' : 'dark')}
            aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition ${
              isDark
                ? 'bg-[#260D12] border-[#D49A2A]/35 text-amber-200 hover:bg-[#3A141C]'
                : 'bg-white border-[#E5CFA6] text-[#5B0812] hover:bg-[#FAF1E2]'
            }`}
          >
            {isDark ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-[#7A1220]" />}
            <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
          </button>
        </div>

        <div className="my-auto py-6 flex items-center justify-center">
          <div className="w-full max-w-md space-y-5">
            {/* Mobile Role Visual */}
            <div className="rounded-2xl overflow-hidden border border-[#D49A2A]/40 lg:hidden relative">
              <img src={roleMeta.image} alt={roleMeta.label} className="w-full h-36 object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#46060E]/90 to-transparent flex items-end p-3 gap-2.5">
                <GbsSystemLogo size={36} />
                <div>
                  <div className="text-xs font-black text-white">{roleMeta.label}</div>
                  <div className="text-[10px] text-[#F3C969] font-semibold">GBS UIMDES</div>
                </div>
              </div>
            </div>

            <div
              className={`rounded-2xl border-2 p-6 sm:p-7 space-y-5 shadow-xl ${
                isDark
                  ? 'bg-[#240C11] border-[#D49A2A]/35 shadow-black/40'
                  : 'bg-white border-[#E5CFA6] shadow-[#5B0812]/10'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span
                    className={`inline-block text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full mb-1.5 ${
                      isDark
                        ? 'bg-[#D49A2A]/20 text-[#F3C969] border border-[#D49A2A]/40'
                        : 'bg-[#FAF0DE] text-[#7A1220] border border-[#E5CFA6]'
                    }`}
                  >
                    Selected Role: {roleMeta.shortLabel}
                  </span>
                  <h2 className={`text-2xl font-black ${isDark ? 'text-white' : 'text-[#5B0812]'}`}>
                    {mode === 'login' ? `Sign In — ${roleMeta.shortLabel}` : `Staff Sign-Up — ${roleMeta.shortLabel}`}
                  </h2>
                  <p className={`text-xs mt-0.5 ${isDark ? 'text-amber-100/70' : 'text-[#7B5546]'}`}>
                    {mode === 'login'
                      ? 'Enter your email (Gmail) and password to sign in.'
                      : 'Submit your staff profile for Organization Administrator approval.'}
                  </p>
                </div>
                <div className="hidden sm:block shrink-0">
                  <GbsSystemLogo size={42} />
                </div>
              </div>

              {err && (
                <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-xs font-medium text-red-700 dark:text-red-200">
                  {err}
                </div>
              )}
              {successMsg && (
                <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{successMsg}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'signup' && (
                  <>
                    <div>
                      <label className="gbs-label">Organization Code *</label>
                      <div className="relative">
                        <Building2 className="w-4 h-4 text-[#B07A18] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          required
                          value={tenantCode}
                          onChange={(e) => setTenantCode(e.target.value)}
                          placeholder="e.g. GBS-ACM-0001"
                          className="gbs-input font-mono pl-9"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="gbs-label">Full Name *</label>
                      <input
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Alex Rivera"
                        className="gbs-input"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="gbs-label">Phone Number</label>
                        <input
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+1-555-0192"
                          className="gbs-input"
                        />
                      </div>
                      <div>
                        <label className="gbs-label">Certification / License Ref</label>
                        <input
                          value={certificationRef}
                          onChange={(e) => setCertificationRef(e.target.value)}
                          placeholder="ASE-L1 / OEM"
                          className="gbs-input"
                        />
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label className="gbs-label">Gmail / Email Address *</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#B07A18] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@gmail.com"
                      className="gbs-input pl-9"
                    />
                  </div>
                </div>

                <div>
                  <label className="gbs-label">Password *</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#B07A18] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      required
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="gbs-input pl-9 pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#8E6555] hover:text-[#5B0812] dark:text-amber-200/70 dark:hover:text-white"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl font-extrabold text-sm text-white bg-gradient-to-r from-[#5B0812] via-[#7A1220] to-[#5B0812] hover:from-[#7A1220] hover:to-[#8F1627] border border-[#D49A2A]/60 shadow-lg shadow-[#5B0812]/25 inline-flex items-center justify-center gap-2 transition disabled:opacity-60"
                >
                  {mode === 'login' ? <LogIn className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
                  <span>
                    {loading
                      ? 'Please wait...'
                      : mode === 'login'
                      ? `Sign In as ${roleMeta.shortLabel}`
                      : 'Submit Registration for Admin Approval'}
                  </span>
                </button>
              </form>

              <div
                className={`text-center text-xs pt-3 border-t space-y-2 ${
                  isDark ? 'border-[#D49A2A]/20 text-amber-100/70' : 'border-[#EBD9B7] text-[#7B5546]'
                }`}
              >
                {mode === 'login' ? (
                  <div>
                    Need a staff account?{' '}
                    <Link to={`/signup/${normalizedRole}`} className="font-bold text-[#7A1220] dark:text-[#F3C969] hover:underline">
                      Register for {roleMeta.shortLabel}
                    </Link>
                  </div>
                ) : (
                  <div>
                    Already approved?{' '}
                    <Link to={`/login/${normalizedRole}`} className="font-bold text-[#7A1220] dark:text-[#F3C969] hover:underline">
                      Sign In as {roleMeta.shortLabel}
                    </Link>
                  </div>
                )}
                <div>
                  Registering a new company?{' '}
                  <Link to="/onboarding" className="font-bold text-[#B07A18] dark:text-amber-300 hover:underline">
                    Universal Institution Onboarding
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>

        <footer className={`text-center text-[11px] pt-2 ${isDark ? 'text-amber-200/55' : 'text-[#8A6758]'}`}>
          © 2026 GBS Company of Management Systems · <span className="font-bold text-[#7A1220] dark:text-[#F3C969]">INTELLIGENCE TALKS TO WISDOM</span>
        </footer>
      </div>
    </div>
  );
}
