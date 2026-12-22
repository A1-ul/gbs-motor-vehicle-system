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
          localStorage.setItem(
            REMEMBER_KEY,
            JSON.stringify({ roleCode, tenantCode: tenantCode.trim(), email: email.trim() })
          );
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
    <div className="min-h-screen flex flex-col relative overflow-x-hidden bg-[#FDF9F2] text-[#221417]">
      {/* FULL-BLEED SUNLIT GBS HEADQUARTERS ARCHITECTURAL HERO BACKDROP */}
      <div aria-hidden="true" className="fixed inset-0 z-0 overflow-hidden pointer-events-none">
        <img
          src="/assets/images/login-hero-headquarters.jpg"
          alt=""
          className="w-full h-full object-cover object-center scale-[1.01]"
        />
        {/* Soft upper-left bright warm-ivory sky glow so crimson GBS COMPANY logo & Welcome text stay crisp */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 64% 58% at 18% 22%, rgba(255,252,246,0.88) 0%, rgba(253,247,236,0.58) 44%, rgba(255,255,255,0.06) 76%, transparent 100%)'
          }}
        />
        {/* Subtle bottom-left bronze legibility gradient for subtitle & 4-pillar glass bar */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(255,255,255,0.08) 0%, rgba(36,14,12,0.05) 48%, rgba(44,16,12,0.62) 82%, rgba(36,8,12,0.82) 100%)'
          }}
        />

        {/* SWEEPING METALLIC SILVER, BURNISHED GOLD & ROYAL CRIMSON S-CURVE RIBBONS (Blueprint Geometry) */}
        <svg
          viewBox="0 0 1600 900"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full hidden lg:block"
        >
          <defs>
            <linearGradient id="gbsLoginSilverWave" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#F5F3F1" stopOpacity="0.95" />
              <stop offset="50%" stopColor="#B8B3AE" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#857E78" stopOpacity="0.96" />
            </linearGradient>
            <linearGradient id="gbsLoginGoldWave" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FCE18D" />
              <stop offset="48%" stopColor="#D49A2A" />
              <stop offset="100%" stopColor="#9E6810" />
            </linearGradient>
            <linearGradient id="gbsLoginCrimsonWave" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#7A1220" />
              <stop offset="50%" stopColor="#5B0812" />
              <stop offset="100%" stopColor="#3B040B" />
            </linearGradient>
          </defs>

          {/* Outer sweeping silver metallic ribbon backdrop on right & bottom-left curve */}
          <path
            d="M 1030,0 C 900,150 960,440 855,610 C 740,795 450,860 0,770 L 0,900 L 1600,900 L 1600,0 Z"
            fill="url(#gbsLoginSilverWave)"
            opacity="0.92"
          />
          {/* Burnished Gold sweeping S-ribbon */}
          <path
            d="M 1080,0 C 920,160 990,465 875,640 C 755,825 460,885 0,805 L 0,900 L 1600,900 L 1600,0 Z"
            fill="url(#gbsLoginGoldWave)"
          />
          {/* Deep Royal Crimson inner sweeping S-curve */}
          <path
            d="M 1118,0 C 950,170 1015,478 898,658 C 778,842 478,895 0,838 L 0,900 L 1600,900 L 1600,0 Z"
            fill="url(#gbsLoginCrimsonWave)"
          />
          {/* Upper-right silver-gold accent swoosh behind card */}
          <path
            d="M 1175,0 C 1035,140 1085,375 1010,565 C 945,730 1160,860 1600,790 L 1600,0 Z"
            fill="url(#gbsLoginSilverWave)"
            opacity="0.28"
          />
          {/* Bottom-right radiant gold highlight flare */}
          <path
            d="M 960,900 C 1180,825 1420,760 1600,710 L 1600,900 Z"
            fill="url(#gbsLoginGoldWave)"
            opacity="0.85"
          />
        </svg>
      </div>

      {/* MAIN SPLIT CONTENT OVER FULL-BLEED HERO */}
      <main className="relative z-10 flex-1 max-w-[1380px] w-full mx-auto px-4 sm:px-8 py-5 lg:py-8 grid lg:grid-cols-12 gap-8 items-center">
        {/* LEFT FULL-BLEED HERO BRANDING, WELCOME & 4-PILLAR TRUST BAR */}
        <section className="lg:col-span-7 flex flex-col justify-between space-y-6 lg:min-h-[600px]">
          {/* Compact Top Navigation Links */}
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold bg-white/85 backdrop-blur border border-[#D49A2A]/60 text-[#5B0812] hover:bg-white shadow-sm transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Public Portal
            </Link>
            <Link
              to="/onboarding/track"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-[#5B0812]/90 backdrop-blur border border-[#D49A2A]/60 text-[#FCE8B2] hover:bg-[#7A1220] shadow-sm transition"
            >
              Track Onboarding Application →
            </Link>
          </div>

          {/* Official System Brand Lockup — Actual GBS UIMDES System Logo Crest (NOT Blueprint Globe) */}
          <div className="space-y-4">
            <div className="inline-flex items-center gap-4">
              <div className="p-1.5 rounded-full bg-white/90 border-2 border-[#D49A2A] shadow-xl">
                <GbsSystemLogo size={78} />
              </div>
              <div>
                <div className="text-4xl sm:text-5xl font-black tracking-tight text-[#6B0D18] leading-none drop-shadow-[0_2px_8px_rgba(255,255,255,0.95)]">
                  GBS
                </div>
                <div className="text-xl sm:text-2xl font-black tracking-[0.18em] text-[#2A1B1E] leading-tight drop-shadow-[0_1px_6px_rgba(255,255,255,0.9)]">
                  COMPANY
                </div>
                <div className="text-xs sm:text-sm italic font-bold text-[#5B0812] mt-0.5 drop-shadow-[0_1px_4px_rgba(255,255,255,0.95)]">
                  ...Innovative Solutions for a Smarter Tomorrow
                </div>
              </div>
            </div>

            {/* Welcome Headline directly over the sunlit hero */}
            <div className="pt-2 space-y-3">
              <div>
                <div className="text-2xl sm:text-3xl font-black text-[#261B1D] leading-tight drop-shadow-[0_2px_8px_rgba(255,255,255,0.95)]">
                  Welcome to
                </div>
                <h1 className="text-4xl sm:text-5xl font-black tracking-tight text-[#6B0D18] leading-none drop-shadow-[0_3px_10px_rgba(255,255,255,0.95)]">
                  GBS COMPANY
                </h1>
              </div>

              {/* Translucent Bronze-Gold Glass Pill Bar: Secure • Reliable • Innovative */}
              <div
                className="inline-flex flex-wrap items-center gap-4 px-5 py-2.5 rounded-full border border-[#F3CB6E]/75 shadow-lg backdrop-blur-md"
                style={{
                  background: 'linear-gradient(90deg, rgba(64,34,12,0.82) 0%, rgba(92,50,14,0.78) 55%, rgba(56,28,12,0.84) 100%)'
                }}
              >
                {['Secure', 'Reliable', 'Innovative'].map((pill) => (
                  <span key={pill} className="inline-flex items-center gap-1.5 text-sm font-extrabold text-white">
                    <CheckCircle2 className="w-4 h-4 text-[#F6C84C] fill-[#F6C84C]/20" />
                    <span>{pill}</span>
                  </span>
                ))}
              </div>

              <p className="text-sm sm:text-base font-bold text-white max-w-lg leading-snug drop-shadow-[0_2px_6px_rgba(24,8,6,0.95)]">
                Your trusted partner in delivering world-class vehicle diagnostics, 3D engineering twins, and institutional management solutions.
              </p>
            </div>
          </div>

          {/* TRANSLUCENT GOLDEN-AMBER 4-PILLAR TRUST BAR (Exact Blueprint Bottom-Left Glass Bar) */}
          <div
            className="rounded-2xl border border-[#F3CB6E]/80 shadow-2xl backdrop-blur-md grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#F3CB6E]/40 overflow-hidden"
            style={{
              background:
                'linear-gradient(135deg, rgba(96,58,20,0.80) 0%, rgba(132,84,26,0.74) 50%, rgba(78,44,14,0.84) 100%)'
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
                <div
                  key={item.label}
                  className="flex flex-col items-center justify-center gap-1.5 py-4 px-3 text-center"
                >
                  <Icon className="w-7 h-7 text-[#FCE18D] drop-shadow" />
                  <span className="text-xs sm:text-sm font-extrabold text-[#FFF9EE] leading-tight">
                    {item.label}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* RIGHT FLOATING ELEVATED WHITE & GOLD SIGN-IN CARD */}
        <section className="lg:col-span-5 flex justify-center lg:justify-end">
          <div className="w-full max-w-[440px] bg-white/98 rounded-[28px] border-2 border-[#D49A2A] shadow-[0_24px_60px_-12px_rgba(59,4,11,0.48)] px-6 sm:px-7 pb-6 pt-5 relative mt-8 lg:mt-4">
            {/* Overhanging Actual System Crest Medallion with Twin Gold Accent Hairlines */}
            <div className="flex items-center justify-center gap-3 -mt-14 mb-3">
              <span className="flex-1 h-[2px] bg-gradient-to-r from-transparent to-[#D49A2A] mt-6" />
              <div className="p-1.5 rounded-full bg-white border-[3px] border-[#D49A2A] shadow-xl">
                <GbsSystemLogo size={68} />
              </div>
              <span className="flex-1 h-[2px] bg-gradient-to-l from-transparent to-[#D49A2A] mt-6" />
            </div>

            <div className="text-center space-y-1 mb-5">
              <h2 className="text-2xl font-black text-[#7C101E]">Sign In to Your Account</h2>
              <p className="text-xs text-[#6E595D] font-medium">
                Select your role and enter your credentials to continue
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
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-full bg-[#FAF1E2] border border-[#D49A2A]/70 flex items-center justify-center text-[#7C101E] shrink-0 shadow-sm">
                    <Users className="w-5 h-5" />
                  </div>
                  <select
                    id="main-login-role"
                    aria-label="Organization Role"
                    value={roleCode}
                    onChange={(e) => setRoleCode(e.target.value)}
                    className="w-full rounded-xl bg-[#FFFDF9] border border-[#D6C3A8] px-3 py-2.5 text-sm font-bold text-[#221417] focus:outline-none focus:border-[#7C101E] focus:ring-2 focus:ring-[#D49A2A]/35"
                  >
                    {ROLE_OPTIONS.map(([code, meta]) => (
                      <option key={code} value={code}>
                        {meta.label}
                      </option>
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
                <Building2 className="w-4 h-4 text-[#4A252A] absolute left-3.5 top-3.5" />
                <input
                  required
                  aria-label="Organization Tenant Code"
                  value={tenantCode}
                  onChange={(e) => setTenantCode(e.target.value)}
                  placeholder="Organization Tenant Code (e.g. GBS-ACM-0001)"
                  className="w-full rounded-xl bg-[#FFFDF9] border border-[#D6C3A8] pl-10 pr-3 py-2.5 text-sm font-mono text-[#221417] placeholder-[#8C7A7D] focus:outline-none focus:border-[#7C101E] focus:ring-2 focus:ring-[#D49A2A]/35"
                />
              </div>

              {/* Work Email */}
              <div className="relative">
                <User className="w-4 h-4 text-[#4A252A] absolute left-3.5 top-3.5" />
                <input
                  required
                  type="email"
                  aria-label="Work Email Address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Username or Email"
                  className="w-full rounded-xl bg-[#FFFDF9] border border-[#D6C3A8] pl-10 pr-3 py-2.5 text-sm text-[#221417] placeholder-[#8C7A7D] focus:outline-none focus:border-[#7C101E] focus:ring-2 focus:ring-[#D49A2A]/35"
                />
              </div>

              {/* Password with Show/Hide Toggle */}
              <div className="relative">
                <Lock className="w-4 h-4 text-[#4A252A] absolute left-3.5 top-3.5" />
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  aria-label="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="w-full rounded-xl bg-[#FFFDF9] border border-[#D6C3A8] pl-10 pr-10 py-2.5 text-sm text-[#221417] placeholder-[#8C7A7D] focus:outline-none focus:border-[#7C101E] focus:ring-2 focus:ring-[#D49A2A]/35"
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

              {/* Remember Me & Forgot Password */}
              <div className="flex items-center justify-between text-xs pt-0.5">
                <label className="inline-flex items-center gap-2 cursor-pointer font-bold text-[#6B0D18]">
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
                  className="inline-flex items-center gap-1 font-bold text-[#7C101E] hover:underline"
                >
                  <HelpCircle className="w-3.5 h-3.5" /> Forgot Password?
                </button>
              </div>

              {showHelp && (
                <div className="p-3 rounded-xl bg-[#FDF6EA] border border-[#D49A2A]/60 text-[11px] text-[#3D282C] space-y-1">
                  <div>
                    <strong>Forgot Password or Tenant Code?</strong> Contact your Organization Administrator to verify your account status and reset access.
                  </div>
                  <div>
                    <strong>New Staff Member?</strong> Use <em>Staff Role Sign-Up</em> below with your organization Tenant Code.
                  </div>
                </div>
              )}

              {/* Primary Glossy Royal Crimson Login Button */}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 rounded-xl font-extrabold text-sm text-white inline-flex items-center justify-center gap-2 shadow-lg transition hover:brightness-110 disabled:opacity-50"
                style={{
                  background: 'linear-gradient(180deg, #8B1422 0%, #5B0812 100%)',
                  border: '1px solid #D49A2A'
                }}
              >
                <LogIn className="w-4 h-4 text-[#FCE18D]" />
                <span>{loading ? 'Signing In...' : `Login (${roleMeta.shortLabel})`}</span>
              </button>
            </form>

            {/* OR Divider */}
            <div className="flex items-center gap-3 my-3.5 text-[11px] font-extrabold text-[#6E595D]">
              <span className="flex-1 h-px bg-[#E6D5BC]" />
              <span>OR</span>
              <span className="flex-1 h-px bg-[#E6D5BC]" />
            </div>

            {/* Create Account & Quick Actions */}
            <div className="space-y-2.5">
              <Link
                to="/onboarding"
                className="w-full py-2.5 px-4 rounded-xl border-2 border-[#7C101E] text-[#7C101E] hover:bg-[#FDF6EA] font-extrabold text-xs inline-flex items-center justify-center gap-2 transition"
              >
                <UserPlus className="w-4 h-4" />
                <span>Create Account</span>
              </Link>

              <div className="grid grid-cols-2 gap-2">
                <Link
                  to={`/signup/${roleCode}`}
                  className="py-2 px-3 rounded-xl border border-[#D6C3A8] bg-[#FFFDF9] hover:border-[#D49A2A] text-[#3D282C] font-bold text-[11px] text-center transition"
                >
                  Staff Role Sign-Up
                </Link>
                <button
                  type="button"
                  onClick={handleLaunchDemo}
                  disabled={loading}
                  className="py-2 px-3 rounded-xl font-extrabold text-[11px] text-[#28050A] inline-flex items-center justify-center gap-1.5 transition hover:brightness-105"
                  style={{ background: 'linear-gradient(135deg, #FCE18D 0%, #D49A2A 100%)' }}
                >
                  <Play className="w-3.5 h-3.5" /> Try Demo Sandbox
                </button>
              </div>
            </div>

            {/* Bottom Security Seal */}
            <div className="mt-4 pt-3 border-t border-[#E6D5BC] flex items-center justify-center gap-1.5 text-[11px] font-bold text-[#3D282C]">
              <ShieldCheck className="w-4 h-4 text-[#15803D]" />
              <span>Secure &amp; Trusted</span>
            </div>
          </div>
        </section>
      </main>

      {/* BOTTOM ROYAL CRIMSON & DIAGONAL BURNISHED GOLD FOOTER BAR (Exact Blueprint Footer) */}
      <footer className="relative z-10 border-t-2 border-[#D49A2A] bg-[#5B0812] text-[#FFF7E8] overflow-hidden">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-5">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Globe className="w-4 h-4 text-[#FCE18D]" /> www.gbscompany.com
            </span>
            <span className="hidden sm:inline text-[#D49A2A]/60">|</span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Mail className="w-4 h-4 text-[#FCE18D]" /> support@gbscompany.com
            </span>
            <span className="hidden sm:inline text-[#D49A2A]/60">|</span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Headphones className="w-4 h-4 text-[#FCE18D]" /> 24/7 Support
            </span>
          </div>
          <div
            className="px-5 py-1.5 rounded-full font-extrabold italic text-[#28050A] shadow"
            style={{ background: 'linear-gradient(90deg, #FCE18D 0%, #D49A2A 100%)' }}
          >
            Build a Smarter Future Together
          </div>
        </div>
      </footer>
    </div>
  );
}
