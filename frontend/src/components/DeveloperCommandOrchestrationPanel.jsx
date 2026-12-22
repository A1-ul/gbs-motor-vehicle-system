import React, { useEffect, useState } from 'react';
import { Lock, Unlock, ShieldAlert, RefreshCw, Terminal, CheckCircle2, Clock, Ban, KeyRound } from 'lucide-react';
import { apiRequest } from '../services/api';

const QUICK_OPERATIONS = [
  { code: 'LOCK', label: 'Lock Tenant', icon: Lock, tone: 'crimson' },
  { code: 'UNLOCK', label: 'Unlock Tenant', icon: Unlock, tone: 'emerald' },
  { code: 'SUSPEND', label: 'Suspend', icon: Ban, tone: 'amber' },
  { code: 'REACTIVATE', label: 'Reactivate', icon: CheckCircle2, tone: 'emerald' },
  { code: 'RENEW', label: 'Renew (+365d)', icon: RefreshCw, tone: 'gold' },
  { code: 'REQUEST_MAINTENANCE', label: 'Request Maintenance', icon: Terminal, tone: 'slate' }
];

function StatusIndicatorBadge({ status, indicator }) {
  const key = String(status || indicator?.status || 'UNKNOWN').toUpperCase();
  if (key === 'LOCKED') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-950/90 text-rose-200 border border-rose-500/60">
        <Lock className="w-3.5 h-3.5" /> LOCKED
      </span>
    );
  }
  if (key === 'ACTIVE') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-950/90 text-emerald-300 border border-emerald-500/60">
        <Unlock className="w-3.5 h-3.5" /> ACTIVE (UNLOCKED)
      </span>
    );
  }
  if (key === 'SUSPENDED') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-orange-950/90 text-orange-300 border border-orange-500/60">
        <Ban className="w-3.5 h-3.5" /> SUSPENDED
      </span>
    );
  }
  if (key === 'EXPIRED') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-800 text-slate-300 border border-slate-600">
        <Clock className="w-3.5 h-3.5" /> EXPIRED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-950/90 text-amber-300 border border-amber-500/60">
      <Clock className="w-3.5 h-3.5" /> {key}
    </span>
  );
}

