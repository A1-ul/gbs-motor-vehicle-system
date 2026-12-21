import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Database, ShieldAlert, Laptop, ArrowRight, ShieldCheck, Trash2 } from 'lucide-react';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';
import { useListState } from '../../hooks/useListState';

export default function DeveloperDataAuditSection({
  dataAudit,
  auditLogs = [],
  devices = [],
  onRefresh,
  onFeedback,
  onError
}) {
  const location = useLocation();
  const { getParam, setParam, currentUrl } = useListState({ channel: '' });
  const channelFilter = getParam('channel') || '';
  const setChannelFilter = (val) => setParam('channel', val);
  const [selectedIds, setSelectedIds] = useState([]);
  const [totpCode, setTotpCode] = useState('');
  const [confirmationPhrase, setConfirmationPhrase] = useState('');
  const [reason, setReason] = useState('');
  const [busyCleanup, setBusyCleanup] = useState(false);
  const [approvingDeviceId, setApprovingDeviceId] = useState('');

  const handleApproveDevice = async (device) => {
    setApprovingDeviceId(device.id);
    if (onError) onError('');
    try {
      await apiRequest(`/dev-control/devices/${device.id}/approve`, {
        method: 'PATCH',
        isDeveloper: true,
        body: {}
      });
      if (onFeedback) onFeedback(`Developer workstation "${device.device_label}" approved & verified cleanly.`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      if (onError) onError(err.message);
    } finally {
      setApprovingDeviceId('');
    }
  };

  const filteredLogs = channelFilter
    ? auditLogs.filter((l) => l.log_channel === channelFilter)
    : auditLogs;

  const nonZeroTables = Object.entries(dataAudit?.tables || {}).filter(([, info]) => (info?.total || 0) > 0);
  const productionTenants = dataAudit?.tenants?.productionTenantsSummary || [];
  const candidateTenants = dataAudit?.reviewCandidates?.candidateTenants || [];

  const toggleCandidate = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleAuthorizedCleanup = async (e) => {
    e.preventDefault();
    if (selectedIds.length === 0) return;
    setBusyCleanup(true);
    if (onError) onError('');
    try {
      const res = await apiRequest('/dev-control/data-audit/authorized-cleanup', {
        method: 'POST',
        isDeveloper: true,
        body: {
          tenantIds: selectedIds,
          totpCode,
          confirmationPhrase,
          reason
        }
      });
      setSelectedIds([]);
      setTotpCode('');
      setConfirmationPhrase('');
      setReason('');
      if (onFeedback) {
        onFeedback(`Owner-authorized cleanup completed: ${res.deletedCount} non-production candidate(s) removed after safety backup ${res.preCleanupBackupId}.`);
      }
      if (onRefresh) await onRefresh();
    } catch (err) {
      if (onError) onError(err.message);
    } finally {
      setBusyCleanup(false);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Database className="w-4 h-4" />
            <span>Read-Only Production Data Identification &amp; Provenance Audit</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono text-[11px]">
              {dataAudit?.policy || 'READ_ONLY'}
            </span>
            {location.pathname !== '/gbs-dev-portal/data-audit' && (
              <Link to="/gbs-dev-portal/data-audit" state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                Full Audit Page <ArrowRight className="w-3 h-3" />
              </Link>
            )}
          </div>
        </div>

        <div className="grid sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-lg bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">Production Tenants</div>
            <div className="text-lg font-extrabold text-white">{dataAudit?.tenants?.productionCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">Tagged Demo Tenants</div>
            <div className="text-lg font-extrabold text-amber-300">{dataAudit?.tenants?.demoCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">Expired Demo Tenants</div>
            <div className="text-lg font-extrabold text-orange-300">{dataAudit?.tenants?.expiredDemoCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-950/75 border border-slate-800">
            <div className="text-slate-400">Review Candidate Tables</div>
            <div className="text-lg font-extrabold text-sky-300">{dataAudit?.reviewCandidates?.totalTablesWithCandidates ?? 0}</div>
          </div>
        </div>

        {nonZeroTables.length === 0 ? (
          <EmptyState title="No records available" description="All 29 operational provenance tables currently contain 0 records." />
        ) : (
          <div className="max-h-56 overflow-y-auto space-y-1.5">
            {nonZeroTables.map(([tbl, info]) => (
              <div key={tbl} className="p-2 rounded bg-slate-950/75 border border-slate-800 flex flex-wrap justify-between gap-2 font-mono text-[11px]">
                <span className="text-sky-300">{tbl} ({info.total})</span>
                <span className="text-slate-400">
                  sources={JSON.stringify(info.byRecordSource)} · envs={JSON.stringify(info.byAppEnvironment)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Genuine Production Records vs Reviewable Non-Production Candidates */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-400 font-bold text-sm">
              <ShieldCheck className="w-4 h-4" />
              <span>Protected Production Organizations ({productionTenants.length})</span>
            </div>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono text-[10px]">PROTECTED</span>
          </div>
          {productionTenants.length === 0 ? (
            <EmptyState title="No records available" description="No production organizations are currently registered in this database." />
          ) : (
            <div className="max-h-60 overflow-y-auto space-y-1.5">
              {productionTenants.map((t) => (
                <div key={t.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex flex-wrap justify-between gap-2">
                  <div>
                    <div className="font-bold text-white">{t.name} <span className="font-mono text-sky-300">({t.tenant_uid})</span></div>
                    <div className="font-mono text-[10px] text-slate-400">
                      Source: {t.record_source || 'LEGACY_UNCLASSIFIED'} · Env: {t.app_environment || 'PRE_PROVENANCE'} · Users: {t.user_count ?? 0}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      Created: {t.created_at ? new Date(t.created_at).toLocaleString() : '—'}
                    </div>
                  </div>
                  <Link to={`/gbs-dev-portal/tenants/${t.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2 text-[10px] h-fit">
                    Inspect <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-400 font-bold text-sm">
              <Trash2 className="w-4 h-4" />
              <span>Reviewable Demo / Test Candidates ({candidateTenants.length})</span>
            </div>
            <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono text-[10px]">MFA + BACKUP GUARD</span>
          </div>
          <p className="text-[11px] text-slate-400">
            Only rows explicitly tagged <span className="font-mono text-amber-200">is_demo_sandbox=TRUE</span> or <span className="font-mono text-amber-200">record_source IN (DEMO_SANDBOX, TEST_SUITE)</span> appear here. Genuine production records are strictly locked against cleanup.
          </p>
          {candidateTenants.length === 0 ? (
            <EmptyState title="No records available" description="Zero non-production test or demo candidate tenants detected in this database." />
          ) : (
            <form onSubmit={handleAuthorizedCleanup} className="space-y-3">
              <div className="max-h-40 overflow-y-auto space-y-1.5">
                {candidateTenants.map((c) => (
                  <label key={c.id} className="p-2 rounded bg-slate-950/75 border border-slate-800 flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(c.id)}
                      onChange={() => toggleCandidate(c.id)}
                      className="mt-1"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-white truncate">{c.name} <span className="font-mono text-amber-300">({c.tenant_uid})</span></div>
                      <div className="font-mono text-[10px] text-slate-400">
                        Source: {c.record_source} · Env: {c.app_environment} · Created: {c.created_at ? new Date(c.created_at).toLocaleString() : '—'}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <input
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="6-Digit Developer TOTP"
                  required
                  className="gbs-input py-1.5 text-xs font-mono"
                />
                <input
                  value={confirmationPhrase}
                  onChange={(e) => setConfirmationPhrase(e.target.value)}
                  placeholder="CLEANUP AUTHORIZED TEST RECORDS"
                  required
                  className="gbs-input py-1.5 text-xs font-mono"
                />
              </div>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Owner authorization reason (min 10 characters)..."
                required
                className="gbs-input py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={busyCleanup || selectedIds.length === 0}
                className="gbs-btn-danger py-1.5 px-3 text-xs w-full"
              >
                {busyCleanup ? 'Backing Up & Cleaning Selected Candidates...' : `Backup First & Remove ${selectedIds.length} Selected Test Candidate(s)`}
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="gbs-panel p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
              <ShieldAlert className="w-4 h-4" />
              <span>5-Channel Developer Audit Trail ({filteredLogs.length})</span>
            </div>
            <div className="flex items-center gap-2">
              <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)} className="gbs-input py-1 text-xs w-36">
                <option value="">All Channels</option>
                <option value="AUDIT">AUDIT</option>
                <option value="SECURITY">SECURITY</option>
                <option value="DEVICE">DEVICE</option>
                <option value="SESSION">SESSION</option>
                <option value="ACTIVITY">ACTIVITY</option>
              </select>
              <Link to="/gbs-dev-portal/logs" state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                Full Logs <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
          </div>
          {filteredLogs.length === 0 ? (
            <EmptyState title="No records available" description="No developer log entries for the selected channel." />
          ) : (
            <div className="max-h-64 overflow-y-auto space-y-1.5">
              {filteredLogs.slice(0, 40).map((l) => (
                <Link
                  key={l.id}
                  to={`/gbs-dev-portal/logs/${l.id}`}
                  state={{ from: currentUrl }}
                  className="p-2 rounded bg-slate-950/75 hover:bg-slate-900 border border-slate-800 hover:border-sky-500/40 font-mono text-[11px] flex justify-between gap-2 transition"
                >
                  <span><strong className="text-sky-300">[{l.log_channel}]</strong> {l.action}</span>
                  <span className="text-slate-500">{new Date(l.created_at).toLocaleTimeString()}</span>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="gbs-panel p-4 space-y-3">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Laptop className="w-4 h-4" />
            <span>Verified Developer Workstations ({devices.length})</span>
          </div>
          {devices.length === 0 ? (
            <EmptyState title="No records available" description="No verified devices recorded." />
          ) : (
            <div className="space-y-1.5">
              {devices.map((d) => (
                <div key={d.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-white">{d.device_label}</div>
                    <div className="text-slate-400 font-mono">{d.device_fingerprint}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`px-2 py-0.5 rounded h-fit font-mono ${d.is_verified ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
                      {d.is_verified ? 'VERIFIED' : 'PENDING'}
                    </span>
                    {!d.is_verified && (
                      <button
                        type="button"
                        disabled={approvingDeviceId === d.id}
                        onClick={() => handleApproveDevice(d)}
                        className="gbs-btn-primary py-1 px-2 text-[10px]"
                      >
                        {approvingDeviceId === d.id ? 'Approving...' : 'Approve Device'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
