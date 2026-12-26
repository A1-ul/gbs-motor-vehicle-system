import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Shield, Building2, Users, Clock, MapPin, Activity, HardDrive, Database,
  Power, Lock, RefreshCw, CheckCircle2, AlertCircle, Layers, Menu, X,
  Sun, Moon, Calendar, Maximize2, Minimize2, ChevronRight, Globe, ArrowUp,
  Eye, EyeOff, ArrowLeft, ShieldAlert
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useListState } from '../hooks/useListState';
import { apiRequest } from '../services/api';
import { connectNamespace } from '../services/socket';
import GbsSystemLogo from '../components/GbsSystemLogo';
import { KpiStatGrid } from '../components/DashboardOverviewWidgets';
import EmptyState from '../components/EmptyState';
import DeveloperTenantsSection from './developer/DeveloperTenantsSection';
import DeveloperUsersSection from './developer/DeveloperUsersSection';
import DeveloperCountdownsSection from './developer/DeveloperCountdownsSection';
import DeveloperPaymentsConsoleSection from './developer/DeveloperPaymentsConsoleSection';
import DeveloperMapSection from './developer/DeveloperMapSection';
import DeveloperSystemOpsSection from './developer/DeveloperSystemOpsSection';
import DeveloperBackupsSection from './developer/DeveloperBackupsSection';
import DeveloperDataAuditSection from './developer/DeveloperDataAuditSection';
import DeveloperOnboardingSection from './developer/DeveloperOnboardingSection';
import DeveloperMigrationsSection from './developer/DeveloperMigrationsSection';
import DeveloperSupportPanel from './developer/DeveloperSupportPanel';

const DEV_TABS = [
  { id: 'tenants', label: 'Organizations & Commands', icon: Building2 },
  { id: 'onboarding', label: 'Onboarding Engine (UIOE)', icon: Layers },
  { id: 'migrations', label: 'Data Migration Engine', icon: Database },
  { id: 'users', label: 'System Users', icon: Users },
  { id: 'countdowns', label: 'Countdowns & Revenue', icon: Clock },
  { id: 'map', label: 'Live GPS & Geofences', icon: MapPin },
  { id: 'ops', label: 'Telemetry, Remote & Deploys', icon: Activity },
  { id: 'backups', label: 'Backups & Restore', icon: HardDrive },
  { id: 'audit', label: 'Data Audit & 5-Ch Logs', icon: Database }
];

function getDevBrowserFingerprint() {
  try {
    const existing = localStorage.getItem('gbs_dev_browser_fp');
    if (existing) return existing;
    const generated = `GBS-DEV-BROWSER-${(globalThis.crypto?.randomUUID?.() || String(Date.now())).replace(/-/g, '').slice(0, 10).toUpperCase()}`;
    localStorage.setItem('gbs_dev_browser_fp', generated);
    return generated;
  } catch (_) {
    return 'GBS-DEV-CONSOLE-BROWSER';
  }
}

