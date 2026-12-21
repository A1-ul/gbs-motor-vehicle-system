import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Car, HeartPulse, FileDown, Video, Wrench, ArrowRight, Camera } from 'lucide-react';
import AppShell from '../../components/AppShell';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import AiMediaDiagnosticsPanel from '../../components/AiMediaDiagnosticsPanel';
import EmptyState from '../../components/EmptyState';
import { useListState } from '../../hooks/useListState';
import { apiRequest, downloadProtectedFile } from '../../services/api';

const NAV = [
  { id: 'summary', label: 'Simple Health Overview', icon: HeartPulse },
  { id: 'aiMedia', label: 'Photo / Sound AI Check', icon: Camera },
  { id: 'repair', label: 'Guided Help & Cost Info', icon: Wrench },
  { id: 'reports', label: 'Verified Service & Reports', icon: FileDown },
  { id: 'consultation', label: 'Talk to Engineer Live', icon: Video }
];

export default function VehicleOwnerDashboard() {
  const { getParam, setParam, currentUrl } = useListState({ tab: 'summary' });
  const tab = getParam('tab') || 'summary';
  const setTab = (nextTab) => setParam('tab', nextTab);
  const [machines, setMachines] = useState([]);
  const [selectedMachineId, setSelectedMachineId] = useState('');
  const [faults, setFaults] = useState([]);
  const [reports, setReports] = useState([]);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    apiRequest('/machines')
      .then((res) => {
        const list = res.machines || [];
        setMachines(list);
        if (list[0]) {
          setSelectedMachineId(list[0].id);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedMachineId) {
      setFaults([]);
      setReports([]);
      setHistory([]);
      return;
    }
    apiRequest(`/diagnostics/faults?machineId=${selectedMachineId}`).then((f) => setFaults(f.faults || [])).catch(() => setFaults([]));
    apiRequest(`/reports?machineId=${selectedMachineId}`).then((r) => setReports(r.reports || [])).catch(() => setReports([]));
    apiRequest(`/maintenance/machines/${selectedMachineId}/service-history`).then((h) => setHistory(h.serviceHistory || [])).catch(() => setHistory([]));
  }, [selectedMachineId]);

  return (
    <AppShell
      title="Vehicle & Device Owner Health Portal"
      subtitle="Plain-language fault explanations, safe visual checks, verified service history & instant video support from certified engineers"
      heroImage="/assets/images/login-vehicle-owner.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      machines={machines}
    >
      {tab === 'summary' && (
        <div className="space-y-4">
          {machines.length === 0 ? (
            <EmptyState
              title="No records available"
              description="No vehicles or machines are registered under your account yet. Once your organization registers your vehicle, live health status and reports appear here."
            />
          ) : (
            <div className="grid sm:grid-cols-2 gap-4">
              {machines.map((m) => (
                <div
                  key={m.id}
                  onClick={() => setSelectedMachineId(m.id)}
                  className={`gbs-panel p-4 space-y-2 cursor-pointer border ${selectedMachineId === m.id ? 'border-sky-400' : 'border-slate-800'}`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-white font-bold">
                      <Car className="w-5 h-5 text-sky-400" />
                      <span>{m.manufacturer_name} {m.model_name}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 text-xs font-bold">{m.diagnostic_status}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="text-xs text-slate-400 font-mono">VIN: {m.vin_or_serial} • Health Score: {m.health_score ?? 'Not yet scanned'}%</div>
                    <Link
                      to={`/dashboard/machines/${m.id}`}
                      state={{ from: currentUrl }}
                      onClick={(ev) => ev.stopPropagation()}
                      className="gbs-btn-secondary py-1 px-2 text-[11px] shrink-0"
                    >
                      Vehicle Details <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="gbs-panel p-4 space-y-3">
            <h4 className="font-bold text-white text-sm">Plain-Language Explanation of Active Issues</h4>
            {faults.length === 0 ? (
              <EmptyState title="No records available" description="No active fault warnings detected for the selected vehicle." />
            ) : (
              faults.map((f) => (
                <div key={f.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="font-bold text-amber-300">{f.title} ({f.severity})</div>
                    <p className="text-slate-200">{f.simple_explanation}</p>
                  </div>
                  <Link to={`/dashboard/faults/${f.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px] shrink-0">
                    View Fault <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'aiMedia' && <AiMediaDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'repair' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={false} />}

      {tab === 'reports' && (
        <div className="grid lg:grid-cols-2 gap-4 text-xs">
          <div className="gbs-panel p-4 space-y-2">
            <h4 className="font-bold text-white text-sm">Verified Service History ({history.length})</h4>
            {history.length === 0 ? <EmptyState title="No records available" description="No completed service logs recorded yet." /> : history.map((h) => (
              <div key={h.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
                <div className="font-semibold text-white">{h.service_summary}</div>
                <div className="text-emerald-300">Verified Resolved: {String(h.verified_resolved)}</div>
              </div>
            ))}
          </div>
          <div className="gbs-panel p-4 space-y-2">
            <h4 className="font-bold text-white text-sm">Official PDF Reports ({reports.length})</h4>
            {reports.length === 0 ? <EmptyState title="No records available" description="No engineering PDF reports issued yet." /> : reports.map((r) => (
              <div key={r.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-sky-300">{r.report_number}</span>
                <div className="flex items-center gap-2">
                  <Link to={`/dashboard/reports/${r.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2 text-xs">
                    View Details <ArrowRight className="w-3 h-3" />
                  </Link>
                  <button onClick={() => downloadProtectedFile(`/reports/${r.id}/download`, `${r.report_number}.pdf`)} className="gbs-btn-secondary py-1 px-2 text-xs">
                    Download PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={false} />}
    </AppShell>
  );
}
