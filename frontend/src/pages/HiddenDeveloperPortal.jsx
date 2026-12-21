import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Shield, MapPin, HardDrive, Activity, Power, CheckCircle2, Lock, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../services/api';
import { connectNamespace } from '../services/socket';
import EmptyState from '../components/EmptyState';

export default function HiddenDeveloperPortal() {
  const { devSession, loginDeveloper, verifyDeveloperDevice, logoutDeveloper } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [deviceFingerprint, setDeviceFingerprint] = useState('GBS-DEV-CONSOLE-BROWSER');
  const [needsDeviceVerify, setNeedsDeviceVerify] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [consoleData, setConsoleData] = useState(null);
  const [locations, setLocations] = useState([]);
  const [telemetry, setTelemetry] = useState(null);
  const [backups, setBackups] = useState([]);
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);

  const loadDeveloperData = async () => {
    try {
      const [s, tList, l, t, b] = await Promise.all([
        apiRequest('/dev-control/tenants/summary', { isDeveloper: true }),
        apiRequest('/dev-control/tenants', { isDeveloper: true }),
        apiRequest('/dev-control/locations', { isDeveloper: true }),
        apiRequest('/dev-control/telemetry', { isDeveloper: true }),
        apiRequest('/dev-control/backups', { isDeveloper: true })
      ]);
      setConsoleData({ summary: s.summary, tenants: tList.tenants || [] });
      setLocations(l.pins || l.locations || []);
      setTelemetry(t);
      setBackups(b.backups || []);
    } catch (e) {
      setErr(e.message);
    }
  };

  useEffect(() => {
    if (!devSession) return undefined;
    loadDeveloperData();
    const sock = connectNamespace('/developer', true);
    const onLiveUpdate = () => loadDeveloperData();
    sock.on('developer:tenant-registered', onLiveUpdate);
    sock.on('developer:tenant-updated', onLiveUpdate);
    sock.on('developer:countdowns', onLiveUpdate);
    return () => {
      sock.off('developer:tenant-registered', onLiveUpdate);
      sock.off('developer:tenant-updated', onLiveUpdate);
      sock.off('developer:countdowns', onLiveUpdate);
      sock.disconnect();
    };
  }, [devSession]);

  useEffect(() => {
    if (!devSession || !mapContainerRef.current) return;
    if (!mapRef.current) {
      mapRef.current = L.map(mapContainerRef.current).setView([20, 0], 2);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(mapRef.current);
    }
    const markersLayer = L.layerGroup().addTo(mapRef.current);
    locations.forEach((loc) => {
      if (loc.latitude && loc.longitude) {
        L.circleMarker([Number(loc.latitude), Number(loc.longitude)], {
          radius: 8,
          color: '#38bdf8',
          fillColor: '#0ea5e9',
          fillOpacity: 0.85
        })
          .bindPopup(`<strong>${loc.tenant_name}</strong><br/>${loc.city}, ${loc.country}<br/>Status: ${loc.status}`)
          .addTo(markersLayer);
      }
    });
    return () => {
      markersLayer.clearLayers();
    };
  }, [devSession, locations]);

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

  const handleApproveTenant = async (tenantId) => {
    setErr('');
    try {
      await apiRequest(`/dev-control/tenants/${tenantId}/approve`, {
        method: 'POST',
        isDeveloper: true,
        body: { notes: 'Approved via Hidden Developer Console' }
      });
      setMsg('Tenant approved & automatically provisioned with 30-day backend countdown!');
      loadDeveloperData();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleCreateBackup = async () => {
    setErr('');
    try {
      const res = await apiRequest('/dev-control/backups', {
        method: 'POST',
        isDeveloper: true,
        body: { backupType: 'DATABASE', triggerMode: 'MANUAL' }
      });
      await apiRequest(`/dev-control/backups/${res.backup.id}/verify-restore`, { method: 'POST', isDeveloper: true, body: {} });
      setMsg('AES-256-GCM persistent DB backup created & scratch-schema test-restore validated!');
      loadDeveloperData();
    } catch (e) {
      setErr(e.message);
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
            <p className="text-xs text-slate-300 mt-1">Requires verified encrypted account, hardware device fingerprint &amp; rotating TOTP MFA.</p>
          </div>
        </div>

        <div className="flex items-center justify-center p-6">
          <form onSubmit={handleLogin} className="gbs-panel p-6 max-w-md w-full space-y-4">
            <div className="flex items-center gap-2 text-sky-400 font-bold">
              <Lock className="w-5 h-5" />
              <h2>Developer Control Center Authentication</h2>
            </div>
            {err && <div className="p-2.5 rounded bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}
            <div><label className="gbs-label">Developer Email</label><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="gbs-input" /></div>
            <div><label className="gbs-label">Password</label><input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="gbs-input" /></div>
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

  return (
    <div className="min-h-screen bg-gbs-950 text-slate-100 p-4 sm:p-6 space-y-6">
      <header className="gbs-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sky-400 font-bold">
          <Shield className="w-5 h-5" />
          <span>Hidden Developer Control Center ({devSession.developer?.email})</span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={loadDeveloperData} className="gbs-btn-secondary text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh Live DB
          </button>
          <button onClick={logoutDeveloper} className="gbs-btn-secondary text-xs">
            <Power className="w-3.5 h-3.5" /> Lock Vault Session
          </button>
        </div>
      </header>

      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}

      {/* Real-Time Backend Console Summary */}
      {consoleData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
          <div className="gbs-panel p-3"><div className="text-slate-400">Total Tenants</div><div className="text-xl font-extrabold text-white">{consoleData.summary.total_tenants}</div></div>
          <div className="gbs-panel p-3"><div className="text-slate-400">Pending Review</div><div className="text-xl font-extrabold text-amber-300">{consoleData.summary.unverified_tenants}</div></div>
          <div className="gbs-panel p-3"><div className="text-slate-400">Active Trial</div><div className="text-xl font-extrabold text-sky-300">{consoleData.summary.trial_tenants}</div></div>
          <div className="gbs-panel p-3"><div className="text-slate-400">Paid Active</div><div className="text-xl font-extrabold text-emerald-300">{consoleData.summary.paid_tenants}</div></div>
          <div className="gbs-panel p-3"><div className="text-slate-400">Suspended/Locked</div><div className="text-xl font-extrabold text-red-300">{consoleData.summary.locked_tenants}</div></div>
          <div className="gbs-panel p-3"><div className="text-slate-400">Demo Sandboxes</div><div className="text-xl font-extrabold text-purple-300">{consoleData.summary.demo_sandbox_tenants}</div></div>
        </div>
      )}

      {/* Developer-Only Live GPS Map + Tenant Approval / Countdown Table */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <MapPin className="w-4 h-4" />
            <span>Developer-Only Live Tenant GPS Map ({locations.length} Active Locations)</span>
          </div>
          <div ref={mapContainerRef} className="w-full h-72 rounded-lg border border-slate-800 z-10" />
        </div>

        <div className="gbs-panel p-4 space-y-3">
          <h3 className="font-bold text-white text-sm">Tenant Onboarding &amp; Server Countdowns</h3>
          <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
            {(consoleData?.tenants || []).length === 0 ? (
              <EmptyState
                title="No records available"
                description="No registered production organizations yet. New registrations appear here automatically in real time."
              />
            ) : (
              (consoleData?.tenants || []).map((t) => (
                <div key={t.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-white">{t.name} <span className="font-mono text-sky-300">({t.tenant_code})</span></div>
                    <div className="text-slate-400">Status: {t.status} • Remaining: {t.countdown?.remainingDays ?? 0}d {t.countdown?.remainingHours ?? 0}h</div>
                  </div>
                  {t.status === 'PENDING' && (
                    <button onClick={() => handleApproveTenant(t.id)} className="gbs-btn-primary py-1 px-2.5 text-xs">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp; Provision
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Infrastructure Telemetry & Encrypted Backups */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="gbs-panel p-4 space-y-2 text-xs">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Activity className="w-4 h-4" /> Live Host &amp; DB Telemetry
          </div>
          {telemetry?.live ? (
            <pre className="p-3 rounded bg-slate-950 border border-slate-800 text-[11px] overflow-x-auto text-slate-300">
              {JSON.stringify(telemetry.live, null, 2)}
            </pre>
          ) : (
            <p className="text-slate-400">Loading telemetry...</p>
          )}
        </div>

        <div className="gbs-panel p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
              <HardDrive className="w-4 h-4" /> Encrypted AES-256-GCM Backups ({backups.length})
            </div>
            <button onClick={handleCreateBackup} className="gbs-btn-primary py-1.5 px-3 text-xs">Create &amp; Verify Backup</button>
          </div>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {backups.length === 0 ? (
              <EmptyState
                title="No records available"
                description="No encrypted database backups recorded yet. Click Create & Verify Backup to store an AES-256-GCM snapshot."
              />
            ) : (
              backups.map((b) => (
                <div key={b.id} className="p-2 rounded bg-slate-950/75 border border-slate-800 flex items-center justify-between">
                  <span className="font-mono text-white">{b.backup_type || 'DATABASE'} ({b.storage_location || 'ARCHIVE'}) • {b.file_size_bytes} B</span>
                  <span className="text-emerald-300">{b.verification_status}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
