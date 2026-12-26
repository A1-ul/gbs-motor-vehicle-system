import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Code2,
  Download,
  Eye,
  EyeOff,
  Globe,
  Headphones,
  Handshake,
  HelpCircle,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  Play,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  TrendingUp,
  User,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import { useAuth, ROLE_META, ROLE_ROUTE_MAP } from '../context/AuthContext';
import GbsSystemLogo from '../components/GbsSystemLogo';
import {
  getPwaInstallState,
  subscribePwaInstallState,
  triggerPwaInstall,
  applyPwaLiveUpgrade
} from '../services/pwaInstall';

const ROLE_OPTIONS = Object.entries(ROLE_META);
const REMEMBER_KEY = 'gbs_login_remember_v1';
const DEFAULT_LOGIN_BG_URL = '/assets/images/login-hero-headquarters.jpg';

const ROLE_GUIDANCE = {
  TENANT_ADMIN: 'Manage staff approvals, fleet records, billing & organization settings.',
  ENGINEER: 'Run full diagnostics, 3D digital twins, AI analysis & repair workflows.',
  MECHANIC: 'Follow step-by-step disassembly, torque specs & repair verification.',
  MANUFACTURER_TECH: 'Access OEM blueprints, firmware checks & compatibility matrices.',
  OPERATOR: 'Monitor live machine alerts, pre-shift checks & field safety status.',
  VEHICLE_OWNER: 'View vehicle health summaries, service history & PDF reports.'
};

function formatLoginError(rawMessage) {
  const msg = String(rawMessage || 'Unable to sign in right now. Please check your credentials.');
  const lower = msg.toLowerCase();
  if (lower.includes('pending') || lower.includes('approv')) {
    return {
      title: 'Account Awaiting Approval',
      detail: msg,
      hint: 'Your Organization Administrator must approve your staff account before your first sign-in.'
    };
  }
  if (lower.includes('role')) {
    return {
      title: 'Selected Role Does Not Match',
      detail: msg,
      hint: 'Choose the exact role assigned to your account in the "Select Your Role" dropdown above.'
    };
  }
  if (lower.includes('lock') || lower.includes('expired') || lower.includes('suspend')) {
    return {
      title: 'Organization Access Restricted',
      detail: msg,
      hint: 'Your organization term may have ended. All records remain safely preserved — sign in as Organization Administrator or contact GBS Support to renew.'
    };
  }
  return {
    title: 'Sign-In Could Not Be Completed',
    detail: msg,
    hint: 'Double-check your email (Gmail), password, and selected role, or click "Forgot Password?" below.'
  };
}

