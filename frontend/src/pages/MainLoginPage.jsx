import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Headphones,
  Handshake,
  HelpCircle,
  Lock,
  LogIn,
  Mail,
  Play,
  ShieldCheck,
  TrendingUp,
  User,
  UserPlus,
  Users
} from 'lucide-react';
import { useAuth, ROLE_META, ROLE_ROUTE_MAP } from '../context/AuthContext';
import GbsSystemLogo from '../components/GbsSystemLogo';

const ROLE_OPTIONS = Object.entries(ROLE_META);
const REMEMBER_KEY = 'gbs_login_remember_v1';

export default function MainLoginPage() {
  const { login, launchDemoSandbox, loading } = useAuth();
  const navigate = useNavigate();

  const [roleCode, setRoleCode] = useState('TENANT_ADMIN');
  const [tenantCode, setTenantCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [showHelp, setShowHelp] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null');
      if (saved) {
        if (saved.roleCode && ROLE_META[saved.roleCode]) setRoleCode(saved.roleCode);
        if (saved.tenantCode) setTenantCode(saved.tenantCode);
        if (saved.email) setEmail(saved.email);
      }
    } catch (_) {}
  }, []);

  const roleMeta = ROLE_META[roleCode] || ROLE_META.ENGINEER;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      if (rememberMe) {
        try {
          localStorage.setItem(REMEMBER_KEY, JSON.stringify({ roleCode, tenantCode: tenantCode.trim(), email: email.trim() }));
        } catch (_) {}
      } else {
        try {
          localStorage.removeItem(REMEMBER_KEY);
        } catch (_) {}
      }

      const res = await login({ tenantCode: tenantCode.trim(), roleCode, email: email.trim(), password });
      navigate(ROLE_ROUTE_MAP[res.user.roleCode] || '/login', { replace: true });
    } catch (error) {
      setErr(error.message);
    }
  };

  const handleLaunchDemo = async () => {
    setErr('');
    try {
      const { user } = await launchDemoSandbox();
      navigate(ROLE_ROUTE_MAP[user.roleCode] || '/dashboard/engineer');
    } catch (error) {
      setErr(error.message);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FDF9F2] text-[#221417] relative overflow-x-hidden">
      {/* Decorative Royal Crimson & Burnished Gold Sweeping Background Ribbons */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden z-0"
      >
        <div
          className="absolute -top-24 right-[-10%] w-[58%] h-[120%] rounded-l-[160px] hidden lg:block"
          style={{
            background: 'linear-gradient(155deg, #6B0D18 0%, #48060E 48%, #8B1422 100%)',
            borderLeft: '6px solid #D49A2A',
            boxShadow: '-12px 0 40px rgba(72, 6, 14, 0.22)'
          }}
        />
        <div
          className="absolute -bottom-16 right-[14%] w-[45%] h-40 rounded-full blur-2xl opacity-35"
          style={{ background: 'radial-gradient(circle, #F0BC4B 0%, transparent 70%)' }}
        />
      </div>

      {/* Main Split Content */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 lg:py-10 grid lg:grid-cols-12 gap-8 items-center">
        {/* LEFT HERO SHOWCASE (Matching MAIN PAGE LOGIN UI and UX.PNG with Actual GBS UIMDES Crest) */}
        <section className="lg:col-span-7 space-y-6">
          <div className="flex items-center justify-between">
            <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-bold text-[#6B0D18] hover:underline">
              <ArrowLeft className="w-3.5 h-3.5" /> Return to Public Portal
            </Link>
            <Link to="/onboarding/track" className="text-xs font-semibold text-[#8B1422] hover:underline">
              Track Onboarding Application →
            </Link>
          </div>

          {/* Official System Brand Lockup (Actual GBS UIMDES System Logo) */}
          <div className="flex items-center gap-4">
            <GbsSystemLogo size={76} />
            <div>
              <div className="text-3xl sm:text-4xl font-black tracking-tight text-[#6B0D18] leading-none">
                GBS <span className="text-[#221417] font-extrabold">COMPANY</span>
              </div>
              <div className="text-xs sm:text-sm italic font-semibold text-[#7C101E] mt-1">
                ...Innovative Solutions for a Smarter Tomorrow
              </div>
              <div className="text-[11px] font-bold uppercase tracking-widest text-[#B57B16] mt-0.5">
                GBS UIMDES — Motor Vehicle &amp; Heavy-Duty Intelligence
              </div>
            </div>
          </div>

          {/* Hero Welcome Card with Real Role Photographic Backdrop */}
          <div className="relative rounded-2xl overflow-hidden border-2 border-[#D49A2A]/70 shadow-xl">
            <img
              src={roleMeta.image}
              alt={roleMeta.label}
              className="w-full h-56 sm:h-72 object-cover transition-all duration-300"
            />
            <div
              className="absolute inset-0 flex flex-col justify-end p-5 sm:p-7"
              style={{
                background: 'linear-gradient(180deg, rgba(72,6,14,0.12) 0%, rgba(56,5,11,0.78) 58%, rgba(40,3,8,0.94) 100%)'
              }}
            >
              <div className="text-sm font-bold text-[#FCE18D] uppercase tracking-wider">Welcome to</div>
              <h1 className="text-2xl sm:text-4xl font-black text-white tracking-tight leading-tight">
                GBS COMPANY
              </h1>

              {/* Secure • Reliable • Innovative Pills */}
              <div className="flex flex-wrap items-center gap-2.5 mt-3">
                {['Secure', 'Reliable', 'Innovative'].map((pill) => (
                  <span
                    key={pill}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-[#D49A2A] text-[#28050A] shadow"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> {pill}
                  </span>
                ))}
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-white/15 border border-white/30 text-[#FCE8B2]">
                  Role Preview: {roleMeta.badge}
                </span>
              </div>

              <p className="text-xs sm:text-sm text-[#FBEFE0] mt-3 max-w-xl">
                Your trusted partner in delivering world-class vehicle diagnostics, 3D digital twins, heavy-duty machinery repair intelligence, and institutional management.
              </p>
            </div>
          </div>

          {/* 4-Pillar Trust Bar (Matching MAIN PAGE LOGIN UI and UX.PNG) */}
          <div
            className="rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center border border-[#D49A2A]/70 shadow-md"
            style={{
              background: 'linear-gradient(135deg, #5B0812 0%, #3F040B 100%)',
              color: '#FFFDF9'
            }}
          >
            {[
              { icon: ShieldCheck, label: 'Secure Access' },
              { icon: Handshake, label: 'Trusted Partner' },
              { icon: TrendingUp, label: 'High Performance' },
              { icon: Headphones, label: '24/7 Support' }
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.label} className="flex flex-col items-center justify-center gap-1.5 py-1.5 px-2 rounded-xl bg-white/5 border border-[#D49A2A]/25">
                  <Icon className="w-6 h-6 text-[#F3CB6E]" />
                  <span className="text-xs font-bold text-[#FFF7E8]">{item.label}</span>
                </div>
              );
            })}
          </div>
        </section>

        {/* RIGHT ELEVATED WHITE & GOLD SIGN-IN CARD */}
        <section className="lg:col-span-5 flex justify-center">
          <div className="w-full max-w-md bg-white rounded-3xl border-2 border-[#D49A2A] shadow-2xl p-6 sm:p-7 relative mt-6 lg:mt-0">
            {/* Overhanging Actual System Crest Medallion */}
            <div className="flex justify-center -mt-14 mb-3">
              <div className="p-1.5 rounded-full bg-white border-2 border-[#D49A2A] shadow-lg">
                <GbsSystemLogo size={64} />
              </div>
            </div>

            <div className="text-center space-y-1 mb-5">
              <h2 className="text-2xl font-black text-[#7C101E]">Sign In to Your Account</h2>
              <p className="text-xs text-[#6E595D]">
                Select your role and enter your organization credentials to continue.
              </p>
            </div>

            {err && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-300 text-xs text-red-800 font-semibold">
                {err}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {/* Role Selector */}
              <div>
                <label htmlFor="main-login-role" className="block text-xs font-extrabold text-[#7C101E] mb-1">
                  Select Your Role *
                </label>
                <div className="flex items-center gap-2">
                  <div className="w-10 h-10 rounded-full bg-[#FDF6EA] border border-[#D49A2A]/60 flex items-center justify-center text-[#7C101E] shrink-0">
                    <Users className="w-5 h-5" />
                  </div>
                  <select
                    id="main-login-role"
                    aria-label="Organization Role"
                    value={roleCode}
                    onChange={(e) => setRoleCode(e.target.value)}
                    className="w-full rounded-xl bg-[#FFFDF9] border border-[#D9C5A8] px-3 py-2.5 text-sm font-semibold text-[#221417] focus:outline-none focus:border-[#7C101E] focus:ring-2 focus:ring-[#D49A2A]/35"
                  >
                    {ROLE_OPTIONS.map(([code, meta]) => (
                      <option key={code} value={code}>{meta.label}</option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {ROLE_OPTIONS.map(([code, meta]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setRoleCode(code)}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition ${
                        roleCode === code
                          ? 'bg-[#6B0D18] border-[#6B0D18] text-white'
                          : 'bg-[#FDF6EA] border-[#E6D5BC] text-[#6B0D18] hover:border-[#D49A2A]'
                      }`}
                    >
                      {meta.shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              {/* Tenant Code */}
              <div className="relative">
                <Building2 className="w-4 h-4 text-[#7C101E] absolute left-3.5 top-3.5" />
                <input
                  required
                  aria-label="Organization Tenant Code"
                  value={tenantCode}
                  onChange={(e) => setTenantCode(e.target.value)}
                  placeholder="Organization Tenant Code (e.g. GBS-ACM-0001)"
                  className="w-full rounded-xl bg-[#FFFDF9] border border-[#D9C5A8] pl-10 pr-3 py-2.5 text-sm font-mono text-[#221417] placeholder-[#8C7A7D] focus:outline-none focus:border-[#7C101E] focus:ring-2 focus:ring-[#D49A2A]/35"
                />
              </div>

              {/* Work Email */}
              <div className="relative">
                <User className="w-4 h-4 text-[#7C101E] absolute left-3.5 top-3.5" />
                <input
                  required
                  type="email"
                  aria-label="Work Email Address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Work Email Address"
                  className="w-full rounded-xl bg-[#FFFDF9] border border-[#D9C5A8] pl-10 pr-3 py-2.5 text-sm text-[#221417] placeholder-[#8C7A7D] focus:outline-none focus:border-[#7C101E] focus:ring-2 focus:ring-[#D49A2A]/35"
                />
              </div>

              {/* Password with Show/Hide Toggle */}
              <div className="relative">
                <Lock className="w-4 h-4 text-[#7C101E] absolute left-3.5 top-3.5" />
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  aria-label="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="w-full rounded-xl bg-[#FFFDF9] border border-[#D9C5A8] pl-10 pr-10 py-2.5 text-sm text-[#221417] placeholder-[#8C7A7D] focus:outline-none focus:border-[#7C101E] focus:ring-2 focus:ring-[#D49A2A]/35"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide Password' : 'Show Password'}
                  className="absolute right-3 top-3 text-[#6E595D] hover:text-[#6B0D18]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Remember Me & Help */}
              <div className="flex items-center justify-between text-xs pt-0.5">
                <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-[#3D282C]">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 accent-[#7C101E] rounded"
                  />
                  <span>Remember Me</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowHelp((v) => !v)}
                  className="inline-flex items-center gap-1 font-semibold text-[#7C101E] hover:underline"
                >
                  <HelpCircle className="w-3.5 h-3.5" /> Need Help?
                </button>
              </div>

              {showHelp && (
                <div className="p-3 rounded-xl bg-[#FDF6EA] border border-[#D49A2A]/60 text-[11px] text-[#3D282C] space-y-1">
                  <div><strong>Forgot Password or Tenant Code?</strong> Contact your Organization Administrator to verify your account status and reset access.</div>
                  <div><strong>New Staff Member?</strong> Click <em>Staff Role Sign-Up</em> below with your organization Tenant Code.</div>
                </div>
              )}

              {/* Primary Crimson Login Button */}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 rounded-xl font-extrabold text-sm text-white inline-flex items-center justify-center gap-2 shadow-lg transition hover:brightness-110 disabled:opacity-50"
                style={{
                  background: 'linear-gradient(90deg, #5B0812 0%, #8B1422 50%, #5B0812 100%)',
                  border: '1px solid #D49A2A'
                }}
              >
                <LogIn className="w-4 h-4 text-[#F3CB6E]" />
                <span>{loading ? 'Signing In...' : `Login as ${roleMeta.shortLabel}`}</span>
              </button>
            </form>

            {/* OR Divider */}
            <div className="flex items-center gap-3 my-4 text-[11px] font-bold text-[#8C7A7D]">
              <span className="flex-1 h-px bg-[#E8D8C0]" />
              <span>OR</span>
              <span className="flex-1 h-px bg-[#E8D8C0]" />
            </div>

            {/* Create Account / Onboarding & Demo Actions */}
            <div className="space-y-2.5">
              <Link
                to="/onboarding"
                className="w-full py-2.5 px-4 rounded-xl border-2 border-[#7C101E] text-[#7C101E] hover:bg-[#FDF6EA] font-extrabold text-xs inline-flex items-center justify-center gap-2 transition"
              >
                <UserPlus className="w-4 h-4" />
                <span>Create Account / Register Institution</span>
              </Link>

              <div className="grid grid-cols-2 gap-2">
                <Link
                  to={`/signup/${roleCode}`}
                  className="py-2 px-3 rounded-xl border border-[#D9C5A8] bg-[#FFFDF9] hover:border-[#D49A2A] text-[#3D282C] font-bold text-[11px] text-center transition"
                >
                  Staff Role Sign-Up
                </Link>
                <button
                  type="button"
                  onClick={handleLaunchDemo}
                  disabled={loading}
                  className="py-2 px-3 rounded-xl font-extrabold text-[11px] text-[#28050A] inline-flex items-center justify-center gap-1.5 transition hover:brightness-105"
                  style={{ background: 'linear-gradient(135deg, #F0BC4B 0%, #D49A2A 100%)' }}
                >
                  <Play className="w-3.5 h-3.5" /> Try Demo Sandbox
                </button>
              </div>
            </div>

            {/* Bottom Security Seal */}
            <div className="mt-4 pt-3 border-t border-[#E8D8C0] flex items-center justify-center gap-1.5 text-[11px] font-bold text-[#6B0D18]">
              <ShieldCheck className="w-4 h-4 text-[#15803D]" />
              <span>Secure &amp; Trusted • Live Production Auth</span>
            </div>
          </div>
        </section>
      </main>

      {/* Bottom Royal Crimson & Burnished Gold Footer Bar (Matching MAIN PAGE LOGIN UI and UX.PNG) */}
      <footer className="relative z-10 border-t-2 border-[#D49A2A] bg-[#5B0812] text-[#FFF7E8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-[#F3CB6E]" /> www.gbscompany.com
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-[#F3CB6E]" /> support@gbscompany.com
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Headphones className="w-3.5 h-3.5 text-[#F3CB6E]" /> 24/7 Support
            </span>
          </div>
          <div className="px-4 py-1 rounded-full font-extrabold italic text-[#28050A]" style={{ background: 'linear-gradient(90deg, #F3CB6E 0%, #D49A2A 100%)' }}>
            Build a Smarter Future Together
          </div>
        </div>
      </footer>
    </div>
  );
}