export default function DeveloperCommandOrchestrationPanel() {
  const [cdeToken, setCdeToken] = useState(() => sessionStorage.getItem('gbs_cde_access_token') || '');
  const [tenants, setTenants] = useState([]);
  const [commands, setCommands] = useState([]);
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [lastReceipt, setLastReceipt] = useState(null);
  const [busyOp, setBusyOp] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const loadOrchestrationState = async (tokenOverride = cdeToken) => {
    if (!tokenOverride) return;
    setLoading(true);
    setError('');
    try {
      const [tRes, cRes] = await Promise.all([
        apiRequest('/central-control/tenants', { token: tokenOverride }),
        apiRequest('/central-control/commands', { token: tokenOverride })
      ]);
      const list = tRes.tenants || [];
      setTenants(list);
      setCommands(cRes.commands || []);
      if (!selectedTenantId && list.length > 0) {
        setSelectedTenantId(list[0].id);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (cdeToken) {
      loadOrchestrationState(cdeToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cdeToken]);

  const selectedTenant = tenants.find((t) => t.id === selectedTenantId) || null;

  const handleExecuteSignedCommand = async (operation) => {
    if (!cdeToken || !selectedTenant) return;
    setBusyOp(operation);
    setError('');
    setLastReceipt(null);
    try {
      const res = await apiRequest('/central-control/commands/execute', {
        method: 'POST',
        token: cdeToken,
        body: {
          systemId: selectedTenant.system_id,
          tenantId: selectedTenant.id,
          operation,
          payload: operation === 'RENEW' ? { validDays: 365 } : {}
        }
      });
      // Strictly display only confirmed backend state returned by PostgreSQL
      setLastReceipt(res.command);
      await loadOrchestrationState(cdeToken);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyOp('');
    }
  };

  return (
    <div className="gbs-panel p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-amber-400 font-bold text-sm">
          <KeyRound className="w-4 h-4" />
          Signed Command Orchestration Engine &amp; Tenant Lifecycle (Layer A — Phase 8)
        </div>
        {cdeToken && (
          <button
            type="button"
            onClick={() => loadOrchestrationState(cdeToken)}
            disabled={loading}
            className="gbs-btn-secondary py-1 px-2.5 text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh Persisted State
          </button>
        )}
      </div>

      {!cdeToken ? (
        <div className="p-3 rounded-lg bg-slate-950/75 border border-amber-500/30 text-xs text-slate-300">
          Authenticate a Layer A Central Control Plane session (`POST /api/v1/central-control/identity/login`) to dispatch HMAC-SHA256 signed lifecycle commands directly from this panel. All commands verify cryptographic signature, nonce replay protection, TTL, and dual approval before updating persisted state.
        </div>
      ) : (
        <>
          {error && (
            <div className="p-3 rounded-lg bg-rose-950/70 border border-rose-500/60 text-xs text-rose-200 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {tenants.length === 0 ? (
            <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-400">
              No global tenants registered in the cross-product directory yet.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
                    Target Global Tenant
                  </label>
                  <select
                    value={selectedTenantId}
                    onChange={(e) => setSelectedTenantId(e.target.value)}
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    {tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.organization_name} ({t.tenant_code}) — {t.system_id}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedTenant && (
                  <div className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-white">{selectedTenant.organization_name}</div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {selectedTenant.tenant_code} • License: {selectedTenant.license_status} • Sub: {selectedTenant.subscription_status}
                      </div>
                    </div>
                    <StatusIndicatorBadge
                      status={selectedTenant.onboarding_status}
                      indicator={selectedTenant.statusIndicator}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {QUICK_OPERATIONS.map((op) => {
                  const Icon = op.icon;
                  return (
                    <button
                      key={op.code}
                      type="button"
                      disabled={!selectedTenant || Boolean(busyOp)}
                      onClick={() => handleExecuteSignedCommand(op.code)}
                      className="gbs-btn-secondary py-1.5 px-3 text-xs inline-flex items-center gap-1.5"
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {busyOp === op.code ? `Signing ${op.code}...` : op.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {lastReceipt && (
            <div className="p-3 rounded-lg bg-emerald-950/50 border border-emerald-500/50 text-xs space-y-1 font-mono">
              <div className="text-emerald-300 font-bold">
                CONFIRMED BACKEND RECEIPT — {lastReceipt.commandId} ({lastReceipt.requestedOperation})
              </div>
              <div className="text-slate-200">
                Transition: {lastReceipt.previousState} → {lastReceipt.newState} | Result: {lastReceipt.executionResult}
              </div>
              <div className="text-slate-400 truncate">
                HMAC-SHA256 Signature: {lastReceipt.digitalSignature}
              </div>
            </div>
          )}

          {commands.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                    <th className="py-2 pr-3">Command ID</th>
                    <th className="py-2 pr-3">Operation</th>
                    <th className="py-2 pr-3">System / Tenant</th>
                    <th className="py-2 pr-3">State Transition</th>
                    <th className="py-2">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {commands.slice(0, 8).map((c) => (
                    <tr key={c.commandId}>
                      <td className="py-2 pr-3 font-mono text-amber-300">{c.commandId}</td>
                      <td className="py-2 pr-3 font-bold text-white">{c.requestedOperation}</td>
                      <td className="py-2 pr-3 text-slate-300">
                        {c.targetSystem?.systemId}
                        {c.tenant?.tenantCode ? ` • ${c.tenant.tenantCode}` : ''}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-300">
                        {c.previousState || '—'} → {c.newState || '—'}
                      </td>
                      <td className="py-2">
                        <StatusIndicatorBadge status={c.newState} indicator={c.statusIndicator} />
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