export default function MainLoginPage() {
  const { login, launchDemoSandbox, loading } = useAuth();
  const navigate = useNavigate();

  const [roleCode, setRoleCode] = useState('TENANT_ADMIN');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [pwaState, setPwaState] = useState(() => getPwaInstallState());
  const [installFeedback, setInstallFeedback] = useState('');
  const [errInfo, setErrInfo] = useState(null);
  const [personalBgUrl, setPersonalBgUrl] = useState('');
  const [personalBgActive, setPersonalBgActive] = useState(false);
  const resolveSeqRef = useRef(0);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null');
      if (saved) {
        if (saved.roleCode && ROLE_META[saved.roleCode]) setRoleCode(saved.roleCode);
        if (saved.email) setEmail(saved.email);
      }
    } catch (_) {}
  }, []);

  useEffect(() => {
    return subscribePwaInstallState(setPwaState);
  }, []);

  // Universal Dynamic Personalised Login Background Resolver (Command 11)
  // Resolves strictly by individual account identity (never role/job title).
  // Clears immediately on account switch/clear/error/unmount so zero cross-user bleed occurs.
  useEffect(() => {
    const trimmed = String(email || '').trim();
    const seq = ++resolveSeqRef.current;

    if (!trimmed || trimmed.length < 4 || (!trimmed.includes('@') && !/^GBS-/i.test(trimmed))) {
      setPersonalBgUrl('');
      setPersonalBgActive(false);
      return undefined;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/v1/login-background/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: trimmed, productCode: 'GBS_UIMDES' }),
          cache: 'no-store',
          signal: controller ? controller.signal : undefined
        });
        if (!res.ok) {
          if (resolveSeqRef.current === seq) {
            setPersonalBgUrl('');
            setPersonalBgActive(false);
          }
          return;
        }
        const data = await res.json();
        if (resolveSeqRef.current !== seq) return;
        if (data?.personalized && data?.imageUrl) {
          setPersonalBgUrl(data.imageUrl);
          setPersonalBgActive(true);
        } else {
          setPersonalBgUrl('');
          setPersonalBgActive(false);
        }
      } catch {
        if (resolveSeqRef.current === seq) {
          setPersonalBgUrl('');
          setPersonalBgActive(false);
        }
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      if (controller) controller.abort();
    };
  }, [email]);

  useEffect(() => () => {
    resolveSeqRef.current += 1;
    setPersonalBgUrl('');
    setPersonalBgActive(false);
  }, []);

  useEffect(() => {
    if (!showRecoveryModal && !showInstallModal) return undefined;
    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        setShowRecoveryModal(false);
        setShowInstallModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showRecoveryModal, showInstallModal]);

  const handleInstallApp = async () => {
    setInstallFeedback('');
    const result = await triggerPwaInstall();
    if (result.outcome === 'accepted') {
      setInstallFeedback('GBS UIMDES has been installed on your device! It stays connected live and upgrades automatically.');
      return;
    }
    if (result.outcome === 'already_installed') {
      setInstallFeedback('GBS UIMDES is already installed on this device and receives automatic live cloud upgrades.');
      return;
    }
    if (result.outcome === 'dismissed') {
      setInstallFeedback('App installation was cancelled. Click "Install App" anytime to install on this device.');
      return;
    }
    setShowInstallModal(true);
  };

  const roleMeta = ROLE_META[roleCode] || ROLE_META.ENGINEER;
  const roleHint = ROLE_GUIDANCE[roleCode] || 'Role-verified workspace with live database records.';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrInfo(null);
    try {
      if (rememberMe) {
        try {
          localStorage.setItem(
            REMEMBER_KEY,
            JSON.stringify({ roleCode, email: email.trim() })
          );
        } catch (_) {}
      } else {
        try {
          localStorage.removeItem(REMEMBER_KEY);
        } catch (_) {}
      }

      const res = await login({ roleCode, email: email.trim(), password });
      navigate(ROLE_ROUTE_MAP[res.user.roleCode] || '/login', { replace: true });
    } catch (error) {
      setErrInfo(formatLoginError(error.message));
    }
  };

  const handleLaunchDemo = async () => {
    setErrInfo(null);
    try {
      const { user } = await launchDemoSandbox();
      navigate(ROLE_ROUTE_MAP[user.roleCode] || '/dashboard/engineer');
    } catch (error) {
      setErrInfo(formatLoginError(error.message));
    }
  };

  return (
    <div className="min-h-screen flex flex-col relative overflow-x-hidden bg-[#FDF9F2] text-[#221417]">
      {/* FULL-BLEED SUNLIT GBS HEADQUARTERS ARCHITECTURAL HERO BACKDROP (+ Dynamic Personalised User Photograph) */}
      <div aria-hidden="true" className="fixed inset-0 z-0 overflow-hidden pointer-events-none">
        <img
          src={DEFAULT_LOGIN_BG_URL}
          alt=""
          className="w-full h-full object-cover object-center scale-[1.01]"
        />
        {personalBgActive && personalBgUrl && (
          <img
            src={personalBgUrl}
            alt=""
            data-testid="personalised-login-bg-image"
            onError={() => {
              setPersonalBgUrl('');
              setPersonalBgActive(false);
            }}
            className="absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-500 opacity-100"
          />
        )}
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

          <path
            d="M 1030,0 C 900,150 960,440 855,610 C 740,795 450,860 0,770 L 0,900 L 1600,900 L 1600,0 Z"
            fill="url(#gbsLoginSilverWave)"
            opacity="0.92"
          />
          <path
            d="M 1080,0 C 920,160 990,465 875,640 C 755,825 460,885 0,805 L 0,900 L 1600,900 L 1600,0 Z"
            fill="url(#gbsLoginGoldWave)"
          />
          <path
            d="M 1118,0 C 950,170 1015,478 898,658 C 778,842 478,895 0,838 L 0,900 L 1600,900 L 1600,0 Z"
            fill="url(#gbsLoginCrimsonWave)"
          />
          <path
            d="M 1175,0 C 1035,140 1085,375 1010,565 C 945,730 1160,860 1600,790 L 1600,0 Z"
            fill="url(#gbsLoginSilverWave)"
            opacity="0.28"
          />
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
          {/* Compact Top Navigation Links + Universal Install App Button */}
          <div className="flex flex-wrap items-center gap-2.5">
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
            <button
              type="button"
              onClick={handleInstallApp}
              data-testid="main-login-install-app-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-extrabold bg-gradient-to-r from-[#FCE18D] to-[#D49A2A] border border-[#5B0812]/40 text-[#28050A] hover:brightness-105 shadow-md transition"
            >
              {pwaState.isInstalled ? <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D]" /> : <Download className="w-3.5 h-3.5" />}
              <span>{pwaState.isInstalled ? 'App Installed (Live Auto-Upgrade)' : 'Install App'}</span>
            </button>
            {pwaState.updateAvailable && (
              <button
                type="button"
                onClick={applyPwaLiveUpgrade}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold bg-emerald-700 text-white border border-emerald-300 hover:bg-emerald-600 shadow-md transition"
              >
                <RefreshCw className="w-3.5 h-3.5" /> New System Upgrade Ready
              </button>
            )}
          </div>
          {installFeedback && (
            <div className="p-2.5 rounded-xl bg-emerald-50/95 border border-emerald-400 text-xs font-bold text-emerald-900 shadow-sm max-w-xl">
              {installFeedback}
            </div>
          )}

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
                  background:
                    'linear-gradient(90deg, rgba(64,34,12,0.82) 0%, rgba(92,50,14,0.78) 55%, rgba(56,28,12,0.84) 100%)'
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
          <div className="w-full max-w-[445px] bg-white/98 rounded-[28px] border-2 border-[#D49A2A] shadow-[0_24px_60px_-12px_rgba(59,4,11,0.48)] px-6 sm:px-7 pb-6 pt-5 relative mt-8 lg:mt-4">
            {/* Overhanging Actual System Crest Medallion with Twin Gold Accent Hairlines */}
            <div className="flex items-center justify-center gap-3 -mt-14 mb-3">
              <span className="flex-1 h-[2px] bg-gradient-to-r from-transparent to-[#D49A2A] mt-6" />
              <div className="p-1.5 rounded-full bg-white border-[3px] border-[#D49A2A] shadow-xl">
                <GbsSystemLogo size={68} />
              </div>
              <span className="flex-1 h-[2px] bg-gradient-to-l from-transparent to-[#D49A2A] mt-6" />
            </div>

            <div className="text-center space-y-1 mb-4">
              <h2 className="text-2xl font-black text-[#7C101E]">Sign In to Your Account</h2>
              <p className="text-xs text-[#6E595D] font-medium">
                Select your role and enter your credentials to continue
              </p>
            </div>

            {errInfo && (
              <div
                role="alert"
                className="mb-4 p-3 rounded-xl bg-red-50 border border-red-300 text-xs text-red-900 space-y-1"
              >
                <div className="flex items-center gap-1.5 font-extrabold text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errInfo.title}</span>
                </div>
                <p className="font-medium text-red-800">{errInfo.detail}</p>
                <p className="text-[11px] text-red-700/90">{errInfo.hint}</p>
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
                <p className="text-[11px] text-[#6E595D] mt-1.5 leading-snug">{roleHint}</p>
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

              {/* Gmail / Email Address */}
              <div className="relative">
                <User className="w-4 h-4 text-[#4A252A] absolute left-3.5 top-3.5" />
                <input
                  required
                  type="email"
                  autoComplete="username"
                  aria-label="Gmail or Email Address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Gmail or Email Address"
                  className="w-full rounded-xl bg-[#FFFDF9] border border-[#D6C3A8] pl-10 pr-3 py-2.5 text-sm text-[#221417] placeholder-[#8C7A7D] focus:outline-none focus:border-[#7C101E] focus:ring-2 focus:ring-[#D49A2A]/35"
                />
              </div>

              {/* Password with Show/Hide Toggle */}
              <div className="relative">
                <Lock className="w-4 h-4 text-[#4A252A] absolute left-3.5 top-3.5" />
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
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
                  onClick={() => setShowRecoveryModal(true)}
                  className="inline-flex items-center gap-1 font-bold text-[#7C101E] hover:underline"
                >
                  <HelpCircle className="w-3.5 h-3.5" /> Forgot Password?
                </button>
              </div>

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

              <button
                type="button"
                onClick={handleInstallApp}
                className="w-full py-2 px-3 rounded-xl border border-[#D49A2A] bg-[#FDF6EA] hover:bg-[#FAF0DC] text-[#5B0812] font-extrabold text-xs inline-flex items-center justify-center gap-2 transition"
              >
                <Smartphone className="w-4 h-4 text-[#7C101E]" />
                <span>{pwaState.isInstalled ? 'Installed on Device · Connected Live' : 'Install App on Phone, Tablet or PC'}</span>
              </button>
            </div>

            {/* Developer Access (Matches Blueprint — Strictly Protected by Password + TOTP MFA + Device Verification) */}
            <div className="mt-3.5 pt-3 border-t border-[#E6D5BC] space-y-2">
              <div className="flex items-center justify-center gap-2 flex-wrap">
                <Link
                  to="/gbs-dev-portal"
                  aria-label="Developer Access — For authorised developers only"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#D49A2A] bg-gradient-to-r from-[#FFF6E5] via-[#FFFDF9] to-[#FFF2D6] hover:from-[#FCECC8] hover:to-[#FADFA3] text-[#4A050D] font-extrabold text-xs shadow-[0_0_16px_rgba(212,154,42,0.45)] transition"
                >
                  <Code2 className="w-4 h-4 text-[#7C101E]" />
                  <span>Developer Access</span>
                  <Lock className="w-3.5 h-3.5 text-[#7C101E]" />
                </Link>
                <span className="px-2.5 py-1 rounded-lg bg-[#221417] text-[#FCE18D] text-[10px] font-bold shadow">
                  For authorised developers only
                </span>
              </div>

              {/* Bottom Security Seal */}
              <div className="flex items-center justify-center gap-1.5 text-[11px] font-bold text-[#3D282C] pt-1">
                <ShieldCheck className="w-4 h-4 text-[#15803D]" />
                <span>Secure &amp; Trusted</span>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* BOTTOM ROYAL CRIMSON & DIAGONAL BURNISHED GOLD FOOTER BAR (Exact Blueprint Footer) */}
      <footer className="relative z-10 border-t-2 border-[#D49A2A] bg-[#5B0812] text-[#FFF7E8] overflow-hidden">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-8 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-5 py-3">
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
            className="py-3 px-6 sm:pl-10 sm:pr-7 font-extrabold italic text-[#28050A] shadow-md rounded-full sm:rounded-none mb-2 sm:mb-0"
            style={{
              background: 'linear-gradient(90deg, #FCE18D 0%, #D49A2A 100%)',
              clipPath: 'polygon(14px 0, 100% 0, 100% 100%, 0 100%)'
            }}
          >
            Build a Smarter Future Together
          </div>
        </div>
      </footer>

      {/* GUIDED ACCOUNT & PASSWORD RECOVERY MODAL */}
      {showRecoveryModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recovery-modal-title"
          onClick={() => setShowRecoveryModal(false)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border-2 border-[#D49A2A] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 bg-gradient-to-r from-[#5B0812] to-[#7A1220] text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-[#FCE18D]" />
                <h3 id="recovery-modal-title" className="text-sm font-black">
                  Account &amp; Password Recovery Guide
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close Recovery Guide"
                onClick={() => setShowRecoveryModal(false)}
                className="p-1 rounded-lg hover:bg-white/15 text-amber-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs text-[#3D282C]">
              <div className="p-3 rounded-xl bg-[#FDF6EA] border border-[#E6D5BC] space-y-1">
                <div className="font-extrabold text-[#6B0D18]">1. Staff Member (Engineer, Mechanic, Operator, Owner)</div>
                <p>
                  Ask your <strong>Organization Administrator</strong> to verify your approved status or issue a credential reset for your registered email address.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#FDF6EA] border border-[#E6D5BC] space-y-1">
                <div className="font-extrabold text-[#6B0D18]">2. Organization Administrator</div>
                <p>
                  Contact GBS Support at <strong>support@gbscompany.com</strong> with your registered institution name and application reference code for verified reset assistance.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#FDF6EA] border border-[#E6D5BC] space-y-1">
                <div className="font-extrabold text-[#6B0D18]">3. Waiting on New Organization Approval?</div>
                <p>
                  Use the live Onboarding Application Tracker to check your approval status or submit any requested corrections.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <Link
                  to="/onboarding/track"
                  className="px-4 py-2 rounded-xl font-extrabold text-white bg-[#6B0D18] hover:bg-[#8B1422] transition"
                >
                  Track Onboarding Status
                </Link>
                <button
                  type="button"
                  onClick={() => setShowRecoveryModal(false)}
                  className="px-4 py-2 rounded-xl font-bold border border-[#D6C3A8] text-[#5B0812] hover:bg-[#FDF6EA] transition"
                >
                  Return to Sign In
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* UNIVERSAL CROSS-DEVICE INSTALL APP MODAL (Android / iOS / Windows / macOS) */}
      {showInstallModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-app-modal-title"
          onClick={() => setShowInstallModal(false)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border-2 border-[#D49A2A] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 bg-gradient-to-r from-[#5B0812] to-[#7A1220] text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-5 h-5 text-[#FCE18D]" />
                <h3 id="install-app-modal-title" className="text-sm font-black">
                  Install GBS UIMDES on Your Device
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close Install Guide"
                onClick={() => setShowInstallModal(false)}
                className="p-1 rounded-lg hover:bg-white/15 text-amber-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-[#3D282C]">
              <p className="font-semibold text-[#5B0812]">
                Once installed, GBS UIMDES opens full-screen like a native app, stays connected to the live cloud database, and upgrades automatically whenever new updates are released.
              </p>
              <div className="p-3 rounded-xl bg-[#FDF6EA] border border-[#E6D5BC] space-y-1">
                <div className="font-extrabold text-[#6B0D18]">Windows / macOS Laptop (Chrome or Edge)</div>
                <p>Click the <strong>Install App</strong> icon on the right side of the browser address bar (or open Browser Menu ⋮ → <strong>Cast, save, and share → Install GBS UIMDES</strong>).</p>
              </div>
              <div className="p-3 rounded-xl bg-[#FDF6EA] border border-[#E6D5BC] space-y-1">
                <div className="font-extrabold text-[#6B0D18]">Android Phone / Workshop Tablet (Chrome)</div>
                <p>Tap the <strong>⋮ Menu</strong> button at top-right → tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
              </div>
              <div className="p-3 rounded-xl bg-[#FDF6EA] border border-[#E6D5BC] space-y-1">
                <div className="font-extrabold text-[#6B0D18]">iPhone / iPad (Safari)</div>
                <p>Tap the <strong>Share</strong> icon (square with upward arrow) at the bottom bar → scroll and tap <strong>Add to Home Screen → Add</strong>.</p>
              </div>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setShowInstallModal(false)}
                  className="px-4 py-2 rounded-xl font-extrabold text-white bg-[#6B0D18] hover:bg-[#8B1422] transition"
                >
                  Got It
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