function formatLockCountdown(seconds) {
  const s = Math.max(0, Number(seconds || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function HiddenDeveloperPortal() {
  const { devSession, loginDeveloper, verifyDeveloperDevice, logoutDeveloper } = useAuth();
  const { isDark, setTheme } = useTheme();
  const navigate = useNavigate();

  const [browserFp] = useState(() => getDevBrowserFingerprint());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [lockoutState, setLockoutState] = useState({ locked: false, remainingSeconds: 0, lockedUntil: null });
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [nowClock, setNowClock] = useState(() => new Date());
  const [isFullscreen, setIsFullscreen] = useState(false);

  const { getParam, setParam } = useListState({ tab: 'tenants' });
  const activeTab = getParam('tab') || 'tenants';
  const setActiveTab = (nextTab) => {
    setParam('tab', nextTab);
    setSidebarOpen(false);
  };
  const [loadingData, setLoadingData] = useState(false);

  const [envInfo, setEnvInfo] = useState(null);
  const [consoleData, setConsoleData] = useState(null);
  const [systemUsers, setSystemUsers] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [intrusionAttempts, setIntrusionAttempts] = useState([]);
  const [supportData, setSupportData] = useState({ messages: [], calls: [], tenantAdmins: [] });
  const [incomingSupportCall, setIncomingSupportCall] = useState(null);
  const [countdowns, setCountdowns] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [locationsData, setLocationsData] = useState(null);
  const [telemetry, setTelemetry] = useState(null);
  const [maintenanceMode, setMaintenanceMode] = useState(null);
  const [crashReports, setCrashReports] = useState([]);
  const [deployments, setDeployments] = useState(null);
  const [backups, setBackups] = useState([]);
  const [dataAudit, setDataAudit] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [devices, setDevices] = useState([]);
  const [loginBgHealth, setLoginBgHealth] = useState(null);
  const [commandSearch, setCommandSearch] = useState('');

  // In-session Lock Console action (returns immediately to Developer login vault)
  const handleLockConsole = () => {
    try {
      sessionStorage.removeItem('gbs_cde_access_token');
    } catch (_) {}
    logoutDeveloper();
  };

  // MANDATORY SIGN-OUT RULE: Always return strictly to the Main Login Page (/login).
  const handleDeveloperSignOut = () => {
    try {
      sessionStorage.removeItem('gbs_cde_access_token');
    } catch (_) {}
    logoutDeveloper();
    navigate('/login', { replace: true });
  };

  useEffect(() => {
    const onDevUnauthorized = () => {
      logoutDeveloper();
    };
    const onOpenTab = (e) => {
      const targetTab = e?.detail?.tabId || e?.detail;
      if (targetTab && DEV_TABS.some((t) => t.id === targetTab)) {
        setParam('tab', targetTab);
      }
    };
    window.addEventListener('gbs:developer-unauthorized', onDevUnauthorized);
    window.addEventListener('gbs_open_dashboard_tab', onOpenTab);
    return () => {
      window.removeEventListener('gbs:developer-unauthorized', onDevUnauthorized);
      window.removeEventListener('gbs_open_dashboard_tab', onOpenTab);
    };
  }, [logoutDeveloper, setParam]);

  useEffect(() => {
    const t = setInterval(() => setNowClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const loadDeveloperData = useCallback(async () => {
    setLoadingData(true);
    try {
      const settled = await Promise.allSettled([
        apiRequest('/dev-control/environment', { isDeveloper: true }),
        apiRequest('/dev-control/tenants/summary', { isDeveloper: true }),
        apiRequest('/dev-control/tenants', { isDeveloper: true }),
        apiRequest('/dev-control/users?limit=250', { isDeveloper: true }),
        apiRequest('/dev-control/users/online', { isDeveloper: true }),
        apiRequest('/dev-control/security/intrusion-attempts?limit=50', { isDeveloper: true }),
        apiRequest('/dev-control/support/overview', { isDeveloper: true }),
        apiRequest('/dev-control/countdowns', { isDeveloper: true }),
        apiRequest('/dev-control/analytics', { isDeveloper: true }),
        apiRequest('/dev-control/locations', { isDeveloper: true }),
        apiRequest('/dev-control/telemetry', { isDeveloper: true }),
        apiRequest('/dev-control/remote/maintenance-mode', { isDeveloper: true }),
        apiRequest('/dev-control/crash-reports', { isDeveloper: true }),
        apiRequest('/dev-control/deployments', { isDeveloper: true }),
        apiRequest('/dev-control/backups', { isDeveloper: true }),
        apiRequest('/dev-control/data-audit', { isDeveloper: true }),
        apiRequest('/dev-control/logs?limit=100', { isDeveloper: true }),
        apiRequest('/dev-control/devices', { isDeveloper: true }),
        apiRequest('/dev-control/login-background/health', { isDeveloper: true })
      ]);

      const unwrap = (idx, fallback = {}) => (
        settled[idx].status === 'fulfilled' ? (settled[idx].value || fallback) : fallback
      );
      const failedStreams = settled
        .map((r, i) => (r.status === 'rejected' ? `stream#${i + 1}: ${r.reason?.message || 'failed'}` : null))
        .filter(Boolean);
      if (failedStreams.length > 0) {
        setErr(`Developer telemetry warning (${failedStreams.length} stream(s)): ${failedStreams[0]}`);
      } else {
        setErr('');
      }

      const envRes = unwrap(0);
      const sumRes = unwrap(1);
      const tenRes = unwrap(2, { tenants: [] });
      const usrRes = unwrap(3, { users: [] });
      const onlineRes = unwrap(4, { onlineUsers: [] });
      const intrusionRes = unwrap(5, { attempts: [] });
      const supportRes = unwrap(6, { messages: [], calls: [], tenantAdmins: [] });
      const cdRes = unwrap(7, { tenants: [] });
      const anaRes = unwrap(8, { analytics: null });
      const locRes = unwrap(9, null);
      const telRes = unwrap(10, null);
      const maintRes = unwrap(11);
      const crashRes = unwrap(12, { crashReports: [] });
      const depRes = unwrap(13, null);
      const bkRes = unwrap(14, { backups: [] });
      const audRes = unwrap(15);
      const logRes = unwrap(16, { logs: [] });
      const devRes = unwrap(17, { devices: [] });
      const dlbsRes = unwrap(18, { health: null });

      setEnvInfo(envRes.environment || null);
      setConsoleData({ summary: sumRes.summary, tenants: tenRes.tenants || [] });
      setSystemUsers(usrRes.users || []);
      setOnlineUsers(onlineRes.onlineUsers || []);
      setIntrusionAttempts(intrusionRes.attempts || []);
      setSupportData(supportRes || { messages: [], calls: [], tenantAdmins: [] });
      setCountdowns(cdRes.tenants || []);
      setAnalytics(anaRes.analytics || null);
      setLocationsData(locRes || null);
      setTelemetry(telRes || null);
      setMaintenanceMode(maintRes.maintenanceMode || null);
      setCrashReports(crashRes.crashReports || []);
      setDeployments(depRes || null);
      setBackups(bkRes.backups || []);
      setDataAudit(audRes.audit || null);
      setAuditLogs(logRes.logs || []);
      setDevices(devRes.devices || []);
      setLoginBgHealth(dlbsRes.health || null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (!devSession) return undefined;
    loadDeveloperData();
    const sock = connectNamespace('/developer', true);
    const onLiveUpdate = () => loadDeveloperData();
    const onSupportCallIncoming = (payload) => {
      setIncomingSupportCall(payload);
      try {
        if (window.speechSynthesis && payload?.callerName) {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(
            `You have an incoming call from ${payload.callerName}`
          );
          window.speechSynthesis.speak(utter);
        }
      } catch {}
      loadDeveloperData();
    };
    sock.on('developer:tenant-registered', onLiveUpdate);
    sock.on('developer:tenant-updated', onLiveUpdate);
    sock.on('developer:countdowns', onLiveUpdate);
    sock.on('developer:maintenance-mode', onLiveUpdate);
    sock.on('developer:onboarding-submitted', onLiveUpdate);
    sock.on('developer:onboarding-updated', onLiveUpdate);
    sock.on('developer:onboarding-provisioned', onLiveUpdate);
    sock.on('developer:support-message', onLiveUpdate);
    sock.on('developer:support-call-incoming', onSupportCallIncoming);
    sock.on('developer:intrusion-alert', onLiveUpdate);
    sock.on('developer:payment-updated', onLiveUpdate);
    sock.on('developer:migration-progress', onLiveUpdate);
    return () => {
      sock.off('developer:tenant-registered', onLiveUpdate);
      sock.off('developer:tenant-updated', onLiveUpdate);
      sock.off('developer:countdowns', onLiveUpdate);
      sock.off('developer:maintenance-mode', onLiveUpdate);
      sock.off('developer:onboarding-submitted', onLiveUpdate);
      sock.off('developer:onboarding-updated', onLiveUpdate);
      sock.off('developer:onboarding-provisioned', onLiveUpdate);
      sock.off('developer:support-message', onLiveUpdate);
      sock.off('developer:support-call-incoming', onSupportCallIncoming);
      sock.off('developer:intrusion-alert', onLiveUpdate);
      sock.off('developer:payment-updated', onLiveUpdate);
      sock.off('developer:migration-progress', onLiveUpdate);
      sock.disconnect();
    };
  }, [devSession, loadDeveloperData]);

  useEffect(() => {
    if (devSession) return undefined;
    apiRequest(`/dev-control/auth/lockout-status?deviceFingerprint=${encodeURIComponent(browserFp)}`)
      .then((res) => {
        if (res?.locked) {
          setLockoutState({
            locked: true,
            remainingSeconds: Number(res.remainingSeconds || 1800),
            lockedUntil: res.lockedUntil || null
          });
        }
      })
      .catch(() => {});
    return undefined;
  }, [devSession, browserFp]);

  useEffect(() => {
    if (!lockoutState.locked) return undefined;
    const t = setInterval(() => {
      setLockoutState((prev) => {
        if (!prev.locked) return prev;
        const nextSec = Math.max(0, Number(prev.remainingSeconds || 0) - 1);
        if (nextSec <= 0) {
          return { locked: false, remainingSeconds: 0, lockedUntil: null };
        }
        return { ...prev, remainingSeconds: nextSec };
      });
    }, 1000);
    return () => clearInterval(t);
  }, [lockoutState.locked]);

  const captureIntruderSnapshotSilent = async () => {
    let stream = null;
    try {
      if (!navigator?.mediaDevices?.getUserMedia) return null;
      stream = await Promise.race([
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('CAMERA_TIMEOUT')), 2200))
      ]);
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 180));
      const w = video.videoWidth || 640;
      const h = video.videoHeight || 480;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      return dataUrl && dataUrl.length <= 650000 ? dataUrl : null;
    } catch (_) {
      return null;
    } finally {
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    if (lockoutState.locked) return;
    setErr('');

    const [gpsCoords, capturedImageDataUrl] = await Promise.all([
      (async () => {
        try {
          if (navigator.geolocation) {
            return await new Promise((resolve) => {
              navigator.geolocation.getCurrentPosition(
                (pos) => resolve({ gpsLatitude: pos.coords.latitude, gpsLongitude: pos.coords.longitude }),
                () => resolve({ gpsLatitude: null, gpsLongitude: null }),
                { timeout: 1800, enableHighAccuracy: true }
              );
            });
          }
        } catch (_) {}
        return { gpsLatitude: null, gpsLongitude: null };
      })(),
      captureIntruderSnapshotSilent()
    ]);

    try {
      await loginDeveloper({
        email: email.trim(),
        password,
        deviceFingerprint: browserFp,
        deviceLabel: 'Developer Web Console',
        trustFirstDevice: true,
        gpsLatitude: gpsCoords.gpsLatitude,
        gpsLongitude: gpsCoords.gpsLongitude,
        capturedImageDataUrl
      });
      // Also seamlessly initialize the Layer A Central Control Plane session using the same permanent credentials
      try {
        const cdeRes = await apiRequest('/central-control/identity/login', {
          method: 'POST',
          body: {
            email: email.trim(),
            password,
            deviceFingerprint: browserFp,
            deviceLabel: 'Developer Web Console'
          }
        });
        if (cdeRes?.accessToken) {
          sessionStorage.setItem('gbs_cde_access_token', cdeRes.accessToken);
        }
      } catch (_) {
        // Non-blocking: Layer B dev-control session is already active
      }
    } catch (error) {
      if (error.status === 423 || error.code === 'DEVELOPER_LOGIN_LOCKED_30M') {
        setEmail('');
        setPassword('');
        setLockoutState({
          locked: true,
          remainingSeconds: Number(error.details?.remainingSeconds || 1800),
          lockedUntil: error.details?.lockedUntil || null
        });
      }
      setErr(error.message);
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  if (!devSession) {
    return (
      <div
        data-gbs-developer-portal="true"
        data-gbs-no-translate="true"
        translate="no"
        className="min-h-screen grid lg:grid-cols-2"
        style={{ backgroundColor: 'var(--gbs-canvas)', color: 'var(--gbs-text)' }}
      >
        <div className="relative hidden lg:block">
          <img src="/assets/images/login-developer-vault.png" alt="Developer Control Vault" className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#3A040A] via-[#580712]/70 to-transparent flex flex-col justify-between p-10">
            <GbsSystemLogo size={62} showWordmark lightText />
            <div>
              <span className="text-xs font-mono text-[#F3CB6E] uppercase tracking-widest">RESTRICTED PLATFORM COMMAND CENTER</span>
              <h1 className="text-3xl font-extrabold text-white mt-1">GBS UIMDES Developer Vault</h1>
              <p className="text-xs text-[#FCE8B2] mt-1">Sign in directly with your authorized permanent GBS Developer Gmail and password.</p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-center p-6">
          <form onSubmit={handleLogin} className="gbs-panel p-6 max-w-md w-full space-y-4">
            <div className="flex items-center justify-between gap-3 pb-2 border-b" style={{ borderColor: 'var(--gbs-border)' }}>
              <div className="flex items-center gap-3">
                <GbsSystemLogo size={42} />
                <div>
                  <div className="flex items-center gap-1.5 font-extrabold text-sm" style={{ color: isDark ? '#F3CB6E' : '#6B0D18' }}>
                    <Lock className="w-4 h-4" />
                    <span>Developer Control Center</span>
                  </div>
                  <p className="text-[11px] opacity-75">Direct Developer Gmail &amp; Password Sign-In</p>
                </div>
              </div>
              <Link to="/login" className="text-[11px] font-bold inline-flex items-center gap-1 hover:underline" style={{ color: isDark ? '#F3CB6E' : '#6B0D18' }}>
                <ArrowLeft className="w-3.5 h-3.5" /> Main Login
              </Link>
            </div>
            {err && <div className="p-2.5 rounded bg-red-500/15 border border-red-500/40 text-xs text-red-700 dark:text-red-200">{err}</div>}
            {lockoutState.locked ? (
              <div className="p-5 rounded-xl bg-red-950/35 border-2 border-red-500/60 text-center space-y-3" data-testid="dev-lockout-panel">
                <ShieldAlert className="w-9 h-9 text-red-400 mx-auto" />
                <div className="font-black text-sm text-red-300 uppercase tracking-wide">
                  30-Minute Security Lockout Active
                </div>
                <p className="text-xs opacity-90">
                  Unauthorized developer access attempts detected and logged. All sign-in text fields are disabled until the security countdown expires.
                </p>
                <div className="text-3xl font-mono font-black text-amber-300 tracking-widest">
                  {formatLockCountdown(lockoutState.remainingSeconds)}
                </div>
                <div className="text-[11px] opacity-75">
                  Time Remaining Before Re-Entry ({Math.ceil(lockoutState.remainingSeconds / 60)} min)
                </div>
              </div>
            ) : (
              <>
                <div>
                  <label className="gbs-label" htmlFor="dev-email">Developer Gmail</label>
                  <input id="dev-email" name="email" autoComplete="username" required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Enter your permanent developer Gmail" className="gbs-input" />
                </div>
                <div>
                  <label className="gbs-label" htmlFor="dev-pass">Password</label>
                  <div className="relative">
                    <input
                      id="dev-pass"
                      name="password"
                      autoComplete="current-password"
                      required
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your permanent developer password"
                      className="gbs-input pr-10"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide Password' : 'Show Password'}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-2.5 opacity-70 hover:opacity-100"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <button type="submit" className="gbs-btn-primary w-full py-2.5">Sign In to Developer Control Center</button>
              </>
            )}
          </form>
        </div>
      </div>
    );
  }

  const isProd = envInfo?.appEnvironment === 'PRODUCTION';
  const dateDisplay = nowClock.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const timeDisplay = nowClock.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const activeTabMeta = DEV_TABS.find((t) => t.id === activeTab) || DEV_TABS[0];

  const searchNeedle = commandSearch.trim().toLowerCase();
  const quickJumpMatches = searchNeedle
    ? [
        ...DEV_TABS.filter((t) => t.label.toLowerCase().includes(searchNeedle) || t.id.includes(searchNeedle))
          .map((t) => ({ kind: 'Module', label: t.label, onJump: () => { setActiveTab(t.id); setCommandSearch(''); } })),
        ...(consoleData?.tenants || [])
          .filter((tn) => String(tn.name || '').toLowerCase().includes(searchNeedle) || String(tn.tenant_code || '').toLowerCase().includes(searchNeedle))
          .slice(0, 4)
          .map((tn) => ({ kind: 'Tenant', label: `${tn.name} (${tn.tenant_code})`, onJump: () => { setActiveTab('tenants'); setCommandSearch(''); } })),
        ...(backups || [])
          .filter((b) => String(b.backup_type || '').toLowerCase().includes(searchNeedle) || String(b.id || '').toLowerCase().includes(searchNeedle))
          .slice(0, 3)
          .map((b) => ({ kind: 'Backup', label: `${b.backup_type} · ${String(b.id).slice(0, 8)}`, onJump: () => { setActiveTab('backups'); setCommandSearch(''); } }))
      ]
    : [];

  return (
    <div
      data-gbs-developer-portal="true"
      data-gbs-no-translate="true"
      translate="no"
      className="min-h-screen flex flex-col lg:flex-row"
      style={{ backgroundColor: 'var(--gbs-canvas)', color: 'var(--gbs-text)' }}
    >
      {/* Mobile Backdrop */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/70 z-30 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Left Royal Maroon & Burnished Gold Sidebar */}
      <aside
        className={`gbs-sidebar fixed lg:static inset-y-0 left-0 z-40 w-72 flex flex-col transform transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-4 border-b border-[#D49A2A]/35 flex flex-col items-center text-center relative">
          <button onClick={() => setSidebarOpen(false)} className="lg:hidden absolute top-3 right-3 text-[#F6D78B]">
            <X className="w-5 h-5" />
          </button>
          <GbsSystemLogo size={56} />
          <div className="mt-2 font-black text-lg tracking-wider text-white">GBS DEVELOPER</div>
          <div className="text-[10px] font-bold tracking-[0.16em] text-[#F3CB6E] uppercase">
            INTELLIGENCE TALKS TO WISDOM
          </div>
          <span className="mt-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#D49A2A]/25 border border-[#D49A2A]/50 text-[#FCE18D]">
            Landlord Control Authority
          </span>
        </div>

        {/* Orderly 8-Tab Developer Navigation */}
        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {DEV_TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold transition ${
                  active
                    ? 'bg-gradient-to-r from-[#D49A2A] to-[#B57B16] text-[#28050A] shadow-md'
                    : 'text-[#FBEFE0] hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#28050A]' : 'text-[#F3CB6E]'}`} />
                  <span className="truncate">{t.label}</span>
                </span>
                <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#28050A]' : 'text-[#F3CB6E]/60'}`} />
              </button>
            );
          })}
        </nav>

        {/* System Controls: Light Mode / Dark Mode */}
        <div className="px-4 py-3 border-t border-[#D49A2A]/30 space-y-2.5">
          <div className="text-[11px] font-bold uppercase tracking-widest text-[#F3CB6E]">System Controls</div>
          <div className="flex items-center justify-between text-xs text-[#FBEFE0]">
            <span className="inline-flex items-center gap-2"><Sun className="w-4 h-4 text-[#F3CB6E]" /> Light Mode</span>
            <button
              type="button"
              role="switch"
              aria-checked={!isDark}
              onClick={() => setTheme('light')}
              className={`w-10 h-5 rounded-full p-0.5 transition ${!isDark ? 'bg-[#D49A2A]' : 'bg-white/20'}`}
            >
              <span className={`block w-4 h-4 rounded-full bg-white shadow transform transition ${!isDark ? 'translate-x-5' : 'translate-x-0'}`} />
            </button>
          </div>
          <div className="flex items-center justify-between text-xs text-[#FBEFE0]">
            <span className="inline-flex items-center gap-2"><Moon className="w-4 h-4 text-[#F3CB6E]" /> Dark Mode</span>
            <button
              type="button"
              role="switch"
              aria-checked={isDark}
              onClick={() => setTheme('dark')}
              className={`w-10 h-5 rounded-full p-0.5 transition ${isDark ? 'bg-[#D49A2A]' : 'bg-white/20'}`}
            >
              <span className={`block w-4 h-4 rounded-full bg-white shadow transform transition ${isDark ? 'translate-x-5' : 'translate-x-0'}`} />
            </button>
          </div>
        </div>

        {/* Bottom Sign Out -> /login & Powered By */}
        <div className="p-3.5 border-t border-[#D49A2A]/30 text-xs space-y-2.5 bg-black/25">
          <div className="truncate font-semibold text-white">{devSession.developer?.email}</div>
          <button
            onClick={handleDeveloperSignOut}
            className="w-full py-2 px-3 rounded-lg bg-white/10 hover:bg-white/20 border border-[#D49A2A]/45 text-white font-bold inline-flex items-center justify-center gap-2"
          >
            <Power className="w-3.5 h-3.5 text-[#F3CB6E]" />
            <span>Sign Out to Main Login</span>
          </button>
          <div className="flex items-center gap-2 pt-1 text-[10px] text-[#F3CB6E]/90">
            <Globe className="w-4 h-4 shrink-0 text-[#F3CB6E]" />
            <span>Powered by <strong>GBS Company of Management System</strong></span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 gbs-main-canvas">
        {/* REQ-061: Prominent Active Environment & Database Identity Header */}
        <div className={`px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
          isProd ? 'bg-[#6B0D18] border-[#D49A2A]/50 text-white' : 'bg-amber-900 border-amber-500/50 text-amber-50'
        }`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2 py-0.5 rounded font-mono font-extrabold uppercase ${isProd ? 'bg-[#D49A2A] text-[#28050A]' : 'bg-amber-400 text-slate-950'}`}>
              ENV: {envInfo?.appEnvironment || 'LOADING'}
            </span>
            <span className="font-mono gbs-keep-white text-white">
              DB Stamp: <strong>{envInfo?.databaseEnvironment || '—'}</strong> · DB: <strong>{envInfo?.databaseName || '—'}</strong> · Host#: <strong>{envInfo?.hostFingerprint || '—'}</strong> · Matched: <strong>{String(Boolean(envInfo?.matched))}</strong>
            </span>
          </div>
          <span className="font-mono text-[11px] gbs-keep-white text-[#FCE8B2]">
            {envInfo?.serverVersion || 'PostgreSQL'}
          </span>
        </div>

        {/* Modern Top Header Bar */}
        <header
          className="sticky top-0 z-20 backdrop-blur border-b px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3"
          style={{ backgroundColor: 'var(--gbs-surface)', borderColor: 'var(--gbs-border)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 rounded-lg bg-[#6B0D18] text-white">
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black truncate flex items-center gap-2" style={{ color: isDark ? '#FAF4EB' : '#48060E' }}>
                <Shield className="w-5 h-5 text-[#8B1422] dark:text-[#F3CB6E] shrink-0" />
                <span>GBS Developer Control Center — {activeTabMeta.label}</span>
              </h2>
              <p className="text-xs italic truncate" style={{ color: isDark ? '#F3CB6E' : '#8B1422' }}>
                Build • Manage • Innovate — Centralized Landlord Oversight
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <input
                type="search"
                value={commandSearch}
                onChange={(e) => setCommandSearch(e.target.value)}
                placeholder="Command search (modules, tenants, backups)..."
                aria-label="Global Developer Command Search"
                className="gbs-input py-1.5 px-3 text-xs w-56 sm:w-64"
              />
              {quickJumpMatches.length > 0 && (
                <div className="absolute right-0 mt-1 w-72 rounded-xl border shadow-xl z-40 p-2 space-y-1 bg-slate-950 border-slate-700 text-xs">
                  {quickJumpMatches.map((m, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={m.onJump}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-slate-200 flex items-center justify-between gap-2"
                    >
                      <span className="truncate">{m.label}</span>
                      <span className="text-[10px] font-mono text-[#F3CB6E] shrink-0">{m.kind}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="hidden xl:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <Calendar className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span>{dateDisplay}</span>
            </div>
            <div className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-mono font-bold" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <Clock className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span>{timeDisplay}</span>
            </div>
            <button onClick={loadDeveloperData} disabled={loadingData} className="gbs-btn-secondary py-1.5 px-3 text-xs">
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} /> {loadingData ? 'Syncing...' : 'Refresh Live DB'}
            </button>
            <button type="button" onClick={handleLockConsole} className="gbs-btn-secondary py-1.5 px-3 text-xs">
              <Lock className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" /> Lock Console
            </button>
            <button type="button" onClick={toggleFullscreen} className="hidden sm:inline-flex p-2 rounded-xl border" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              {isFullscreen ? <Minimize2 className="w-4 h-4 text-[#6B0D18] dark:text-[#F3CB6E]" /> : <Maximize2 className="w-4 h-4 text-[#6B0D18] dark:text-[#F3CB6E]" />}
            </button>
            <button onClick={handleDeveloperSignOut} className="gbs-btn-primary py-1.5 px-3 text-xs">
              <Power className="w-3.5 h-3.5 text-[#F3CB6E]" /> Sign Out
            </button>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-5">
          {/* Executive Live DB KPI Row */}
          <KpiStatGrid
            items={[
              {
                label: 'Total Organizations',
                value: consoleData?.summary?.total_tenants ?? consoleData?.tenants?.length ?? 0,
                sub: `${consoleData?.summary?.active_tenants ?? 0} Active · ${consoleData?.summary?.unverified_tenants ?? 0} Pending`,
                icon: Building2,
                accent: 'maroon',
                onClick: () => setActiveTab('tenants')
              },
              {
                label: 'System Users',
                value: systemUsers.length,
                sub: 'Verified Across Tenants',
                icon: Users,
                accent: 'gold',
                onClick: () => setActiveTab('users')
              },
              {
                label: 'Encrypted Backups',
                value: backups.length,
                sub: 'PostgreSQL V2 Snapshots',
                icon: HardDrive,
                accent: 'maroon',
                onClick: () => setActiveTab('backups')
              },
              {
                label: '5-Channel Audit Logs',
                value: auditLogs.length,
                sub: `${crashReports.length} Crash Reports Logged`,
                icon: Activity,
                accent: 'gold',
                onClick: () => setActiveTab('audit')
              }
            ]}
          />

          {/* Instant Verified Feedback Banners */}
          {msg && (
            <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{msg}</span>
            </div>
          )}
          {err && (
            <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-800 dark:text-red-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              <span>{err}</span>
            </div>
          )}

          {!consoleData && !loadingData && (
            <EmptyState title="No records available" description="Unable to load live Developer Control Center data." />
          )}

          {activeTab === 'tenants' && (
            <div className="space-y-5">
              <DeveloperSupportPanel
                supportData={supportData}
                incomingCall={incomingSupportCall}
                onClearIncomingCall={() => setIncomingSupportCall(null)}
                onRefresh={loadDeveloperData}
                onFeedback={setMsg}
                onError={setErr}
              />
              <DeveloperTenantsSection
                summary={consoleData?.summary}
                tenants={consoleData?.tenants || []}
                onRefresh={loadDeveloperData}
                onFeedback={setMsg}
                onError={setErr}
              />
            </div>
          )}

          {activeTab === 'onboarding' && (
            <DeveloperOnboardingSection setMsg={setMsg} setErr={setErr} />
          )}

          {activeTab === 'migrations' && (
            <DeveloperMigrationsSection
              tenants={consoleData?.tenants || []}
              onFeedback={setMsg}
              onError={setErr}
            />
          )}

          {activeTab === 'users' && (
            <DeveloperUsersSection
              users={systemUsers}
              onlineUsers={onlineUsers}
              intrusionAttempts={intrusionAttempts}
              onFeedback={setMsg}
              onError={setErr}
            />
          )}

          {activeTab === 'countdowns' && (
            <div>
              <DeveloperCountdownsSection
                countdowns={countdowns}
                analytics={analytics}
                onRefresh={loadDeveloperData}
                onFeedback={setMsg}
                onError={setErr}
              />
              <DeveloperPaymentsConsoleSection onFeedback={setMsg} onError={setErr} />
            </div>
          )}

          {activeTab === 'map' && (
            <DeveloperMapSection
              locationsData={locationsData}
              tenants={consoleData?.tenants || []}
              onRefresh={loadDeveloperData}
              onFeedback={setMsg}
              onError={setErr}
            />
          )}

          {activeTab === 'ops' && (
            <DeveloperSystemOpsSection
              telemetry={telemetry}
              maintenanceMode={maintenanceMode}
              crashReports={crashReports}
              deployments={deployments}
              loginBgHealth={loginBgHealth}
              onRefresh={loadDeveloperData}
              onFeedback={setMsg}
              onError={setErr}
            />
          )}

          {activeTab === 'backups' && (
            <DeveloperBackupsSection
              backups={backups}
              restoreOperations={deployments?.restoreOperations || []}
              onRefresh={loadDeveloperData}
              onFeedback={setMsg}
              onError={setErr}
            />
          )}

          {activeTab === 'audit' && (
            <DeveloperDataAuditSection
              dataAudit={dataAudit}
              auditLogs={auditLogs}
              devices={devices}
              onRefresh={loadDeveloperData}
              onFeedback={setMsg}
              onError={setErr}
            />
          )}
        </main>

        {/* Signature GBS Footer */}
        <footer className="border-t-2 border-[#D49A2A] py-3 px-4 sm:px-6" style={{ backgroundColor: 'var(--gbs-surface)' }}>
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="opacity-85">© 2026 GBS Company of Management System. All Rights Reserved.</span>
            <span className="font-extrabold italic" style={{ color: isDark ? '#F3CB6E' : '#6B0D18' }}>
              “INTELLIGENCE TALKS TO WISDOM”
            </span>
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="inline-flex items-center gap-1 hover:underline"
            >
              <ArrowUp className="w-3.5 h-3.5" /> Back to Top
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
