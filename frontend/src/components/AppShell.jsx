import React, { useState, useEffect } from 'react';
import { Bell, LogOut, Menu, X, Mic, ShieldAlert, Cpu, Building2, FlaskConical, ShieldCheck, BookOpen, ArrowUp } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, ROLE_META, ROLE_ROUTE_MAP } from '../context/AuthContext';
import { apiRequest } from '../services/api';
import { connectNamespace } from '../services/socket';
import GuideAndVoiceDrawer from './GuideAndVoiceDrawer';
import OfflineSyncBar from './OfflineSyncBar';

export default function AppShell({
  title,
  subtitle,
  heroImage,
  navItems = [],
  activeTab,
  onTabChange,
  machines = [],
  children
}) {
  const { user, demoSandbox, switchDemoRole, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [socketConnected, setSocketConnected] = useState(false);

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
    loadNotifications();
    const sock = connectNamespace('/telemetry', false);
    sock.on('connect', () => setSocketConnected(true));
    sock.on('disconnect', () => setSocketConnected(false));
    sock.on('telemetry:repair-verified', () => loadNotifications());
    sock.on('consultation:requested', () => loadNotifications());
    return () => {
      sock.disconnect();
    };
  }, []);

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

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  const roleInfo = ROLE_META[user?.roleCode] || { label: user?.roleCode || 'User', image: '/assets/images/login-engineer.png' };

  return (
    <div className="min-h-screen bg-gbs-950 text-slate-100 flex flex-col lg:flex-row">
      {/* Mobile Drawer Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/70 z-30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-72 bg-gbs-900 border-r border-slate-800/90 flex flex-col transform transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 text-sky-400 font-bold tracking-wider text-xs uppercase">
              <Cpu className="w-4 h-4" />
              <span>GBS COMPANY OF MANAGEMENT</span>
            </div>
            <h1 className="text-lg font-extrabold text-white tracking-tight mt-0.5">GBS UIMDES</h1>
            <p className="text-[11px] text-slate-400">{roleInfo.label}</p>
          </div>
          <button onClick={() => setSidebarOpen(false)} className="lg:hidden text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Unrestricted Repair Notice */}
        <div className="mx-3 mt-3 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>All repair &amp; troubleshooting methods active with live safety &amp; isolation advisories.</span>
        </div>

        {/* Tab Navigation */}
        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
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
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                  active
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40 shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                {Icon && <Icon className="w-4 h-4 shrink-0" />}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Identity & Telemetry */}
        <div className="p-3 border-t border-slate-800 text-xs space-y-2 bg-slate-950/60">
          <div className="flex items-center justify-between text-slate-400">
            <span>Realtime Telemetry</span>
            <span className={`inline-flex items-center gap-1 font-semibold ${socketConnected ? 'text-emerald-400' : 'text-amber-400'}`}>
              <span className={`w-2 h-2 rounded-full ${socketConnected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              {socketConnected ? 'LIVE' : 'CONNECTING'}
            </span>
          </div>
          <div className="truncate font-semibold text-white">{user?.fullName}</div>
          <div className="truncate text-slate-400">{user?.email}</div>
          <button onClick={handleLogout} className="w-full gbs-btn-secondary py-1.5 text-xs">
            <LogOut className="w-3.5 h-3.5" />
            <span>{demoSandbox ? 'Exit & Clean Demo Sandbox' : 'Sign Out'}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Prominent DEMO vs LIVE Environment Separation Banner (REQ-072) */}
        {demoSandbox ? (
          <div className="bg-emerald-950/90 border-b border-emerald-500/40 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-emerald-200">
              <FlaskConical className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                <strong className="text-emerald-300 uppercase tracking-wide">DEMO LEARNING ENVIRONMENT</strong>
                {' — '}Identical to Live Production · Isolated Demo Database · Auto-expires &amp; never affects Live Production data.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/register-institution"
                onClick={async () => { await logout(); }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-500/20 border border-sky-400/40 text-sky-200 hover:bg-sky-500/30 font-semibold"
              >
                <Building2 className="w-3.5 h-3.5" /> Register Live Company
              </Link>
              <button
                onClick={handleLogout}
                className="px-2.5 py-1 rounded bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 font-semibold"
              >
                Exit Demo
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-sky-950/70 border-b border-sky-500/25 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-sky-200">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>
                <strong className="text-sky-300 uppercase tracking-wide">LIVE PRODUCTION WORKSPACE</strong>
                {' — '}Developer-Approved Organization · Real PostgreSQL Production Database
              </span>
            </div>
            <span className="text-slate-400 font-mono">{user?.tenantCode || 'VERIFIED_TENANT'}</span>
          </div>
        )}

        {/* Offline PWA Queue & Multi-Device Install Bar (REQ-091, REQ-092) */}
        <OfflineSyncBar />

        {/* Top Bar */}
        <header className="sticky top-0 z-20 bg-gbs-950/90 backdrop-blur border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 rounded-lg bg-slate-800 text-slate-200">
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-white truncate">{title}</h2>
              {subtitle && <p className="text-xs text-slate-400 truncate">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            {/* Isolated Demo Sandbox Role Switcher */}
            {demoSandbox && (
              <div className="flex items-center gap-2 bg-emerald-500/15 border border-emerald-500/40 rounded-lg px-2.5 py-1">
                <span className="text-[11px] font-bold text-emerald-300 uppercase">Demo Sandbox</span>
                <select
                  aria-label="Switch Demo Role"
                  value={user?.roleCode || ''}
                  onChange={handleDemoRoleSwitch}
                  className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none"
                >
                  {Object.entries(ROLE_META).map(([code, meta]) => (
                    <option key={code} value={code}>
                      Switch: {meta.shortLabel}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <Link
              to="/dashboard/guides"
              state={{ from: currentUrl }}
              className="gbs-btn-secondary py-1.5 px-3 text-xs border-slate-700 text-slate-200 hover:text-sky-300"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Operating Guide</span>
            </Link>

            <button
              onClick={() => setGuideOpen(true)}
              className="gbs-btn-secondary py-1.5 px-3 text-xs border-sky-500/40 text-sky-300 hover:bg-sky-500/10"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>AI Voice &amp; Guide</span>
            </button>

            {/* Notifications Popover */}
            <div className="relative">
              <button
                onClick={() => setNotifOpen((v) => !v)}
                className="relative p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1.5 min-w-[18px] h-[18px] rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 gbs-panel p-3 z-50 max-h-96 overflow-y-auto">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-800 mb-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      Live Notifications ({unreadCount} unread)
                    </span>
                    <div className="flex items-center gap-3">
                      <button onClick={handleMarkAllRead} className="text-xs text-sky-400 hover:underline">
                        Mark all read
                      </button>
                      <Link
                        to="/dashboard/notifications"
                        state={{ from: currentUrl }}
                        onClick={() => setNotifOpen(false)}
                        className="text-xs text-emerald-300 hover:underline font-semibold"
                      >
                        Full Page
                      </Link>
                    </div>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">No notifications recorded.</p>
                  ) : (
                    <div className="space-y-2">
                      {notifications.slice(0, 10).map((n) => (
                        <div
                          key={n.id}
                          className={`p-2 rounded-lg border text-xs ${
                            n.is_read ? 'bg-slate-950/50 border-slate-800 text-slate-400' : 'bg-sky-500/10 border-sky-500/30 text-slate-100'
                          }`}
                        >
                          <div className="font-semibold flex items-center justify-between">
                            <span>{n.title}</span>
                            <span className="text-[10px] uppercase text-amber-400">{n.severity}</span>
                          </div>
                          <p className="mt-1 text-slate-300">{n.message}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Real-Life Photographic Banner Header */}
        <div className="relative h-36 sm:h-44 overflow-hidden border-b border-slate-800">
          <img
            src={heroImage || roleInfo.image}
            alt={title}
            className="w-full h-full object-cover object-center opacity-45"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-gbs-950 via-gbs-950/80 to-transparent flex items-end p-4 sm:p-6">
            <div>
              <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30 mb-1.5">
                {user?.organizationName || (demoSandbox ? 'Isolated Demo Sandbox' : 'Verified Tenant Session')}
              </span>
              <h3 className="text-xl sm:text-2xl font-extrabold text-white">{title}</h3>
              <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">{subtitle}</p>
            </div>
          </div>
        </div>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-6">
          {children}
        </main>

        <footer className="border-t border-slate-800/80 py-3 px-4 sm:px-6">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>GBS COMPANY OF MANAGEMENT SYSTEMS • GBS UIMDES</span>
            <div className="flex items-center gap-4">
              <Link to="/dashboard/notifications" state={{ from: currentUrl }} className="hover:text-sky-300">Notifications</Link>
              <Link to="/dashboard/guides" state={{ from: currentUrl }} className="hover:text-sky-300">Operating Guide</Link>
              <button
                type="button"
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-sky-300"
              >
                <ArrowUp className="w-3.5 h-3.5" /> Top
              </button>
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
    </div>
  );
}
