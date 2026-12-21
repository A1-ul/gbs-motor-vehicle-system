import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Database, ShieldAlert, Laptop, ArrowRight } from 'lucide-react';
import EmptyState from '../../components/EmptyState';

export default function DeveloperDataAuditSection({ dataAudit, auditLogs = [], devices = [] }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [channelFilter, setChannelFilter] = useState('');
  const filteredLogs = channelFilter
    ? auditLogs.filter((l) => l.log_channel === channelFilter)
    : auditLogs;

  const nonZeroTables = Object.entries(dataAudit?.tables || {}).filter(([, info]) => (info?.total || 0) > 0);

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
                <div key={l.id} className="p-2 rounded bg-slate-950/75 border border-slate-800 font-mono text-[11px] flex justify-between gap-2">
                  <span><strong className="text-sky-300">[{l.log_channel}]</strong> {l.action}</span>
                  <span className="text-slate-500">{new Date(l.created_at).toLocaleTimeString()}</span>
                </div>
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
                <div key={d.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex justify-between gap-2">
                  <div>
                    <div className="font-bold text-white">{d.device_label}</div>
                    <div className="text-slate-400 font-mono">{d.device_fingerprint}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded h-fit font-mono ${d.is_verified ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
                    {d.is_verified ? 'VERIFIED' : 'PENDING'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
