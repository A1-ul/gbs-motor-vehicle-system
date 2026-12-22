import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Play,
  Building2,
  ShieldAlert,
  ArrowRight,
  BookOpen,
  LogIn,
  Sun,
  Moon,
  ShieldCheck,
  CheckCircle2
} from 'lucide-react';
import { useAuth, ROLE_META, ROLE_ROUTE_MAP } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import GbsSystemLogo from '../components/GbsSystemLogo';
import RoleWalkthroughPlayer from '../components/RoleWalkthroughPlayer';
import { apiRequest } from '../services/api';

const CAPABILITY_ASSETS = [
  { title: 'Hybrid & ICE Engine Diagnostics', img: '/assets/images/dashboard-automotive.png', tag: 'OBD-II / CAN-FD / UDS' },
  { title: 'Heavy Excavator 15-Pt & Hydraulics', img: '/assets/images/dashboard-heavy-excavator.png', tag: 'SAE J1939' },
  { title: 'Motherboard & Signal Intelligence', img: '/assets/images/dashboard-motherboard-ecu.png', tag: 'ECU PCB Probe' },
  { title: 'Visual Cable & Port ID', img: '/assets/images/cable-obd2-connector.png', tag: 'Zero Guesswork' },
  { title: 'Industrial Motors & 3D Anatomy', img: '/assets/images/dashboard-industrial-motor.png', tag: 'Three.js Digital Twin' },
  { title: 'Live Video & Voice Mesh Consultation', img: '/assets/images/consultation-live-mesh.png', tag: 'WebRTC Multi-Party' }
];

