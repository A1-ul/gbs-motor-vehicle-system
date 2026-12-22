import React, { useEffect, useState } from 'react';
import { ShieldAlert, ShieldCheck, RefreshCw, Eye, CheckCircle2, Lock, AlertTriangle } from 'lucide-react';
import { apiRequest } from '../services/api';

function SeverityBadge({ severity }) {
  const sev = String(severity || 'MEDIUM').toUpperCase();
  const styles = {
    CRITICAL: 'bg-rose-950/90 text-rose-200 border-rose-500/70',
    HIGH: 'bg-orange-950/90 text-orange-200 border-orange-500/70',
    MEDIUM: 'bg-amber-950/90 text-amber-200 border-amber-500/70',
    LOW: 'bg-slate-800 text-slate-300 border-slate-600'
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${styles[sev] || styles.MEDIUM}`}>
      {sev}
    </span>
  );
}

export default function DeveloperSocSecurityPanel() {
  const [cdeToken] = useState(() => sessionStorage.getItem('gbs_cde_access_token') || '');
  const [overview, setOverview] = useState(null);
  const [incidents, setIncidents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  const loadSocData = async () => {
    if (!cdeToken) return;
    setLoading(true);
    setError('');
    try {
      const [ovRes, incRes] = await Promise.all([
        apiRequest('/central-control/soc/overview', { token: cdeToken }),
        apiRequest('/central-control/soc/incidents', { token: cdeToken })
      ]);
      setOverview(ovRes);
      setIncidents(incRes.incidents || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (cdeToken) loadSocData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cdeToken]);

  const handleUpdateIncident = async (incidentUid, status) => {
    if (!cdeToken) return;
    setBusyId(incidentUid);
    setError('');
    try {
      await apiRequest(`/central-control/soc/incidents/${incidentUid}/investigate`, {
        method: 'POST',
        token: cdeToken,
        body: {
          status,
          resolutionNotes: status === 'RESOLVED'
            ? 'Reviewed and resolved by authorized Developer SOC operator.'
            : 'Assigned for active SOC technical review.'
        }
      });
      await loadSocData();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="gbs-panel p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-rose-400 font-bold text-sm">
          <ShieldAlert className="w-4 h-4" />
          Security Operations Centre (SOC) &amp; Intrusion Detection (Layer A — Phase 9)
        </div>
        {cdeToken && (
          <button
            type="button"
            onClick={loadSocData}
            disabled={loading}
            className="gbs-btn-secondary py-1 px-2.5 text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh SOC Feed
          </button>
        )}
      </div>

      <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-500/40 text-[11px] text-emerald-200 flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" />
        <span>
          Privacy-Respecting SOC Policy Active: Early monitoring triggers after <strong>{overview?.policy?.failed_login_alert_threshold ?? 2}</strong> failed login attempts (monitoring only, not automatic criminal intent). Covert webcam, microphone, or intruder photo capture is strictly prohibited.
        </span>
      </div>

      {!cdeToken ? (
        <div className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 text-xs text-slate-300">
          Sign in with your permanent Developer Gmail and password to load live Layer A SOC incidents, risk scoring policy, and emergency lockdown controls.
        </div>
      ) : (
        <>
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-950/70 border border-rose-500/60 text-xs text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {overview?.summary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="p-3 rounded-lg bg-slate-950/80 border border-slate-800">
                <div className="text-slate-400 text-[10px] uppercase">Open Incidents</div>
                <div className="text-lg font-extrabold text-amber-300">{overview.summary.openIncidents}</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-950/80 border border-slate-800">
                <div className="text-slate-400 text-[10px] uppercase">Critical / High</div>
                <div className="text-lg font-extrabold text-rose-300">
                  {overview.summary.criticalIncidents + overview.summary.highIncidents}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-950/80 border border-slate-800">
                <div className="text-slate-400 text-[10px] uppercase">2-Fail Warnings (24h)</div>
                <div className="text-lg font-extrabold text-sky-300">{overview.summary.earlyFailedLoginWarnings24h}</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-950/80 border border-slate-800">
                <div className="text-slate-400 text-[10px] uppercase">Active Lockdowns</div>
                <div className="text-lg font-extrabold text-white flex items-center gap-1.5">
                  <Lock className="w-4 h-4 text-rose-400" /> {overview.summary.activeEmergencyLockdowns}
                </div>
              </div>
            </div>
          )}

          {incidents.length === 0 ? (
            <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-400">
              No SOC security incidents recorded.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                    <th className="py-2 pr-3">Incident ID</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Risk / Severity</th>
                    <th className="py-2 pr-3">Action &amp; Status</th>
                    <th className="py-2">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {incidents.slice(0, 10).map((inc) => (
                    <tr key={inc.incident_uid}>
                      <td className="py-2 pr-3 font-mono text-amber-300">{inc.incident_uid}</td>
                      <td className="py-2 pr-3">
                        <div className="font-bold text-white">{inc.event_category}</div>
                        <div className="text-[11px] text-slate-400 max-w-xs truncate">{inc.detection_reason}</div>
                      </td>
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-white font-bold">{inc.risk_score}</span>
                          <SeverityBadge severity={inc.severity} />
                        </div>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-300">
                        <div>{inc.security_action}</div>
                        <div className="text-slate-400">{inc.investigation_status}</div>
                      </td>
                      <td className="py-2">
                        <div className="flex items-center gap-1.5">
                          {inc.investigation_status === 'OPEN' && (
                            <button
                              type="button"
                              disabled={busyId === inc.incident_uid}
                              onClick={() => handleUpdateIncident(inc.incident_uid, 'INVESTIGATING')}
                              className="gbs-btn-secondary py-1 px-2 text-[11px] inline-flex items-center gap-1"
                            >
                              <Eye className="w-3 h-3" /> Investigate
                            </button>
                          )}
                          {inc.investigation_status !== 'RESOLVED' && inc.investigation_status !== 'FALSE_POSITIVE' && (
                            <button
                              type="button"
                              disabled={busyId === inc.incident_uid}
                              onClick={() => handleUpdateIncident(inc.incident_uid, 'RESOLVED')}
                              className="gbs-btn-primary py-1 px-2 text-[11px] inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Resolve
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
