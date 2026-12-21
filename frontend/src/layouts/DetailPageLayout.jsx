import React, { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RefreshCw, LogOut, BookOpen, FlaskConical, ShieldCheck, ArrowUp, AlertCircle, Loader2 } from 'lucide-react';
import BackButton from '../components/BackButton';
import EmptyState from '../components/EmptyState';
import OfflineSyncBar from '../components/OfflineSyncBar';
import { useAuth, ROLE_ROUTE_MAP } from '../context/AuthContext';

/**
 * GBS Universal Dedicated Detail Page Layout (REQ-065, REQ-066, REQ-067, REQ-068, REQ-078):
 * Consistent responsive layout with top-left Back button, breadcrumb trail, live DEMO/LIVE banner,
 * loading/error/empty states, Operating Guide shortcut, scroll-to-top, and Sign Out.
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
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const computedFallback = fallbackTo
    || (isDeveloper ? '/gbs-dev-portal' : (ROLE_ROUTE_MAP[user?.roleCode] || '/'));

  const handleSignOut = async () => {
    if (isDeveloper) {
      logoutDeveloper();
      navigate('/gbs-dev-portal');
    } else {
      await logout();
      navigate('/');
    }
  };

  return (
    <div className="min-h-screen bg-gbs-950 text-slate-100 flex flex-col">
      {/* Live vs Demo or Developer Context Banner */}
      {!isDeveloper && (
        demoSandbox ? (
          <div className="bg-emerald-950/90 border-b border-emerald-500/40 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-200">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-3.5 h-3.5 text-emerald-400" />
              <span><strong className="text-emerald-300 uppercase">DEMO LEARNING ENVIRONMENT</strong> — Isolated Demo Database</span>
            </div>
            <span className="font-mono text-[11px]">{user?.roleCode}</span>
          </div>
        ) : (
          <div className="bg-sky-950/70 border-b border-sky-500/25 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-sky-200">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
              <span><strong className="text-sky-300 uppercase">LIVE PRODUCTION WORKSPACE</strong> — Verified Organization</span>
            </div>
            <span className="font-mono text-slate-400">{user?.tenantCode || ''}</span>
          </div>
        )
      )}

      {/* Offline PWA Queue & Cloud Sync Bar */}
      <OfflineSyncBar />

      {/* Sticky Top Header with Top-Left Back Button */}
      <header className="sticky top-0 z-20 bg-gbs-950/95 backdrop-blur border-b border-slate-800 px-4 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BackButton fallbackTo={computedFallback} label={backLabel} />
            <div className="min-w-0">
              {breadcrumbs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 mb-0.5">
                  {breadcrumbs.map((b, idx) => (
                    <React.Fragment key={`${b.label}-${idx}`}>
                      {idx > 0 && <span>/</span>}
                      {b.to ? (
                        <Link to={b.to} className="hover:text-sky-300 transition">{b.label}</Link>
                      ) : (
                        <span className="text-slate-300 font-semibold">{b.label}</span>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              )}
              <h1 className="text-base sm:text-xl font-extrabold text-white truncate">{title}</h1>
              {subtitle && <p className="text-xs text-slate-400 truncate">{subtitle}</p>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {headerActions}
            {onRefresh && (
              <button type="button" onClick={onRefresh} disabled={loading} className="gbs-btn-secondary py-1.5 px-3 text-xs">
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
            {!isDeveloper && (
              <Link to="/dashboard/guides" className="gbs-btn-secondary py-1.5 px-3 text-xs border-sky-500/30 text-sky-300">
                <BookOpen className="w-3.5 h-3.5" />
                <span>Operating Guide</span>
              </Link>
            )}
            <button type="button" onClick={handleSignOut} className="gbs-btn-secondary py-1.5 px-3 text-xs">
              <LogOut className="w-3.5 h-3.5" />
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
          <div className="gbs-panel p-10 flex flex-col items-center justify-center gap-3 text-slate-300 text-xs">
            <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
            <span>Loading live database records...</span>
          </div>
        ) : isEmpty ? (
          <EmptyState title={emptyTitle} description={emptyDescription} />
        ) : (
          children
        )}
      </main>

      {/* Subtle Scroll-to-Top Helper */}
      <footer className="border-t border-slate-800/80 py-3 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex items-center justify-between text-[11px] text-slate-500">
          <span>GBS COMPANY OF MANAGEMENT SYSTEMS • GBS UIMDES</span>
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="inline-flex items-center gap-1 text-slate-400 hover:text-sky-300"
          >
            <ArrowUp className="w-3.5 h-3.5" /> Top
          </button>
        </div>
      </footer>
    </div>
  );
}