export default function PublicPortalPage() {
  const { launchDemoSandbox, loading } = useAuth();
  const { isDark, setTheme } = useTheme();
  const navigate = useNavigate();
  const [guides, setGuides] = useState([]);
  const [previewRole, setPreviewRole] = useState('ENGINEER');
  const [demoErr, setDemoErr] = useState('');

  useEffect(() => {
    apiRequest('/guides').then((r) => setGuides(r.guides || [])).catch(() => {});
  }, []);

  const handleLaunchDemo = async () => {
    setDemoErr('');
    try {
      const { user } = await launchDemoSandbox();
      navigate(ROLE_ROUTE_MAP[user.roleCode] || '/dashboard/engineer');
    } catch (e) {
      setDemoErr(e.message);
    }
  };

  return (
    <div
      className={`min-h-screen flex flex-col transition-colors ${
        isDark ? 'bg-[#17090C] text-[#F8EFE2]' : 'bg-[#FDF9F2] text-[#2B1014]'
      }`}
    >
      {/* Top Royal Crimson & Gold Navbar */}
      <header className="sticky top-0 z-30 bg-gradient-to-r from-[#4A050D] via-[#6B0D18] to-[#5B0812] border-b-2 border-[#D49A2A] shadow-lg text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-3">
            <GbsSystemLogo size={46} />
            <div>
              <div className="text-[11px] font-bold tracking-[0.18em] text-[#F3C969] uppercase">
                GBS COMPANY OF MANAGEMENT SYSTEMS · INTELLIGENCE TALKS TO WISDOM
              </div>
              <div className="text-sm sm:text-base font-black text-white leading-tight">
                GBS UIMDES — Universal Intelligent Machine Diagnostic &amp; Engineering System
              </div>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/20 border border-[#D49A2A]/40 text-amber-100 transition"
            >
              {isDark ? <Sun className="w-3.5 h-3.5 text-[#F3C969]" /> : <Moon className="w-3.5 h-3.5 text-[#F3C969]" />}
              <span className="hidden sm:inline">{isDark ? 'Light' : 'Dark'}</span>
            </button>
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold bg-gradient-to-r from-[#D49A2A] to-[#B8801C] text-[#2B1014] hover:brightness-110 shadow transition"
            >
              <LogIn className="w-4 h-4" /> Main Sign In
            </Link>
            <Link
              to="/onboarding"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/20 border border-[#F3C969]/40 text-white transition"
            >
              <Building2 className="w-4 h-4 text-[#F3C969]" /> Universal Onboarding
            </Link>
            <Link
              to="/register-institution"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white/5 hover:bg-white/15 border border-white/20 text-amber-100 transition"
            >
              Register Organization
            </Link>
            <button
              onClick={handleLaunchDemo}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow transition disabled:opacity-60"
            >
              <Play className="w-4 h-4" /> {loading ? 'Starting Demo...' : 'Launch Live Demo'}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto w-full flex-1 px-4 sm:px-6 py-8 space-y-12">
        {demoErr && (
          <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-sm text-red-700 dark:text-red-200">
            {demoErr}
          </div>
        )}

        {/* Hero Banner */}
        <section
          className={`rounded-2xl overflow-hidden grid lg:grid-cols-2 border-2 shadow-xl ${
            isDark
              ? 'bg-[#240C11] border-[#D49A2A]/40 shadow-black/40'
              : 'bg-white border-[#E5CFA6] shadow-[#5B0812]/10'
          }`}
        >
          <div className="p-6 sm:p-10 flex flex-col justify-center space-y-5">
            <span
              className={`inline-flex w-fit items-center gap-2 px-3 py-1 rounded-full text-xs font-extrabold border ${
                isDark
                  ? 'bg-[#D49A2A]/20 text-[#F3C969] border-[#D49A2A]/40'
                  : 'bg-[#FAF0DE] text-[#7A1220] border-[#E5CFA6]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#D49A2A]" />
              PostgreSQL 18 Multi-Tenant · 43 Active Engineering Modules
            </span>
            <h1
              className={`text-3xl sm:text-4xl font-black leading-tight ${
                isDark ? 'text-white' : 'text-[#5B0812]'
              }`}
            >
              Diagnose, Localize in 3D, Fix Without Restrictions &amp; Verify Every Vehicle or Heavy Machine.
            </h1>
            <p className={`text-sm leading-relaxed ${isDark ? 'text-amber-100/80' : 'text-[#5E3E33]'}`}>
              Full-stack automotive, electric-hybrid powertrain, industrial motor, and heavy excavator intelligence — uniting visual diagnostic cable matching, 7 protocols, 3D exploded digital twins, guided repairs, tamper-evident PDF engineering reports, and live WebRTC expert consultations.
            </p>
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                isDark
                  ? 'bg-[#36161B] border-[#D49A2A]/40 text-amber-200'
                  : 'bg-[#FFF6E5] border-[#E5C27A] text-[#6B3B12]'
              }`}
            >
              <ShieldAlert className="w-4 h-4 text-[#C68A1E] shrink-0 mt-0.5" />
              <span>
                <strong>Unrestricted Issue Resolution Policy:</strong> All diagnostic, disassembly, calibration, DTC clear (audited), and repair methods are enabled across qualified workflows with real-time safety advisories and post-repair verification.
              </span>
            </div>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-extrabold text-white bg-gradient-to-r from-[#5B0812] via-[#7A1220] to-[#5B0812] hover:brightness-110 border border-[#D49A2A]/60 shadow-md transition"
              >
                <LogIn className="w-4 h-4 text-[#F3C969]" /> Main Sign In
              </Link>
              <button
                onClick={handleLaunchDemo}
                disabled={loading}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow transition disabled:opacity-60"
              >
                <Play className="w-4 h-4" /> Launch Instant Isolated Demo
              </button>
              <Link
                to="/onboarding"
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border transition ${
                  isDark
                    ? 'bg-[#331118] border-[#D49A2A]/45 text-[#F3C969] hover:bg-[#441720]'
                    : 'bg-[#FAF0DE] border-[#D49A2A]/60 text-[#5B0812] hover:bg-[#F3E1BF]'
                }`}
              >
                <Building2 className="w-4 h-4 text-[#B07A18]" /> Universal Onboarding Engine
              </Link>
              <Link
                to="/onboarding/track"
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold border transition ${
                  isDark
                    ? 'bg-white/5 border-white/15 text-amber-100 hover:bg-white/10'
                    : 'bg-white border-[#E5CFA6] text-[#5B0812] hover:bg-[#FAF1E2]'
                }`}
              >
                Track Application
              </Link>
            </div>
          </div>

          <div className="h-64 lg:h-auto relative">
            <img
              src="/assets/images/login-engineer.png"
              alt="GBS Diagnostic Engineer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#3B040B]/90 via-transparent to-transparent flex items-end p-5">
              <div className="text-xs font-semibold text-amber-100 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#F3C969]" />
                Real-Time Diagnostic Hardware Bridge + Three.js MAAIE 3D Twins
              </div>
            </div>
          </div>
        </section>

        {/* Two-Track Separation: Live Production vs Isolated Demo Learning Mode */}
        <section className="grid md:grid-cols-2 gap-5">
          <div
            className={`rounded-2xl border-2 p-6 space-y-3 shadow-md ${
              isDark ? 'bg-[#240C11] border-[#D49A2A]/40' : 'bg-white border-[#E5CFA6]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="px-3 py-1 rounded-full text-[11px] font-extrabold bg-[#6B0D18] text-[#F3C969] border border-[#D49A2A]/50 uppercase">
                Live Production System
              </span>
              <span className={`text-[11px] font-mono ${isDark ? 'text-amber-200/70' : 'text-[#8A6758]'}`}>
                Approved Organizations
              </span>
            </div>
            <h2 className={`text-xl font-black ${isDark ? 'text-white' : 'text-[#5B0812]'}`}>
              For Registered Companies &amp; Approved Staff
            </h2>
            <p className={`text-xs leading-relaxed ${isDark ? 'text-amber-100/75' : 'text-[#5E3E33]'}`}>
              Organizations submit their profile through GBS Universal Onboarding, receive formal approval to activate their Organization Administrator, and then verify and approve their own engineers, mechanics, OEM technicians, operators, and vehicle owners on the real production database.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <Link
                to="/onboarding"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold text-white bg-gradient-to-r from-[#5B0812] to-[#7A1220] border border-[#D49A2A]/50 hover:brightness-110 transition"
              >
                <Building2 className="w-4 h-4 text-[#F3C969]" /> Register Live Organization
              </Link>
              <Link
                to="/login"
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                  isDark
                    ? 'border-[#D49A2A]/35 text-[#F3C969] hover:bg-white/5'
                    : 'border-[#E5CFA6] text-[#5B0812] hover:bg-[#FAF1E2]'
                }`}
              >
                Main Login Page <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          <div
            className={`rounded-2xl border-2 p-6 space-y-3 shadow-md ${
              isDark ? 'bg-[#1D1712] border-emerald-500/40' : 'bg-[#F3FBF7] border-emerald-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="px-3 py-1 rounded-full text-[11px] font-extrabold bg-emerald-700 text-white uppercase">
                Isolated Demo Learning Mode
              </span>
              <span className="text-[11px] text-emerald-700 dark:text-emerald-300 font-mono">
                Separate Demo DB · Auto-Purged
              </span>
            </div>
            <h2 className={`text-xl font-black ${isDark ? 'text-white' : 'text-emerald-950'}`}>
              Learn the Full System Identically to Live Production
            </h2>
            <p className={`text-xs leading-relaxed ${isDark ? 'text-emerald-100/80' : 'text-emerald-900/80'}`}>
              Launch an instant, pre-loaded learning workspace running the exact same dashboards, 3D Digital Twins, diagnostics, guided repairs, and Admin staff-approval workflow across all 6 roles inside a <strong>separate Demo Database</strong>. Auto-expires cleanly and never touches live company data.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                onClick={handleLaunchDemo}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow transition disabled:opacity-60"
              >
                <Play className="w-4 h-4" /> {loading ? 'Provisioning Isolated Demo...' : 'Launch Full Interactive Demo'}
              </button>
            </div>
          </div>
        </section>

        {/* Role-Specific Access Portals (6 Organization Roles) */}
        <section id="role-portals" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className={`text-2xl font-black ${isDark ? 'text-white' : 'text-[#5B0812]'}`}>
                Role-Specific Access Portals
              </h2>
              <p className={`text-sm ${isDark ? 'text-amber-100/70' : 'text-[#7B5546]'}`}>
                Choose your verified organization role below to sign in directly or register for Organization Administrator approval.
              </p>
            </div>
            <Link
              to="/login"
              className={`text-xs font-extrabold inline-flex items-center gap-1 hover:underline ${
                isDark ? 'text-[#F3C969]' : 'text-[#7A1220]'
              }`}
            >
              Or use Unified Main Login <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {Object.entries(ROLE_META).map(([roleCode, meta]) => (
              <div
                key={roleCode}
                className={`rounded-2xl border overflow-hidden flex flex-col shadow-md transition hover:-translate-y-0.5 ${
                  isDark
                    ? 'bg-[#240C11] border-[#D49A2A]/30 hover:border-[#F3C969]'
                    : 'bg-white border-[#E5CFA6] hover:border-[#7A1220]'
                }`}
              >
                <div className="h-44 overflow-hidden relative">
                  <img src={meta.image} alt={meta.label} className="w-full h-full object-cover" />
                  <span className="absolute top-3 left-3 px-2.5 py-1 rounded-md text-[11px] font-bold bg-[#46060E]/90 text-[#F3C969] border border-[#D49A2A]/50">
                    {meta.badge}
                  </span>
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className={`font-extrabold text-base ${isDark ? 'text-white' : 'text-[#5B0812]'}`}>
                      {meta.label}
                    </h3>
                    <p className={`text-xs mt-1 ${isDark ? 'text-amber-100/70' : 'text-[#7B5546]'}`}>
                      Tailored workspace with role-verified permissions and real-time operational records.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Link
                      to={`/login/${roleCode}`}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-extrabold text-white bg-gradient-to-r from-[#5B0812] to-[#7A1220] border border-[#D49A2A]/45 hover:brightness-110 transition"
                    >
                      Sign In <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                    <Link
                      to={`/signup/${roleCode}`}
                      className={`inline-flex items-center justify-center py-2 px-3 rounded-xl text-xs font-bold border transition ${
                        isDark
                          ? 'border-[#D49A2A]/35 text-[#F3C969] hover:bg-white/5'
                          : 'border-[#E5CFA6] text-[#5B0812] hover:bg-[#FAF1E2]'
                      }`}
                    >
                      Register
                    </Link>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Engineering Hardware & Field Capabilities Gallery */}
        <section className="space-y-4">
          <h2 className={`text-2xl font-black ${isDark ? 'text-white' : 'text-[#5B0812]'}`}>
            Engineering Systems &amp; Field Hardware Coverage
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {CAPABILITY_ASSETS.map((item) => (
              <div
                key={item.title}
                className={`rounded-2xl border overflow-hidden shadow-sm ${
                  isDark ? 'bg-[#240C11] border-[#D49A2A]/30' : 'bg-white border-[#E5CFA6]'
                }`}
              >
                <div className="h-40 overflow-hidden">
                  <img src={item.img} alt={item.title} className="w-full h-full object-cover" />
                </div>
                <div className="p-3.5 flex items-center justify-between gap-2">
                  <span className={`text-xs font-extrabold ${isDark ? 'text-white' : 'text-[#5B0812]'}`}>
                    {item.title}
                  </span>
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-[#FAF0DE] text-[#7A1220] border border-[#E5CFA6] shrink-0">
                    {item.tag}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Public Operating Walkthroughs & Interactive Video-Style Player */}
        {guides.length > 0 && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-[#D49A2A]" />
                <h2 className={`text-xl font-black ${isDark ? 'text-white' : 'text-[#5B0812]'}`}>
                  Interactive Role Walkthrough Presentations &amp; AI Voice Guides
                </h2>
              </div>
              <select
                aria-label="Preview role walkthrough"
                value={previewRole}
                onChange={(e) => setPreviewRole(e.target.value)}
                className="gbs-input py-1.5 text-xs w-64"
              >
                {Object.entries(ROLE_META).map(([code, meta]) => (
                  <option key={code} value={code}>
                    Walkthrough: {meta.label}
                  </option>
                ))}
              </select>
            </div>
            <RoleWalkthroughPlayer roleCode={previewRole} />
            <div className="grid md:grid-cols-2 gap-4">
              {guides.map((g) => (
                <div
                  key={g.id}
                  className={`rounded-2xl border p-4 space-y-2 text-xs shadow-sm ${
                    isDark ? 'bg-[#240C11] border-[#D49A2A]/30' : 'bg-white border-[#E5CFA6]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-[#B07A18] dark:text-[#F3C969]">{g.display_name}</span>
                    <span className="text-[11px] opacity-70 font-mono">{g.presentation_duration_sec}s walkthrough</span>
                  </div>
                  <div className={`font-bold text-sm ${isDark ? 'text-white' : 'text-[#5B0812]'}`}>{g.title}</div>
                  <p className={isDark ? 'text-amber-100/75' : 'text-[#5E3E33]'}>{g.voice_script}</p>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {/* Bottom Royal Crimson & Gold Footer */}
      <footer className="mt-10 bg-gradient-to-r from-[#4A050D] via-[#6B0D18] to-[#5B0812] border-t-2 border-[#D49A2A] text-amber-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span>© 2026 GBS Company of Management Systems. All Rights Reserved.</span>
          <span className="font-black tracking-wider text-[#F3C969]">“INTELLIGENCE TALKS TO WISDOM”</span>
          <span>www.gbscompany.com · Build a Smarter Future Together</span>
        </div>
      </footer>
    </div>
  );
}
