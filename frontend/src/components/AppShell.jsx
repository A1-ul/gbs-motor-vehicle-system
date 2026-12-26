import React, { useState, useEffect } from 'react';
import {
  Bell,
  LogOut,
  Menu,
  X,
  Mic,
  ShieldAlert,
  Building2,
  FlaskConical,
  ShieldCheck,
  BookOpen,
  ArrowUp,
  ArrowRight,
  Sun,
  Moon,
  Calendar,
  Clock,
  Maximize2,
  Minimize2,
  ChevronRight,
  ChevronDown,
  Globe,
  Users,
  Languages,
  IdCard,
  Image as ImageIcon
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, ROLE_META, ROLE_ROUTE_MAP } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { apiRequest } from '../services/api';
import { connectNamespace } from '../services/socket';
import GbsSystemLogo from './GbsSystemLogo';
import BackButton from './BackButton';
import GuideAndVoiceDrawer from './GuideAndVoiceDrawer';
import OfflineSyncBar from './OfflineSyncBar';
import OnlinePresenceModal from './OnlinePresenceModal';
import TranslatorModal from './TranslatorModal';
import GlobalCallBanner from './GlobalCallBanner';
import { MyStaffIdModal } from './StaffIdAndBrandingPanel';
import PersonalLoginBackgroundModal from './PersonalLoginBackgroundModal';

