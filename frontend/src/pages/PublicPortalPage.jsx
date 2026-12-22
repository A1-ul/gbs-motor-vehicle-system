import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Play, Building2, ShieldAlert, ArrowRight, BookOpen, Cpu, LogIn } from 'lucide-react';
import { useAuth, ROLE_META, ROLE_ROUTE_MAP } from '../context/AuthContext';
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
    <div className="min-h-screen bg-gbs-950 text-slate-100">
      {/* Top Navbar */}
      <header className="border-b border-slate-800/90 bg-gbs-950/95 sticky top-0 z-30 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-sky-500/20 border border-sky-500/40 flex items-center justify-center text-sky-400">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[11px] font-bold tracking-widest text-sky-400 uppercase">
                GBS COMPANY OF MANAGEMENT SYSTEMS
              </div>
              <div className="text-base font-extrabold text-white">
                GBS UIMDES — Universal Intelligent Machine Diagnostic &amp; Engineering System
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link to="/login" className="gbs-btn-secondary text-xs border-sky-500/40 text-sky-300">
              <LogIn className="w-4 h-4" /> Main Sign In
            </Link>
            <Link to="/onboarding" className="gbs-btn-secondary text-xs border-emerald-500/40 text-emerald-300">
              <Building2 className="w-4 h-4" /> Universal Onboarding
            </Link>
            <Link to="/register-institution" className="gbs-btn-secondary text-xs">
              <Building2 className="w-4 h-4" /> Register Organization
            </Link>
            <button onClick={handleLaunchDemo} disabled={loading} className="gbs-btn-primary text-xs">
              <Play className="w-4 h-4" /> {loading ? 'Provisioning Isolated Sandbox...' : 'Launch Live Demo Sandbox'}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-12">
        {demoErr && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-sm text-red-200">{demoErr}</div>}

        {/* Hero Banner */}
        <section className="gbs-panel overflow-hidden grid lg:grid-cols-2 border-sky-500/30">
          <div className="p-6 sm:p-10 flex flex-col justify-center space-y-5">
            <span className="inline-flex w-fit items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
              PostgreSQL 18 Multi-Tenant • 43 Active Engineering Modules
            </span>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-white leading-tight">
              Diagnose, Localize in 3D, Fix Without Restrictions &amp; Verify Every Vehicle or Heavy Machine.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Full-stack automotive, electric-hybrid powertrain, industrial motor, and heavy excavator intelligence — uniting visual diagnostic cable matching, 7 protocols, 3D exploded digital twins, guided repairs, tamper-evident PDF engineering reports, and live WebRTC expert consultations.
            </p>
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>Unrestricted Issue Resolution Policy:</strong> All diagnostic, disassembly, calibration, DTC clear (audited), and repair methods are enabled across qualified workflows with real-time safety advisories and post-repair verification.
              </span>
            </div>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link to="/login" className="gbs-btn-primary">
                <LogIn className="w-4 h-4" /> Main Sign In
              </Link>
              <button onClick={handleLaunchDemo} disabled={loading} className="gbs-btn-secondary border-emerald-500/40 text-emerald-300">
                <Play className="w-4 h-4" /> Launch Instant Isolated Demo
              </button>
              <Link to="/onboarding" className="gbs-btn-secondary border-sky-500/40 text-sky-200">
                <Building2 className="w-4 h-4" /> Universal Onboarding Engine (All GBS Systems)
              </Link>
              <Link to="/onboarding/track" className="gbs-btn-secondary">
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
            <div className="absolute inset-0 bg-gradient-to-t from-gbs-950/90 via-transparent to-transparent flex items-end p-5">
              <div className="text-xs text-slate-200">
                Real-Time Diagnostic Hardware Bridge + Three.js MAAIE 3D Twins
              </div>
            </div>
          </div>
        </section>

        {/* Two-Track Separation: Live Production vs Isolated Demo Learning Mode (REQ-072 & REQ-073) */}
        <section className="grid md:grid-cols-2 gap-5">
          <div className="gbs-panel p-6 border-sky-500/40 space-y-3">
            <div className="flex items-center justify-between">
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/40 uppercase">
                Live Production System
              </span>
              <span className="text-[11px] text-slate-400 font-mono">Developer Approved</span>
            </div>
            <h2 className="text-xl font-extrabold text-white">For Registered Companies &amp; Approved Staff</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Organizations register their company profile, await <strong>GBS Developer approval</strong> to activate their Organization Administrator, and then the Organization Administrator verifies and approves their own engineers, mechanics, OEM technicians, operators, and vehicle owners on the real production database.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <Link to="/register-institution" className="gbs-btn-primary text-xs">
                <Building2 className="w-4 h-4" /> Register Live Organization
              </Link>
              <a href="#role-portals" className="gbs-btn-secondary text-xs">
                Staff Role Sign-In <ArrowRight className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          <div className="gbs-panel p-6 border-emerald-500/40 space-y-3">
            <div className="flex items-center justify-between">
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 uppercase">
                Isolated Demo Learning Mode
              </span>
              <span className="text-[11px] text-emerald-300 font-mono">Separate Demo DB · Auto-Purged</span>
            </div>
            <h2 className="text-xl font-extrabold text-white">Learn the Full System Identically to Live Production</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Launch an instant, pre-loaded learning workspace running the exact same dashboards, 3D Digital Twins, diagnostics, guided repairs, and Admin staff-approval workflow across all 6 roles inside a <strong>separate Demo Database</strong>. Auto-expires cleanly and never touches live company data.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button onClick={handleLaunchDemo} disabled={loading} className="gbs-btn-primary text-xs bg-emerald-600 hover:bg-emerald-500">
                <Play className="w-4 h-4" /> {loading ? 'Provisioning Isolated Demo...' : 'Launch Full Interactive Demo'}
              </button>
            </div>
          </div>
        </section>

        {/* Compulsory Role-Specific Login Selection (DEVELOPER strictly excluded) */}
        <section id="role-portals" className="space-y-4">
          <div>
            <h2 className="text-2xl font-extrabold text-white">Compulsory Role-Specific Access Portals</h2>
            <p className="text-sm text-slate-400">
              Select your verified organization role below to sign in or submit a registration request for Organization Administrator approval.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {Object.entries(ROLE_META).map(([roleCode, meta]) => (
              <div key={roleCode} className="gbs-panel overflow-hidden flex flex-col hover:border-sky-500/50 transition">
                <div className="h-44 overflow-hidden relative">
                  <img src={meta.image} alt={meta.label} className="w-full h-full object-cover" />
                  <span className="absolute top-3 left-3 px-2.5 py-1 rounded-md text-[11px] font-bold bg-gbs-950/85 text-sky-300 border border-sky-500/30">
                    {meta.badge}
                  </span>
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-white text-base">{meta.label}</h3>
                    <p className="text-xs text-slate-400 mt-1">
                      Tailored workspace with role-verified RBAC permissions &amp; live telemetry.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Link to={`/login/${roleCode}`} className="gbs-btn-primary flex-1 text-xs py-2">
                      Sign In <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                    <Link to={`/signup/${roleCode}`} className="gbs-btn-secondary text-xs py-2">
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
          <h2 className="text-2xl font-extrabold text-white">Engineering Systems &amp; Field Hardware Coverage</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {CAPABILITY_ASSETS.map((item) => (
              <div key={item.title} className="gbs-panel overflow-hidden">
                <div className="h-40 overflow-hidden">
                  <img src={item.img} alt={item.title} className="w-full h-full object-cover" />
                </div>
                <div className="p-3 flex items-center justify-between">
                  <span className="text-xs font-bold text-white">{item.title}</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/15 text-sky-300">{item.tag}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Public Operating Walkthroughs & Interactive Video-Style Player (Excluding DEVELOPER) */}
        {guides.length > 0 && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-white">
                <BookOpen className="w-5 h-5 text-sky-400" />
                <h2 className="text-xl font-extrabold">Interactive Role Walkthrough Presentations &amp; AI Voice Guides</h2>
              </div>
              <select
                aria-label="Preview role walkthrough"
                value={previewRole}
                onChange={(e) => setPreviewRole(e.target.value)}
                className="gbs-input py-1.5 text-xs w-64"
              >
                {Object.entries(ROLE_META).map(([code, meta]) => (
                  <option key={code} value={code}>Walkthrough: {meta.label}</option>
                ))}
              </select>
            </div>
            <RoleWalkthroughPlayer roleCode={previewRole} />
            <div className="grid md:grid-cols-2 gap-4">
              {guides.map((g) => (
                <div key={g.id} className="gbs-panel p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sky-300">{g.display_name}</span>
                    <span className="text-slate-400 font-mono">{g.presentation_duration_sec}s walkthrough</span>
                  </div>
                  <div className="font-semibold text-white text-sm">{g.title}</div>
                  <p className="text-slate-300">{g.voice_script}</p>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
