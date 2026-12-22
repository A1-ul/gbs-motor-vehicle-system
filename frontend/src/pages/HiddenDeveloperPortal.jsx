import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Shield, Building2, Users, Clock, MapPin, Activity, HardDrive, Database,
  Power, Lock, RefreshCw, CheckCircle2, AlertCircle, Layers
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useListState } from '../hooks/useListState';
import { apiRequest } from '../services/api';
import { connectNamespace } from '../services/socket';
import EmptyState from '../components/EmptyState';
import DeveloperTenantsSection from './developer/DeveloperTenantsSection';
import DeveloperUsersSection from './developer/DeveloperUsersSection';
import DeveloperCountdownsSection from './developer/DeveloperCountdownsSection';
import DeveloperMapSection from './developer/DeveloperMapSection';
import DeveloperSystemOpsSection from './developer/DeveloperSystemOpsSection';
import DeveloperBackupsSection from './developer/DeveloperBackupsSection';
import DeveloperDataAuditSection from './developer/DeveloperDataAuditSection';
import DeveloperOnboardingSection from './developer/DeveloperOnboardingSection';

const DEV_TABS = [
  { id: 'tenants', label: 'Organizations & Commands', icon: Building2 },
  { id: 'onboarding', label: 'Onboarding Engine (UIOE)', icon: Layers },
  { id: 'users', label: 'System Users', icon: Users },
  { id: 'countdowns', label: 'Countdowns & Revenue', icon: Clock },
  { id: 'map', label: 'Live GPS & Geofences', icon: MapPin },
  { id: 'ops', label: 'Telemetry, Remote & Deploys', icon: Activity },
  { id: 'backups', label: 'Backups & Restore', icon: HardDrive },
  { id: 'audit', label: 'Data Audit & 5-Ch Logs', icon: Database }
];

