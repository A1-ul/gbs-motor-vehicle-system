import React, { useEffect } from 'react';
import { Link, useNavigate, useNavigationType } from 'react-router-dom';
import { RefreshCw, LogOut, BookOpen, FlaskConical, ShieldCheck, ArrowUp, ArrowRight, AlertCircle, Loader2, Sun, Moon } from 'lucide-react';
import BackButton from '../components/BackButton';
import EmptyState from '../components/EmptyState';
import OfflineSyncBar from '../components/OfflineSyncBar';
import GbsSystemLogo from '../components/GbsSystemLogo';
import { useAuth, ROLE_ROUTE_MAP } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

/**
 * GBS Universal Dedicated Detail Page Layout (Royal Crimson & Gold Light/Dark UI):
 * Consistent responsive layout with top-left Back button, breadcrumb trail, live DEMO/LIVE banner,
 * Light/Dark toggle, loading/error/empty states, Operating Guide shortcut, and strict Sign Out -> /login.
 */
export default function DetailPageLayout({
  title,
  subtitle = '',
  breadcrumbs = [],
  fallbackTo = null,
  backLabel = 'Back',
  isDeveloper = false,
  loading = false,
  error = '',
  isEmpty = false,
  emptyTitle = 'No records available',
  emptyDescription = 'The requested record could not be found or has no entries yet.',
  onRefresh = null,
  headerActions = null,
  children
}) {
  const { user, demoSandbox, logout, logoutDeveloper } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const navigationType = useNavigationType();

  useEffect(() => {
    if (isDeveloper || navigationType !== 'POP') {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [isDeveloper, navigationType]);

  const computedFallback = fallbackTo
    || (isDeveloper ? '/gbs-dev-portal' : (ROLE_ROUTE_MAP[user?.roleCode] || '/login'));

  // MANDATORY SIGN-OUT RULE: Every sign-out returns strictly to the Main Login Page (/login).
  const handleSignOut = async () => {
    if (isDeveloper) {
      logoutDeveloper();
      navigate('/login', { replace: true });
    } else {
      await logout();
      navigate('/login', { replace: true });
    }
  };

  return (
    <div className="min-h-screen flex flex-col gbs-main-canvas" style={{ backgroundColor: 'var(--gbs-canvas)', color: 'var(--gbs-text)' }}>
      {/* Live vs Demo or Developer Context Banner */}
      {!isDeveloper && (
        demoSandbox ? (
          <div className="bg-emerald-900 border-b border-emerald-500/40 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-white">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-3.5 h-3.5 text-emerald-300" />
              <span className="gbs-keep-white text-white"><strong className="text-emerald-200 uppercase">DEMO LEARNING ENVIRONMENT</strong> — Isolated Demo Database</span>
            </div>
            <span className="font-mono text-[11px] gbs-keep-white text-emerald-200">{user?.roleCode}</span>
          </div>
        ) : (
          <div className="bg-[#580712] border-b border-[#D49A2A]/40 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#FCE8B2]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-[#F3CB6E]" />
              <span><strong className="text-white uppercase">{user?.tenantName || 'LIVE PRODUCTION WORKSPACE'}</strong> — Verified Organization</span>
            </div>
            <span className="font-mono text-[#F3CB6E]">{user?.tenantCode || ''}</span>
          </div>
        )
      )}

      {/* Offline PWA Queue & Cloud Sync Bar */}
      <OfflineSyncBar />

      {/* Sticky Top Header with Top-Left Back Button */}
      <header
        className="sticky top-0 z-20 backdrop-blur border-b px-4 sm:px-6 py-3"
        style={{ backgroundColor: 'var(--gbs-surface)', borderColor: 'var(--gbs-border)' }}
      >
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-1.5 shrink-0">
              <BackButton fallbackTo={computedFallback} label={backLabel} />
              {!isDeveloper && (
                <button
                  type="button"
                  onClick={() => navigate(1)}
                  aria-label="Forward"
                  className="inline-flex items-center justify-center p-2 rounded-lg border border-[#D49A2A]/50 hover:bg-[#D49A2A]/15 transition"
                >
                  <ArrowRight className="w-4 h-4 text-[#8B1422] dark:text-[#F3CB6E]" />
                </button>
              )}
            </div>
            <div className="hidden sm:block shrink-0">
              {!isDeveloper && user?.tenantLogoUrl ? (
                <img
                  src={user.tenantLogoUrl}
                  alt={user.tenantName || 'Organization Logo'}
                  className="w-9 h-9 rounded-xl object-cover border border-[#D49A2A]"
                />
              ) : (
                <GbsSystemLogo size={36} />
              )}
            </div>
            <div className="min-w-0">
              {breadcrumbs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] opacity-75 mb-0.5">
                  {breadcrumbs.map((b, idx) => (
                    <React.Fragment key={`${b.label}-${idx}`}>
                      {idx > 0 && <span>/</span>}
                      {b.to ? (
                        <Link to={b.to} className="hover:underline font-semibold">{b.label}</Link>
                      ) : (
                        <span className="font-bold">{b.label}</span>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              )}
              <h1 className="text-base sm:text-xl font-black truncate" style={{ color: isDark ? '#FAF4EB' : '#48060E' }}>{title}</h1>
              {subtitle && <p className="text-xs italic truncate" style={{ color: isDark ? '#F3CB6E' : '#8B1422' }}>{subtitle}</p>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {headerActions}
            <button
              type="button"
              onClick={toggleTheme}
              className="gbs-btn-secondary py-1.5 px-2.5 text-xs"
              aria-label="Toggle Light or Dark Mode"
            >
              {isDark ? <Sun className="w-3.5 h-3.5 text-[#F3CB6E]" /> : <Moon className="w-3.5 h-3.5 text-[#6B0D18]" />}
              <span>{isDark ? 'Light' : 'Dark'}</span>
            </button>
            {onRefresh && (
              <button type="button" onClick={onRefresh} disabled={loading} className="gbs-btn-secondary py-1.5 px-3 text-xs">
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
            {!isDeveloper && (
              <Link to="/dashboard/guides" className="gbs-btn-secondary py-1.5 px-3 text-xs">
                <BookOpen className="w-3.5 h-3.5 text-[#8B1422] dark:text-[#F3CB6E]" />
                <span>Operating Guide</span>
              </Link>
            )}
            <button type="button" onClick={handleSignOut} className="gbs-btn-primary py-1.5 px-3 text-xs">
              <LogOut className="w-3.5 h-3.5 text-[#F3CB6E]" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {error && (
          <div className="p-3.5 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{error}</span>
            </div>
            {onRefresh && (
              <button type="button" onClick={onRefresh} className="gbs-btn-secondary py-1 px-2.5 text-xs">Retry</button>
            )}
          </div>
        )}

        {loading ? (
          <div className="gbs-panel p-10 flex flex-col items-center justify-center gap-3 text-xs">
            <Loader2 className="w-6 h-6 text-[#8B1422] dark:text-[#F3CB6E] animate-spin" />
            <span>Loading live database records...</span>
          </div>
        ) : isEmpty ? (
          <EmptyState title={emptyTitle} description={emptyDescription} />
        ) : (
          children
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
  );
}
