import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, XCircle, Lock, Unlock, PauseCircle, PlayCircle, CalendarPlus, Archive, RotateCcw, KeyRound, Search, ArrowRight } from 'lucide-react';
import { apiRequest } from '../../services/api';
import EmptyState from '../../components/EmptyState';
import { useListState } from '../../hooks/useListState';

export default function DeveloperTenantsSection({ summary, tenants = [], onRefresh, onFeedback, onError }) {
  const { getParam, setParam, currentUrl } = useListState({ q: '', status: '' });
  const search = getParam('q') || '';
  const statusFilter = getParam('status') || '';
  const setSearch = (val) => setParam('q', val);
  const setStatusFilter = (val) => setParam('status', val);
  const [busyId, setBusyId] = useState('');
  const [resetTargetId, setResetTargetId] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [approveTarget, setApproveTarget] = useState(null);
  const [approveTrialDays, setApproveTrialDays] = useState('30');
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const filtered = tenants.filter((t) => {
    const matchStatus = !statusFilter || t.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchSearch = !q || [t.name, t.tenant_code, t.tenant_uid, t.official_email].some((v) => String(v || '').toLowerCase().includes(q));
    return matchStatus && matchSearch;
  });

  const runAction = async (tenantId, label, fn) => {
    setBusyId(tenantId);
    onError('');
    try {
      const res = await fn();
      onFeedback(label, res);
      await onRefresh();
    } catch (e) {
      onError(e.message);
    } finally {
      setBusyId('');
    }
  };

  const handleResetAdmin = async (e) => {
    e.preventDefault();
    if (!resetTargetId || !resetPassword) return;
    await runAction(resetTargetId, 'Tenant Administrator password reset & active sessions revoked', () =>
      apiRequest(`/dev-control/tenants/${resetTargetId}/commands/RESET_ADMIN`, {
        method: 'POST',
        isDeveloper: true,
        body: { newPassword: resetPassword, reason: 'Developer console admin credential reset' }
      })
    );
    setResetTargetId('');
    setResetPassword('');
  };

  const handleConfirmApprove = async (e) => {
    e.preventDefault();
    if (!approveTarget) return;
    const days = Math.max(1, Math.min(365, Number(approveTrialDays) || 30));
    await runAction(approveTarget.id, `Approved & provisioned ${approveTarget.name} (${days}-day trial)`, () =>
      apiRequest(`/dev-control/tenants/${approveTarget.id}/approve`, {
        method: 'POST',
        isDeveloper: true,
        body: { trialDays: days }
      })
    );
    setApproveTarget(null);
    setApproveTrialDays('30');
  };

  const handleConfirmReject = async (e) => {
    e.preventDefault();
    if (!rejectTarget || !rejectReason.trim()) return;
    await runAction(rejectTarget.id, `Rejected registration for ${rejectTarget.name}: ${rejectReason.trim()}`, () =>
      apiRequest(`/dev-control/tenants/${rejectTarget.id}/reject`, {
        method: 'POST',
        isDeveloper: true,
        body: { reason: rejectReason.trim() }
      })
    );
    setRejectTarget(null);
    setRejectReason('');
  };

  const kpis = [
    { label: 'Total Production', val: summary?.total_tenants ?? 0, color: 'text-white', filterValue: '' },
    { label: 'Pending Review', val: summary?.unverified_tenants ?? 0, color: 'text-amber-300', filterValue: 'PENDING' },
    { label: 'Active Trial', val: summary?.trial_tenants ?? 0, color: 'text-sky-300', filterValue: 'ACTIVE_TRIAL' },
    { label: 'Expiring Soon', val: summary?.expiring_tenants ?? 0, color: 'text-orange-300', filterValue: 'TRIAL_EXPIRING' },
    { label: 'Paid Active', val: summary?.paid_tenants ?? 0, color: 'text-emerald-300', filterValue: 'ACTIVE_PAID' },
    { label: 'Suspended / Locked', val: (summary?.suspended_tenants ?? 0) + (summary?.locked_tenants ?? 0), color: 'text-red-300', filterValue: 'LOCKED' }
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
        {kpis.map((k) => {
          const isActiveFilter = statusFilter === k.filterValue;
          return (
            <button
              type="button"
              key={k.label}
              onClick={() => setStatusFilter(k.filterValue)}
              className={`gbs-panel p-3 text-left transition ${isActiveFilter ? 'border-sky-400 bg-sky-500/10' : 'hover:border-slate-600'}`}
            >
              <div className="text-slate-400">{k.label}</div>
              <div className={`text-xl font-extrabold font-mono mt-0.5 ${k.color}`}>{k.val}</div>
            </button>
          );
        })}
      </div>

      <div className="gbs-panel p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold text-white text-sm">Organization Lifecycle Command Center ({filtered.length})</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search organization, code, email..."
                className="gbs-input pl-8 py-1.5 text-xs w-56"
              />
            </div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="gbs-input py-1.5 text-xs w-40">
              <option value="">All Statuses</option>
              <option value="PENDING">PENDING</option>
              <option value="ACTIVE_TRIAL">ACTIVE_TRIAL</option>
              <option value="TRIAL_EXPIRING">TRIAL_EXPIRING</option>
              <option value="TRIAL_EXPIRED">TRIAL_EXPIRED</option>
              <option value="ACTIVE_PAID">ACTIVE_PAID</option>
              <option value="SUSPENDED">SUSPENDED</option>
              <option value="LOCKED">LOCKED</option>
              <option value="ARCHIVED">ARCHIVED</option>
            </select>
          </div>
        </div>

        {approveTarget && (
          <form onSubmit={handleConfirmApprove} className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/40 flex flex-wrap items-end gap-2 text-xs">
            <div className="flex-1 min-w-[200px]">
              <label className="gbs-label text-emerald-200">Approve &amp; Provision {approveTarget.name} — Custom Trial Days (1–365)</label>
              <input
                type="number"
                min="1"
                max="365"
                required
                value={approveTrialDays}
                onChange={(e) => setApproveTrialDays(e.target.value)}
                className="gbs-input py-1.5 font-mono"
              />
            </div>
            <button type="submit" disabled={busyId === approveTarget.id} className="gbs-btn-primary py-1.5 px-3 text-xs">Confirm Provisioning</button>
            <button type="button" onClick={() => setApproveTarget(null)} className="gbs-btn-secondary py-1.5 px-3 text-xs">Cancel</button>
          </form>
        )}

        {rejectTarget && (
          <form onSubmit={handleConfirmReject} className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/40 flex flex-wrap items-end gap-2 text-xs">
            <div className="flex-1 min-w-[240px]">
              <label className="gbs-label text-rose-200">Reject Registration for {rejectTarget.name} — Authoritative Reason</label>
              <input
                type="text"
                minLength={3}
                maxLength={400}
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Enter exact rejection reason for audit trail & applicant notification..."
                className="gbs-input py-1.5"
              />
            </div>
            <button type="submit" disabled={busyId === rejectTarget.id} className="gbs-btn-danger py-1.5 px-3 text-xs">Confirm Rejection</button>
            <button type="button" onClick={() => { setRejectTarget(null); setRejectReason(''); }} className="gbs-btn-secondary py-1.5 px-3 text-xs">Cancel</button>
          </form>
        )}

        {resetTargetId && (
          <form onSubmit={handleResetAdmin} className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/40 flex flex-wrap items-end gap-2 text-xs">
            <div className="flex-1 min-w-[220px]">
              <label className="gbs-label text-amber-200">New Strong Admin Password (min 10 chars, upper/lower/digit/symbol)</label>
              <input
                type="password"
                required
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                className="gbs-input py-1.5"
              />
            </div>
            <button type="submit" className="gbs-btn-primary py-1.5 px-3 text-xs">Confirm Admin Reset</button>
            <button type="button" onClick={() => { setResetTargetId(''); setResetPassword(''); }} className="gbs-btn-secondary py-1.5 px-3 text-xs">Cancel</button>
          </form>
        )}

        {filtered.length === 0 ? (
          <EmptyState
            title="No records available"
            description="No production organizations match the current filter. New company registrations appear here automatically in real time."
          />
        ) : (
          <div className="space-y-3">
            {filtered.map((t) => {
              const isBusy = busyId === t.id;
              return (
                <div key={t.id} className="p-4 rounded-xl bg-slate-950/75 border border-slate-800 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="font-bold text-white text-sm">
                        {t.name} <span className="font-mono text-sky-300 text-xs">({t.tenant_code})</span>
                      </div>
                      <div className="text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                        <span>UID: <strong className="text-slate-200 font-mono">{t.tenant_uid}</strong></span>
                        <span>Status: <strong className="text-emerald-300">{t.status}</strong></span>
                        <span>Users: <strong className="text-white">{t.user_count ?? 0}</strong></span>
                        <span>Machines: <strong className="text-white">{t.machine_count ?? 0}</strong></span>
                        <span>Countdown: <strong className="text-sky-300">{t.countdown?.remainingDays ?? 0}d {t.countdown?.remainingHours ?? 0}h</strong></span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3">
                        <span>Source: <span className="font-mono text-slate-300">{t.record_source || 'LEGACY_UNCLASSIFIED'}</span></span>
                        <span>Env: <span className="font-mono text-slate-300">{t.app_environment || 'PRE_PROVENANCE'}</span></span>
                        <span>Created: <span className="font-mono text-slate-300">{t.created_at ? new Date(t.created_at).toLocaleString() : '—'}</span></span>
                      </div>
                    </div>
                    <Link
                      to={`/gbs-dev-portal/tenants/${t.id}`}
                      state={{ from: currentUrl }}
                      className="gbs-btn-secondary py-1 px-2.5 text-[11px] shrink-0"
                    >
                      Full Profile <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-800/80">
                    {['PENDING', 'VERIFICATION_REQUIRED'].includes(t.status) && (
                      <>
                        <button
                          disabled={isBusy}
                          onClick={() => runAction(t.id, `Contacts verified for ${t.name}`, () =>
                            apiRequest(`/dev-control/tenants/${t.id}/verify-contacts`, { method: 'PATCH', isDeveloper: true, body: { emailVerified: true, phoneVerified: true } })
                          )}
                          className="gbs-btn-secondary py-1 px-2 text-[11px]"
                        >
                          Verify Contacts
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => { setApproveTarget(t); setApproveTrialDays('30'); setRejectTarget(null); }}
                          className="gbs-btn-primary py-1 px-2.5 text-[11px]"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp; Provision
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => { setRejectTarget(t); setRejectReason(''); setApproveTarget(null); }}
                          className="gbs-btn-danger py-1 px-2 text-[11px]"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Reject
                        </button>
                      </>
                    )}

                    {!['PENDING', 'VERIFICATION_REQUIRED', 'CANCELLED'].includes(t.status) && (
                      <>
                        {t.status !== 'LOCKED' ? (
                          <button
                            disabled={isBusy}
                            onClick={() => runAction(t.id, `Locked ${t.name}`, () =>
                              apiRequest(`/dev-control/tenants/${t.id}/commands/LOCK`, { method: 'POST', isDeveloper: true, body: { reason: 'Locked by Developer Control Center' } })
                            )}
                            className="gbs-btn-danger py-1 px-2 text-[11px]"
                          >
                            <Lock className="w-3 h-3" /> Lock
                          </button>
                        ) : (
                          <button
                            disabled={isBusy}
                            onClick={() => runAction(t.id, `Unlocked ${t.name}`, () =>
                              apiRequest(`/dev-control/tenants/${t.id}/commands/UNLOCK`, { method: 'POST', isDeveloper: true, body: { reason: 'Unlocked by Developer Control Center' } })
                            )}
                            className="gbs-btn-primary py-1 px-2 text-[11px]"
                          >
                            <Unlock className="w-3 h-3" /> Unlock
                          </button>
                        )}

                        {t.status !== 'SUSPENDED' ? (
                          <button
                            disabled={isBusy}
                            onClick={() => runAction(t.id, `Suspended ${t.name}`, () =>
                              apiRequest(`/dev-control/tenants/${t.id}/commands/SUSPEND`, { method: 'POST', isDeveloper: true, body: { reason: 'Suspended by Developer Control Center' } })
                            )}
                            className="gbs-btn-secondary py-1 px-2 text-[11px]"
                          >
                            <PauseCircle className="w-3 h-3" /> Suspend
                          </button>
                        ) : (
                          <button
                            disabled={isBusy}
                            onClick={() => runAction(t.id, `Reactivated ${t.name}`, () =>
                              apiRequest(`/dev-control/tenants/${t.id}/commands/REACTIVATE`, { method: 'POST', isDeveloper: true, body: { reason: 'Reactivated by Developer' } })
                            )}
                            className="gbs-btn-primary py-1 px-2 text-[11px]"
                          >
                            <PlayCircle className="w-3 h-3" /> Reactivate
                          </button>
                        )}

                        <button
                          disabled={isBusy}
                          onClick={() => runAction(t.id, `Extended trial by +14 days for ${t.name}`, () =>
                            apiRequest(`/dev-control/tenants/${t.id}/commands/EXTEND_TRIAL`, { method: 'POST', isDeveloper: true, body: { days: 14, reason: 'Developer trial extension' } })
                          )}
                          className="gbs-btn-secondary py-1 px-2 text-[11px]"
                        >
                          <CalendarPlus className="w-3 h-3" /> +14d Trial
                        </button>

                        <button
                          disabled={isBusy}
                          onClick={() => runAction(t.id, `Extended paid subscription by +30 days for ${t.name}`, () =>
                            apiRequest(`/dev-control/tenants/${t.id}/commands/EXTEND_SUBSCRIPTION`, { method: 'POST', isDeveloper: true, body: { days: 30, reason: 'Developer paid extension' } })
                          )}
                          className="gbs-btn-secondary py-1 px-2 text-[11px]"
                        >
                          <CalendarPlus className="w-3 h-3" /> +30d Paid
                        </button>

                        {t.status !== 'ARCHIVED' ? (
                          <button
                            disabled={isBusy}
                            onClick={() => runAction(t.id, `Archived ${t.name}`, () =>
                              apiRequest(`/dev-control/tenants/${t.id}/commands/ARCHIVE`, { method: 'POST', isDeveloper: true, body: { reason: 'Archived by Developer' } })
                            )}
                            className="gbs-btn-secondary py-1 px-2 text-[11px]"
                          >
                            <Archive className="w-3 h-3" /> Archive
                          </button>
                        ) : (
                          <button
                            disabled={isBusy}
                            onClick={() => runAction(t.id, `Restored ${t.name} from archive`, () =>
                              apiRequest(`/dev-control/tenants/${t.id}/commands/RESTORE`, { method: 'POST', isDeveloper: true, body: { reason: 'Restored by Developer' } })
                            )}
                            className="gbs-btn-primary py-1 px-2 text-[11px]"
                          >
                            <RotateCcw className="w-3 h-3" /> Restore
                          </button>
                        )}

                        <button
                          disabled={isBusy}
                          onClick={() => setResetTargetId(t.id)}
                          className="gbs-btn-secondary py-1 px-2 text-[11px] text-amber-300 border-amber-500/30"
                        >
                          <KeyRound className="w-3 h-3" /> Reset Admin
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
