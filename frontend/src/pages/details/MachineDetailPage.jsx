import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Truck, AlertTriangle, FileText, Wrench, ArrowRight, Activity } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest } from '../../services/api';

export default function MachineDetailPage() {
  const { machineId } = useParams();
  const location = useLocation();
  const [machine, setMachine] = useState(null);
  const [faults, setFaults] = useState([]);
  const [scans, setScans] = useState([]);
  const [engineHealth, setEngineHealth] = useState(null);
  const [reports, setReports] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [partialWarn, setPartialWarn] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    setPartialWarn('');
    try {
      const mRes = await apiRequest(`/machines/${machineId}`);
      setMachine(mRes.machine || null);

      const settled = await Promise.allSettled([
        apiRequest(`/diagnostics/faults?machineId=${machineId}`),
        apiRequest(`/diagnostics/scans?machineId=${machineId}`),
        apiRequest(`/diagnostics/machines/${machineId}/engine-health`),
        apiRequest(`/reports?machineId=${machineId}`),
        apiRequest(`/maintenance/machines/${machineId}/service-history`)
      ]);

      const failures = [];
      const pick = (idx, label, fallback) => {
        if (settled[idx].status === 'fulfilled') return settled[idx].value || fallback;
        failures.push(label);
        return fallback;
      };

      setFaults(pick(0, 'faults', { faults: [] }).faults || []);
      setScans(pick(1, 'scans', { scans: [] }).scans || []);
      setEngineHealth(pick(2, 'engine health', null));
      setReports(pick(3, 'reports', { reports: [] }).reports || []);
      setHistory(pick(4, 'service history', { serviceHistory: [] }).serviceHistory || []);

      if (failures.length > 0) {
        setPartialWarn(`Some diagnostic streams could not be loaded (${failures.join(', ')}). Click Refresh to retry.`);
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [machineId]);

  useEffect(() => {
    load();
  }, [load]);

  const currentUrl = `${location.pathname}${location.search}`;
  const latestAssessment = engineHealth?.assessments?.[0] || null;
  const activeFaults = faults.filter((f) => f.status !== 'RESOLVED_VERIFIED');

  return (
    <DetailPageLayout
      title={machine ? `${machine.manufacturer_name} ${machine.model_name} (${machine.production_year})` : 'Machine & Vehicle Details'}
      subtitle={machine ? `VIN/Serial: ${machine.vin_or_serial} • Generation: ${machine.generation_code}` : 'Complete machine telemetry & diagnostic profile'}
      breadcrumbs={[
        { label: 'Dashboard', to: location.state?.from || '/dashboard/engineer' },
        { label: machine?.vin_or_serial || 'Machine Details' }
      ]}
      loading={loading}
      error={err}
      isEmpty={!loading && !machine}
      onRefresh={load}
    >
      {machine && (
        <div className="space-y-6 text-xs">
          {partialWarn && (
            <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200">{partialWarn}</div>
          )}

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Diagnostic Status</div>
              <div className="text-base font-extrabold text-sky-300 mt-1">{machine.diagnostic_status}</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Health Score</div>
              <div className="text-base font-extrabold text-emerald-300 mt-1">{machine.health_score !== null ? `${machine.health_score}%` : 'Not scanned'}</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Open Faults / Total</div>
              <div className="text-base font-extrabold text-amber-300 mt-1">{activeFaults.length} open · {faults.length} total</div>
            </div>
            <div className="gbs-panel p-4">
              <div className="text-slate-400">Diagnostic Scans / Reports</div>
              <div className="text-base font-extrabold text-white mt-1">{scans.length} scans · {reports.length} PDFs</div>
            </div>
          </div>

          <div className="gbs-panel p-4 space-y-2">
            <h2 className="font-bold text-white text-sm flex items-center gap-2"><Truck className="w-4 h-4 text-sky-400" /> Construction &amp; Registration Identity</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-slate-300">
              <div>VIN / Serial: <strong className="font-mono text-white">{machine.vin_or_serial}</strong></div>
              <div>Registration Plate: <strong className="font-mono text-white">{machine.registration_plate || '—'}</strong></div>
              <div>Generation: <strong className="font-mono text-sky-300">{machine.generation_code}</strong></div>
              <div>Odometer: <strong className="text-white">{machine.odometer_km ?? 0} km</strong></div>
              <div>Operating Hours: <strong className="text-white">{machine.operating_hours ?? 0} hrs</strong></div>
              <div>Provenance Source: <strong className="font-mono text-slate-200">{machine.record_source || 'APPLICATION'}</strong></div>
              <div>Environment: <strong className="font-mono text-slate-200">{machine.app_environment || 'PRODUCTION'}</strong></div>
              <div>Registered At: <strong className="font-mono text-slate-200">{machine.created_at ? new Date(machine.created_at).toLocaleString() : '—'}</strong></div>
            </div>
          </div>

          {/* Engine Health 6-Subsystem Matrix */}
          {latestAssessment && (
            <div className="gbs-panel p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-white text-sm flex items-center gap-2"><Activity className="w-4 h-4 text-emerald-400" /> Latest Engine Health Subsystem Matrix</h3>
                <span className={`px-2.5 py-0.5 rounded font-bold text-[10px] ${
                  latestAssessment.restoration_verified_healthy ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                }`}>
                  {latestAssessment.restoration_verified_healthy ? 'RESTORATION VERIFIED HEALTHY' : 'REPAIRS / TESTS OPEN'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {[
                  ['Fuel', latestAssessment.fuel_system_status],
                  ['Cooling', latestAssessment.cooling_system_status],
                  ['Lubrication', latestAssessment.lubrication_system_status],
                  ['Electrical', latestAssessment.electrical_system_status],
                  ['Sensors', latestAssessment.sensors_status],
                  ['Mechanical', latestAssessment.mechanical_condition_status]
                ].map(([label, st]) => (
                  <div key={label} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800">
                    <div className="text-slate-400">{label}</div>
                    <div className={`font-mono font-bold mt-0.5 ${
                      st === 'PASS' ? 'text-emerald-300' : st === 'FAULT_DETECTED' ? 'text-red-300' : st === 'WARNING' ? 'text-amber-300' : 'text-slate-300'
                    }`}>{st}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-amber-400" /> Detected Faults ({faults.length})</h3>
              {faults.length === 0 ? (
                <EmptyState title="No records available" description="No diagnostic faults recorded for this machine." />
              ) : (
                <div className="space-y-2">
                  {faults.map((f) => (
                    <div key={f.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-white">{f.fault_code} — {f.title}</div>
                        <div className="text-slate-400">{f.severity} · {f.status} · {f.confirmation_status}</div>
                      </div>
                      <Link to={`/dashboard/faults/${f.id}`} state={{ from: currentUrl }} className="gbs-btn-primary py-1 px-2.5 text-[11px] shrink-0">
                        Fix Guide <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Activity className="w-4 h-4 text-sky-400" /> Diagnostic Scan History ({scans.length})</h3>
              {scans.length === 0 ? (
                <EmptyState title="No records available" description="No diagnostic scans executed for this machine yet." />
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {scans.slice(0, 10).map((s) => (
                    <div key={s.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-sky-300">{s.scan_type} · {s.overall_status}</span>
                        <span className="font-mono font-bold text-emerald-300">{s.engine_health_score != null ? `${s.engine_health_score}%` : '—'}</span>
                      </div>
                      <p className="text-slate-300">{s.summary}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><FileText className="w-4 h-4 text-sky-400" /> Engineering Reports ({reports.length})</h3>
              {reports.length === 0 ? (
                <EmptyState title="No records available" description="No official PDF engineering reports generated for this machine yet." />
              ) : (
                <div className="space-y-2">
                  {reports.map((r) => (
                    <div key={r.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-mono font-bold text-sky-300">{r.report_number}</div>
                        <div className="text-slate-400">{r.created_at ? new Date(r.created_at).toLocaleString() : '—'}</div>
                      </div>
                      <Link to={`/dashboard/reports/${r.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px] shrink-0">
                        View Report <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="gbs-panel p-4 space-y-3">
              <h3 className="font-bold text-white text-sm flex items-center gap-2"><Wrench className="w-4 h-4 text-emerald-400" /> Verified Service History ({history.length})</h3>
              {history.length === 0 ? (
                <EmptyState title="No records available" description="No completed maintenance or repair service history entries yet." />
              ) : (
                <div className="space-y-2">
                  {history.map((h) => (
                    <div key={h.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex justify-between gap-2">
                      <div>
                        <div className="font-semibold text-white">{h.service_summary}</div>
                        <div className="text-emerald-300">Verified Resolved: {String(h.verified_resolved)}</div>
                      </div>
                      <span className="text-slate-400 font-mono">{h.service_date ? new Date(h.service_date).toLocaleDateString() : '—'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