export default function HiddenDeveloperPortal() {
  const { devSession, loginDeveloper, verifyDeveloperDevice, logoutDeveloper } = useAuth();
  const navigate = useNavigate();
  const handleDeveloperSignOut = () => {
    logoutDeveloper();
    navigate('/login', { replace: true });
  };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [deviceFingerprint, setDeviceFingerprint] = useState('GBS-DEV-CONSOLE-BROWSER');
  const [needsDeviceVerify, setNeedsDeviceVerify] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const { getParam, setParam } = useListState({ tab: 'tenants' });
  const activeTab = getParam('tab') || 'tenants';
  const setActiveTab = (nextTab) => setParam('tab', nextTab);
  const [loadingData, setLoadingData] = useState(false);

  const [envInfo, setEnvInfo] = useState(null);
  const [consoleData, setConsoleData] = useState(null);
  const [systemUsers, setSystemUsers] = useState([]);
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

  const loadDeveloperData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [
        envRes, sumRes, tenRes, usrRes, cdRes, anaRes, locRes,
        telRes, maintRes, crashRes, depRes, bkRes, audRes, logRes, devRes
      ] = await Promise.all([
        apiRequest('/dev-control/environment', { isDeveloper: true }),
        apiRequest('/dev-control/tenants/summary', { isDeveloper: true }),
        apiRequest('/dev-control/tenants', { isDeveloper: true }),
        apiRequest('/dev-control/users?limit=250', { isDeveloper: true }).catch(() => ({ users: [] })),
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
        apiRequest('/dev-control/devices', { isDeveloper: true })
      ]);

      setEnvInfo(envRes.environment || null);
      setConsoleData({ summary: sumRes.summary, tenants: tenRes.tenants || [] });
      setSystemUsers(usrRes.users || []);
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
    sock.on('developer:tenant-registered', onLiveUpdate);
    sock.on('developer:tenant-updated', onLiveUpdate);
    sock.on('developer:countdowns', onLiveUpdate);
    sock.on('developer:maintenance-mode', onLiveUpdate);
    sock.on('developer:onboarding-submitted', onLiveUpdate);
    sock.on('developer:onboarding-updated', onLiveUpdate);
    sock.on('developer:onboarding-provisioned', onLiveUpdate);
    return () => {
      sock.off('developer:tenant-registered', onLiveUpdate);
      sock.off('developer:tenant-updated', onLiveUpdate);
      sock.off('developer:countdowns', onLiveUpdate);
      sock.off('developer:maintenance-mode', onLiveUpdate);
      sock.off('developer:onboarding-submitted', onLiveUpdate);
      sock.off('developer:onboarding-updated', onLiveUpdate);
      sock.off('developer:onboarding-provisioned', onLiveUpdate);
      sock.disconnect();
    };
  }, [devSession, loadDeveloperData]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      await loginDeveloper({ email, password, totpCode, deviceFingerprint, deviceLabel: 'Web Console Workstation' });
      setNeedsDeviceVerify(false);
    } catch (error) {
      if (error.code === 'DEVICE_VERIFICATION_REQUIRED') {
        setNeedsDeviceVerify(true);
      }
      setErr(error.message);
    }
  };

  const handleVerifyDeviceAndRetry = async () => {
    setErr('');
    try {
      await verifyDeveloperDevice({ email, password, totpCode, deviceFingerprint, deviceLabel: 'Web Console Workstation' });
      await loginDeveloper({ email, password, totpCode, deviceFingerprint, deviceLabel: 'Web Console Workstation' });
      setNeedsDeviceVerify(false);
    } catch (error) {
      setErr(error.message);
    }
  };

  if (!devSession) {
    return (
      <div className="min-h-screen bg-gbs-950 text-slate-100 grid lg:grid-cols-2">
        <div className="relative hidden lg:block">
          <img src="/assets/images/login-developer-vault.png" alt="Developer Control Vault" className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-gbs-950 via-gbs-950/60 to-transparent flex flex-col justify-end p-10">
            <span className="text-xs font-mono text-sky-400">RESTRICTED PLATFORM COMMAND CENTER</span>
            <h1 className="text-3xl font-extrabold text-white mt-1">GBS UIMDES Developer Vault</h1>
            <p className="text-xs text-slate-300 mt-1">Requires verified permanent Developer account, hardware device fingerprint &amp; rotating TOTP MFA.</p>
          </div>
        </div>

        <div className="flex items-center justify-center p-6">
          <form onSubmit={handleLogin} className="gbs-panel p-6 max-w-md w-full space-y-4">
            <div className="flex items-center gap-2 text-sky-400 font-bold">
              <Lock className="w-5 h-5" />
              <h2>Developer Control Center Authentication</h2>
            </div>
            {err && <div className="p-2.5 rounded bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}
            <div><label className="gbs-label" htmlFor="dev-email">Developer Email</label><input id="dev-email" name="email" autoComplete="username" required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="developer@organization.com" className="gbs-input" /></div>
            <div><label className="gbs-label" htmlFor="dev-pass">Password</label><input id="dev-pass" name="password" autoComplete="current-password" required type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="gbs-input" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="gbs-label">6-Digit TOTP MFA</label><input required value={totpCode} onChange={(e) => setTotpCode(e.target.value)} className="gbs-input font-mono" /></div>
              <div><label className="gbs-label">Device Fingerprint</label><input required value={deviceFingerprint} onChange={(e) => setDeviceFingerprint(e.target.value)} className="gbs-input font-mono" /></div>
            </div>
            <button type="submit" className="gbs-btn-primary w-full py-2.5">Verify MFA &amp; Enter Command Center</button>
            {needsDeviceVerify && (
              <button
                type="button"
                onClick={handleVerifyDeviceAndRetry}
                className="gbs-btn-secondary w-full py-2 text-amber-300 border-amber-500/40"
              >
                Trust &amp; Verify Workstation Device with MFA
              </button>
            )}
          </form>
        </div>
      </div>
    );
  }

  const isProd = envInfo?.appEnvironment === 'PRODUCTION';

  return (
    <div className="min-h-screen bg-gbs-950 text-slate-100 p-4 sm:p-6 space-y-5">
      {/* REQ-061: Prominent Active Environment & Database Identity Header */}
      <div className={`rounded-xl px-4 py-2.5 border flex flex-wrap items-center justify-between gap-2 text-xs ${
        isProd ? 'bg-rose-950/70 border-rose-500/50 text-rose-100' : 'bg-amber-950/60 border-amber-500/40 text-amber-100'
      }`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`px-2 py-0.5 rounded font-mono font-extrabold uppercase ${isProd ? 'bg-rose-600 text-white' : 'bg-amber-500 text-slate-950'}`}>
            ENV: {envInfo?.appEnvironment || 'LOADING'}
          </span>
          <span className="font-mono">
            DB Stamp: <strong>{envInfo?.databaseEnvironment || '—'}</strong> · DB: <strong>{envInfo?.databaseName || '—'}</strong> · Host#: <strong>{envInfo?.hostFingerprint || '—'}</strong> · Matched: <strong>{String(Boolean(envInfo?.matched))}</strong>
          </span>
        </div>
        <span className="font-mono text-[11px] opacity-90">
          {envInfo?.serverVersion || 'PostgreSQL'}
        </span>
      </div>

      <header className="gbs-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sky-400 font-bold">
          <Shield className="w-5 h-5" />
          <span>GBS Developer Control Center ({devSession.developer?.email})</span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={loadDeveloperData} disabled={loadingData} className="gbs-btn-secondary text-xs">
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} /> {loadingData ? 'Syncing...' : 'Refresh Live DB'}
          </button>
          <button onClick={handleDeveloperSignOut} className="gbs-btn-secondary text-xs">
            <Power className="w-3.5 h-3.5" /> Sign Out to Main Login
          </button>
        </div>
      </header>

      {/* Command Tabs */}
      <nav className="flex flex-wrap gap-2">
        {DEV_TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold border transition ${
                active
                  ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                  : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Instant Verified Feedback Banners */}
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {!consoleData && !loadingData && (
        <EmptyState title="No records available" description="Unable to load live Developer Control Center data." />
      )}

      {activeTab === 'tenants' && (
        <DeveloperTenantsSection
          summary={consoleData?.summary}
          tenants={consoleData?.tenants || []}
          onRefresh={loadDeveloperData}
          onFeedback={setMsg}
          onError={setErr}
        />
      )}

      {activeTab === 'onboarding' && (
        <DeveloperOnboardingSection setMsg={setMsg} setErr={setErr} />
      )}

      {activeTab === 'users' && (
        <DeveloperUsersSection users={systemUsers} />
      )}

      {activeTab === 'countdowns' && (
        <DeveloperCountdownsSection
          countdowns={countdowns}
          analytics={analytics}
          onRefresh={loadDeveloperData}
          onFeedback={setMsg}
          onError={setErr}
        />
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
    </div>
  );
}