export default function AppShell({
  title,
  subtitle,
  heroImage,
  navItems = [],
  activeTab,
  onTabChange,
  homeTabId = null,
  homePath = null,
  machines = [],
  children
}) {
  const { user, demoSandbox, switchDemoRole, refreshProfile, logout } = useAuth();
  const { isDark, setTheme } = useTheme();
  const { language, languages, setLanguage, t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [presenceOpen, setPresenceOpen] = useState(false);
  const [translatorOpen, setTranslatorOpen] = useState(false);
  const [staffIdOpen, setStaffIdOpen] = useState(false);
  const [loginBgOpen, setLoginBgOpen] = useState(false);
  const [telemetrySock, setTelemetrySock] = useState(null);
  const [demoQuota, setDemoQuota] = useState({ used: 0, limit: 10, remaining: 10, limitReached: false });
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [socketConnected, setSocketConnected] = useState(false);
  const [nowClock, setNowClock] = useState(() => new Date());
  const [isFullscreen, setIsFullscreen] = useState(false);

  const loadNotifications = async () => {
    try {
      const res = await apiRequest('/notifications');
      setNotifications(res.notifications || []);
      setUnreadCount(res.unreadCount || 0);
    } catch {
      // ignore on expired token
    }
  };

  useEffect(() => {
    const t = setInterval(() => setNowClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    loadNotifications();
    const sock = connectNamespace('/telemetry', false);
    setTelemetrySock(sock);
    sock.on('connect', () => setSocketConnected(true));
    sock.on('disconnect', () => setSocketConnected(false));
    sock.on('telemetry:repair-verified', () => loadNotifications());
    sock.on('consultation:requested', () => loadNotifications());
    sock.on('tenant:branding-updated', () => {
      refreshProfile?.().catch(() => {});
    });
    return () => {
      setTelemetrySock(null);
      sock.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    const sendHeartbeat = () => {
      apiRequest('/users/presence/heartbeat', { method: 'POST', body: { status: 'ONLINE' } }).catch(() => {});
    };
    sendHeartbeat();
    const hb = setInterval(sendHeartbeat, 45000);
    return () => clearInterval(hb);
  }, [user]);

  useEffect(() => {
    if (!demoSandbox) return undefined;
    const refreshQuota = () => {
      apiRequest('/demo/trial-quota')
        .then((res) => {
          if (res?.demoTrialQuota) setDemoQuota(res.demoTrialQuota);
        })
        .catch(() => {});
    };
    refreshQuota();
    window.addEventListener('gbs:demo-quota-refresh', refreshQuota);
    return () => window.removeEventListener('gbs:demo-quota-refresh', refreshQuota);
  }, [demoSandbox]);

  const handleMarkAllRead = async () => {
    await apiRequest('/notifications/read-all', { method: 'POST', body: {} }).catch(() => {});
    loadNotifications();
  };

  const handleDemoRoleSwitch = async (e) => {
    const nextRole = e.target.value;
    const updatedUser = await switchDemoRole(nextRole);
    if (updatedUser && ROLE_ROUTE_MAP[updatedUser.roleCode]) {
      navigate(ROLE_ROUTE_MAP[updatedUser.roleCode]);
    }
  };

  // MANDATORY SIGN-OUT RULE: Always return strictly to the Main Login Page (/login) and nowhere else.
  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const roleInfo = ROLE_META[user?.roleCode] || { label: user?.roleCode || 'User', image: '/assets/images/login-engineer.png' };
  const dateDisplay = nowClock.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const timeDisplay = nowClock.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const resolvedHomeTab = homeTabId || navItems[0]?.id || null;
  const resolvedHomePath = homePath || ROLE_ROUTE_MAP[user?.roleCode] || '/login';
  const isDedicatedModulePage = Boolean(resolvedHomeTab && activeTab && activeTab !== resolvedHomeTab);
  const activeNavMeta = navItems.find((item) => item.id === activeTab) || null;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row" style={{ backgroundColor: 'var(--gbs-canvas)', color: 'var(--gbs-text)' }}>
      {/* Mobile Drawer Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/70 z-30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Royal Maroon & Burnished Gold Sidebar (Sticky Desktop Rail + Mobile Drawer) */}
      <aside
        className={`gbs-sidebar fixed lg:sticky lg:top-0 lg:h-screen inset-y-0 left-0 z-40 w-72 flex flex-col transform transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-4 border-b border-[#D49A2A]/35 flex flex-col items-center text-center relative">
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden absolute top-3 right-3 text-[#F6D78B] hover:text-white"
            aria-label="Close Menu"
          >
            <X className="w-5 h-5" />
          </button>
          {user?.tenantLogoUrl ? (
            <img
              src={user.tenantLogoUrl}
              alt={user.tenantName || 'Organization Logo'}
              className="w-14 h-14 rounded-2xl object-cover border-2 border-[#D49A2A] shadow-lg bg-white/10"
            />
          ) : (
            <GbsSystemLogo size={58} />
          )}
          <div className="mt-2 font-black text-base tracking-wide text-white truncate max-w-full px-2">
            {user?.tenantName || 'GBS'}
          </div>
          <div className="text-[10px] font-bold tracking-[0.18em] text-[#F3CB6E] uppercase">
            INTELLIGENCE TALKS TO WISDOM
          </div>
          <span className="mt-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#D49A2A]/20 border border-[#D49A2A]/45 text-[#FCE18D]">
            {roleInfo.label}
          </span>
        </div>

        {/* Unrestricted Repair Advisory */}
        <div className="mx-3 mt-3 p-2.5 rounded-lg bg-[#D49A2A]/15 border border-[#D49A2A]/40 text-[11px] text-[#FCE8B2] flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-[#F3CB6E] shrink-0 mt-0.5" />
          <span>All diagnostic &amp; repair methods active with live safety guidance.</span>
        </div>

        {/* Orderly Tab Navigation (Each item opens its own dedicated page route) */}
        <nav data-scroll-container="gbs-sidebar-nav" className="flex-1 overflow-y-auto p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  onTabChange(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition ${
                  active
                    ? 'bg-gradient-to-r from-[#D49A2A] to-[#B57B16] text-[#28050A] shadow-md'
                    : 'text-[#FBEFE0] hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  {Icon && <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#28050A]' : 'text-[#F3CB6E]'}`} />}
                  <span className="truncate">{item.label}</span>
                </span>
                <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#28050A]' : 'text-[#F3CB6E]/60'}`} />
              </button>
            );
          })}
        </nav>

        {/* System Controls: Light Mode & Dark Mode Switches */}
        <div className="px-4 py-3 border-t border-[#D49A2A]/30 space-y-2.5">
          <div className="text-[11px] font-bold uppercase tracking-widest text-[#F3CB6E]">System Controls</div>
          <div className="flex items-center justify-between text-xs text-[#FBEFE0]">
            <span className="inline-flex items-center gap-2"><Sun className="w-4 h-4 text-[#F3CB6E]" /> Light Mode</span>
            <button
              type="button"
              role="switch"
              aria-checked={!isDark}
              aria-label="Enable Light Mode"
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
              aria-label="Enable Dark Mode"
              onClick={() => setTheme('dark')}
              className={`w-10 h-5 rounded-full p-0.5 transition ${isDark ? 'bg-[#D49A2A]' : 'bg-white/20'}`}
            >
              <span className={`block w-4 h-4 rounded-full bg-white shadow transform transition ${isDark ? 'translate-x-5' : 'translate-x-0'}`} />
            </button>
          </div>
        </div>

        {/* Bottom Identity, Powered-By & Sign Out -> /login */}
        <div className="p-3.5 border-t border-[#D49A2A]/30 text-xs space-y-2.5 bg-black/25">
          <div className="flex items-center justify-between text-[#EAD7C0]">
            <span>Live Telemetry</span>
            <span className={`inline-flex items-center gap-1 font-bold ${socketConnected ? 'text-emerald-300' : 'text-[#F3CB6E]'}`}>
              <span className={`w-2 h-2 rounded-full ${socketConnected ? 'bg-emerald-400' : 'bg-[#F3CB6E]'}`} />
              {socketConnected ? 'ONLINE' : 'SYNCING'}
            </span>
          </div>
          <button
            onClick={handleLogout}
            className="w-full py-2 px-3 rounded-lg bg-white/10 hover:bg-white/20 border border-[#D49A2A]/45 text-white font-bold inline-flex items-center justify-center gap-2 transition"
          >
            <LogOut className="w-3.5 h-3.5 text-[#F3CB6E]" />
            <span>{demoSandbox ? 'Exit Demo & Sign Out' : 'Sign Out'}</span>
          </button>
          <div className="flex items-center gap-2 pt-1 text-[10px] text-[#F3CB6E]/90">
            <Globe className="w-4 h-4 shrink-0 text-[#F3CB6E]" />
            <span>Powered by <strong>GBS Company of Management System</strong></span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 gbs-main-canvas">
        {/* Prominent DEMO vs LIVE Environment Separation Banner */}
        {demoSandbox ? (
          <div className="bg-emerald-900 border-b border-emerald-500/50 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-white">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-emerald-300 shrink-0" />
              <span className="gbs-keep-white text-white">
                <strong className="text-emerald-200 uppercase tracking-wide">DEMO LEARNING ENVIRONMENT</strong>
                {' — '}Identical to Live Production · Isolated Demo Database · Auto-expires cleanly.
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`px-2.5 py-1 rounded font-mono text-[11px] font-bold border ${
                  demoQuota.limitReached
                    ? 'bg-red-600/90 border-red-300 text-white'
                    : 'bg-black/25 border-emerald-300/40 text-emerald-100'
                }`}
              >
                Demo Trial: {demoQuota.used} / {demoQuota.limit} Entries
              </span>
              <Link
                to="/onboarding"
                onClick={async () => { await logout(); }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#D49A2A] text-[#28050A] hover:brightness-105 font-bold"
              >
                <Building2 className="w-3.5 h-3.5" /> Register Live Institution
              </Link>
              <button
                onClick={handleLogout}
                className="px-2.5 py-1 rounded bg-white/15 border border-white/30 text-white hover:bg-white/25 font-semibold"
              >
                Exit Demo
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-[#580712] border-b border-[#D49A2A]/40 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#FCE8B2]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-[#F3CB6E] shrink-0" />
              <span>
                <strong className="text-white uppercase tracking-wide">{user?.tenantName || 'LIVE PRODUCTION WORKSPACE'}</strong>
                {' — '}Verified Live Production Organization · Real PostgreSQL Production Database
              </span>
            </div>
            <span className="font-mono text-[#F3CB6E]">{user?.tenantCode || 'VERIFIED_TENANT'}</span>
          </div>
        )}

        {/* Offline PWA Queue & Cloud Sync Bar */}
        <OfflineSyncBar />

        {/* Real-Time Spoken Incoming Call Announcements & Outgoing Phone Ring Bar */}
        <GlobalCallBanner socket={telemetrySock} />

        {/* Modern Top Header Bar Matching GBS System Design Template */}
        <header
          className="sticky top-0 z-20 backdrop-blur border-b px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3"
          style={{ backgroundColor: 'var(--gbs-surface)', borderColor: 'var(--gbs-border)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg bg-[#6B0D18] text-white"
              aria-label="Open Navigation Menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black tracking-tight truncate" style={{ color: isDark ? '#FAF4EB' : '#48060E' }}>
                {title}
              </h2>
              <p className="text-xs italic truncate" style={{ color: isDark ? '#F3CB6E' : '#8B1422' }}>
                {subtitle || 'Build • Manage • Innovate'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
            {/* Live Date & Clock Pills */}
            <div className="hidden xl:flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <Calendar className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span>{dateDisplay}</span>
            </div>
            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-mono font-bold" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <Clock className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span>{timeDisplay}</span>
            </div>

            {/* Isolated Demo Sandbox Role Switcher */}
            {demoSandbox && (
              <div className="flex items-center gap-2 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-500/40 rounded-lg px-2.5 py-1">
                <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 uppercase">Demo</span>
                <select
                  aria-label="Switch Demo Role"
                  value={user?.roleCode || ''}
                  onChange={handleDemoRoleSwitch}
                  className="bg-transparent text-xs font-bold focus:outline-none"
                >
                  {Object.entries(ROLE_META).map(([code, meta]) => (
                    <option key={code} value={code} className="text-slate-900">
                      Switch: {meta.shortLabel}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-1.5 rounded-xl border px-2 py-1 text-xs" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
              <Globe className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
              <select
                aria-label="Select System Language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="bg-transparent text-xs font-bold focus:outline-none"
              >
                {languages.map((lang) => (
                  <option key={lang.code} value={lang.code} className="text-slate-900">
                    {lang.nativeName}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setTranslatorOpen(true)}
              className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
            >
              <Languages className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span className="hidden sm:inline">{t('translator', 'Translator')}</span>
            </button>

            <Link
              to="/dashboard/guides"
              state={{ from: currentUrl }}
              className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span className="hidden sm:inline">{t('guide', 'Guide')}</span>
            </Link>

            <button
              type="button"
              onClick={() => setPresenceOpen(true)}
              className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
            >
              <Users className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span className="hidden sm:inline">{t('onlineUsers', 'Online Users')}</span>
            </button>

            <button
              onClick={() => setGuideOpen(true)}
              className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
            >
              <Mic className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
              <span className="hidden sm:inline">{t('aiVoice', 'AI Voice')}</span>
            </button>

            {/* Notifications Bell */}
            <div className="relative">
              <button
                onClick={() => { setNotifOpen((v) => !v); setProfileOpen(false); }}
                className="relative p-2 rounded-xl border transition hover:border-[#D49A2A]"
                style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4 text-[#6B0D18] dark:text-[#F3CB6E]" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1.5 min-w-[18px] h-[18px] rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 gbs-panel p-3 z-50 max-h-96 overflow-y-auto">
                  <div className="flex items-center justify-between pb-2 border-b mb-2" style={{ borderColor: 'var(--gbs-border)' }}>
                    <span className="text-xs font-bold uppercase tracking-wider">
                      Live Notifications ({unreadCount} unread)
                    </span>
                    <div className="flex items-center gap-3">
                      <button onClick={handleMarkAllRead} className="text-xs text-[#8B1422] dark:text-[#F3CB6E] hover:underline font-semibold">
                        Mark all read
                      </button>
                      <Link
                        to="/dashboard/notifications"
                        state={{ from: currentUrl }}
                        onClick={() => setNotifOpen(false)}
                        className="text-xs text-emerald-700 dark:text-emerald-300 hover:underline font-semibold"
                      >
                        View All
                      </Link>
                    </div>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">No notifications recorded.</p>
                  ) : (
                    <div className="space-y-2">
                      {notifications.slice(0, 10).map((n) => (
                        <div key={n.id} className="p-2.5 rounded-lg border text-xs" style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}>
                          <div className="font-bold flex items-center justify-between">
                            <span>{n.title}</span>
                            <span className="text-[10px] uppercase text-[#B57B16]">{n.severity}</span>
                          </div>
                          <p className="mt-1 opacity-85">{n.message}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Fullscreen Toggle */}
            <button
              type="button"
              onClick={toggleFullscreen}
              className="hidden sm:inline-flex p-2 rounded-xl border transition hover:border-[#D49A2A]"
              style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}
              aria-label="Toggle Fullscreen"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4 text-[#6B0D18] dark:text-[#F3CB6E]" /> : <Maximize2 className="w-4 h-4 text-[#6B0D18] dark:text-[#F3CB6E]" />}
            </button>

            {/* User Profile Avatar & Sign-Out Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => { setProfileOpen((v) => !v); setNotifOpen(false); }}
                className="flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-full border hover:border-[#D49A2A] transition"
                style={{ backgroundColor: 'var(--gbs-surface-soft)', borderColor: 'var(--gbs-border)' }}
              >
                <img
                  src={roleInfo.image}
                  alt={user?.fullName || 'User'}
                  className="w-8 h-8 rounded-full object-cover border-2 border-[#D49A2A]"
                />
                <ChevronDown className="w-3.5 h-3.5 opacity-70" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-60 gbs-panel p-3 z-50 text-xs space-y-2.5">
                  <div className="pb-2 border-b" style={{ borderColor: 'var(--gbs-border)' }}>
                    <div className="font-bold truncate">{user?.fullName}</div>
                    <div className="opacity-75 truncate">{user?.email}</div>
                    <div className="text-[10px] font-bold uppercase text-[#8B1422] dark:text-[#F3CB6E] mt-0.5">{roleInfo.label}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setProfileOpen(false); setStaffIdOpen(true); }}
                    className="w-full text-left py-1.5 px-2 rounded hover:bg-[#D49A2A]/15 font-semibold inline-flex items-center gap-2"
                  >
                    <IdCard className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
                    <span>My Official Staff ID Card</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setProfileOpen(false); setLoginBgOpen(true); }}
                    className="w-full text-left py-1.5 px-2 rounded hover:bg-[#D49A2A]/15 font-semibold inline-flex items-center gap-2"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
                    <span>My Profile Photo &amp; Login Background</span>
                  </button>
                  <Link
                    to="/dashboard/guides"
                    state={{ from: currentUrl }}
                    onClick={() => setProfileOpen(false)}
                    className="block py-1.5 px-2 rounded hover:bg-[#D49A2A]/15 font-semibold"
                  >
                    Help &amp; Operating Guide
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full py-2 px-3 rounded-lg bg-[#6B0D18] hover:bg-[#8B1422] text-white font-bold inline-flex items-center justify-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5 text-[#F3CB6E]" />
                    <span>Sign Out to Main Login</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Compact Real-Life Role Hero Banner */}
        <div className="relative h-28 sm:h-32 overflow-hidden border-b border-[#D49A2A]/40">
          <img
            src={heroImage || roleInfo.image}
            alt={title}
            className="w-full h-full object-cover object-center"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#48060E]/92 via-[#6B0D18]/78 to-[#48060E]/35 flex items-end p-4 sm:px-6">
            <div>
              <span className="gbs-keep-white inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#D49A2A] text-[#28050A] uppercase tracking-wide mb-1">
                {user?.tenantName || user?.organizationName || (demoSandbox ? 'Isolated Demo Sandbox' : 'Verified Organization')}
              </span>
              <h3 className="gbs-keep-white text-lg sm:text-xl font-extrabold text-white leading-tight">{title}</h3>
              <p className="gbs-keep-white text-xs text-[#FCE8B2] max-w-2xl truncate">{subtitle}</p>
            </div>
          </div>
        </div>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-6">
          {isDedicatedModulePage && activeNavMeta && (
            <div
              className="gbs-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-l-4 border-l-[#D49A2A]"
              aria-label="Dedicated Module Page Navigation Bar"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <BackButton fallbackTo={resolvedHomePath} label="Back" />
                <button
                  type="button"
                  onClick={() => navigate(1)}
                  aria-label="Forward"
                  className="inline-flex items-center justify-center p-2 rounded-lg border border-[#D49A2A]/50 hover:bg-[#D49A2A]/15 transition shrink-0"
                >
                  <ArrowRight className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] opacity-80">
                    <Link to={resolvedHomePath} className="hover:underline font-semibold">
                      {navItems[0]?.label || 'Dashboard Home'}
                    </Link>
                    <span>/</span>
                    <span className="font-bold text-[#8B1422] dark:text-[#F3CB6E] truncate">{activeNavMeta.label}</span>
                  </div>
                  <h2 className="text-base sm:text-lg font-black truncate" style={{ color: isDark ? '#FAF4EB' : '#48060E' }}>
                    {activeNavMeta.label}
                  </h2>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Link to={resolvedHomePath} className="gbs-btn-secondary py-1.5 px-3 text-xs">
                  Dashboard Home
                </Link>
                <button
                  type="button"
                  onClick={() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' })}
                  className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
                >
                  Scroll Down
                </button>
              </div>
            </div>
          )}
          {children}
        </main>

        {/* Signature GBS Footer Bar Matching Template */}
        <footer
          className="border-t-2 border-[#D49A2A] py-3 px-4 sm:px-6"
          style={{ backgroundColor: 'var(--gbs-surface)' }}
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium opacity-85">© 2026 GBS Company of Management System. All Rights Reserved.</span>
            <span className="font-extrabold italic tracking-wide" style={{ color: isDark ? '#F3CB6E' : '#6B0D18' }}>
              “INTELLIGENCE TALKS TO WISDOM”
            </span>
            <div className="flex items-center gap-3">
              <Link to="/dashboard/notifications" state={{ from: currentUrl }} className="hover:underline">Notifications</Link>
              <Link to="/dashboard/guides" state={{ from: currentUrl }} className="hover:underline">Support &amp; Guide</Link>
              <button
                type="button"
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                className="inline-flex items-center gap-1 hover:underline"
              >
                <ArrowUp className="w-3.5 h-3.5" /> Top
              </button>
              <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300">
                <span className={`w-2 h-2 rounded-full ${socketConnected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                {socketConnected ? 'Online' : 'Syncing'}
              </span>
            </div>
          </div>
        </footer>
      </div>

      {/* Role Operating Guides & AI Voice Drawer */}
      <GuideAndVoiceDrawer
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        roleCode={user?.roleCode}
        machines={machines}
      />

      {/* Live Online Organization & Developer Support Directory */}
      <OnlinePresenceModal
        open={presenceOpen}
        onClose={() => setPresenceOpen(false)}
      />

      {/* Multi-Language Word, Sentence & Camera Visual Translator */}
      <TranslatorModal
        open={translatorOpen}
        onClose={() => setTranslatorOpen(false)}
      />

      {/* User's Printable Official Digital Staff ID Card */}
      <MyStaffIdModal
        open={staffIdOpen}
        onClose={() => setStaffIdOpen(false)}
      />

      {/* User's Personalised Login Background & Official Profile Photograph Manager (Command 11) */}
      <PersonalLoginBackgroundModal
        open={loginBgOpen}
        onClose={() => setLoginBgOpen(false)}
      />
    </div>
  );
}
