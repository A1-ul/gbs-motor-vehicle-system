import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Truck, Search, ArrowRight, RefreshCw } from 'lucide-react';
import EmptyState from './EmptyState';
import { apiRequest } from '../services/api';

export default function FleetHistoryPanel() {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const q = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const res = await apiRequest(`/engineering/fleet/history${q}`);
      setData(res);
    } catch (e) {
      setData(null);
      setErr(e.message || 'Unable to load fleet service history.');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    load();
  }, [load]);

  const s = data?.summary || {};
  const fleet = data?.fleet || [];

  return (
    <div className="space-y-5 text-xs">
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200">{err}</div>}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="gbs-panel p-3"><div className="text-slate-400">Fleet Machines</div><div className="text-lg font-extrabold text-white">{s.totalMachines ?? 0}</div></div>
        <div className="gbs-panel p-3"><div className="text-slate-400">Active Faults</div><div className="text-lg font-extrabold text-amber-300">{s.totalActiveFaults ?? 0}</div></div>
        <div className="gbs-panel p-3"><div className="text-slate-400">Full Scans</div><div className="text-lg font-extrabold text-sky-300">{s.totalScans ?? 0}</div></div>
        <div className="gbs-panel p-3"><div className="text-slate-400">Physical Tests</div><div className="text-lg font-extrabold text-emerald-300">{s.totalPhysicalTests ?? 0}</div></div>
        <div className="gbs-panel p-3"><div className="text-slate-400">Instrument Logs</div><div className="text-lg font-extrabold text-purple-300">{s.totalInstrumentReadings ?? 0}</div></div>
        <div className="gbs-panel p-3"><div className="text-slate-400">PDF Reports</div><div className="text-lg font-extrabold text-white">{s.totalReports ?? 0}</div></div>
      </div>

      <div className="gbs-panel p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-bold text-white text-sm flex items-center gap-2"><Truck className="w-4 h-4 text-sky-400" /> Fleet Management &amp; Multi-Machine Diagnostic History Centre</h4>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter VIN, model, plate..." className="gbs-input pl-8 py-1.5 text-xs w-52" />
            </div>
            <button onClick={load} disabled={loading} className="gbs-btn-secondary py-1.5 px-2.5 text-xs">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {fleet.length === 0 ? (
          <EmptyState title="No records available" description="No vehicles or heavy machines match your organization's fleet history filter." />
        ) : (
          <div className="space-y-2.5">
            {fleet.map((m) => (
              <div key={m.id} className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="font-bold text-white text-sm">
                    {m.manufacturer_name} {m.model_name} ({m.production_year})
                    <span className="ml-2 font-mono text-xs text-sky-300">{m.vin_or_serial}</span>
                  </div>
                  <div className="text-slate-400 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px]">
                    <span>Status: <strong className="text-sky-300">{m.diagnostic_status}</strong></span>
                    <span>Active Faults: <strong className={m.active_fault_count > 0 ? 'text-red-300' : 'text-emerald-300'}>{m.active_fault_count}</strong></span>
                    <span>Scans: {m.scan_count}</span>
                    <span>Physical Tests: {m.physical_test_count}</span>
                    <span>Instruments: {m.instrument_reading_count}</span>
                    <span>Reports: {m.report_count}</span>
                    <span>Services: {m.service_count}</span>
                  </div>
                </div>
                <Link to={`/dashboard/machines/${m.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1.5 px-3 text-xs shrink-0">
                  Full Machine Profile <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
