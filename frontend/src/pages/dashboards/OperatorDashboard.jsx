import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldAlert, Cable, HardHat, Video, ArrowRight, Camera } from 'lucide-react';
import AppShell from '../../components/AppShell';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import HeavyDutyPanel from '../../components/HeavyDutyPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import AiMediaDiagnosticsPanel from '../../components/AiMediaDiagnosticsPanel';
import EmptyState from '../../components/EmptyState';
import { useListState } from '../../hooks/useListState';
import { apiRequest } from '../../services/api';

const NAV = [
  { id: 'safety', label: 'Safety Status & Alerts', icon: ShieldAlert },
  { id: 'diagnostics', label: 'Cable Guide & Field Scan', icon: Cable },
  { id: 'aiMedia', label: 'Photo / Sound AI Check', icon: Camera },
  { id: 'heavy', label: 'Pre-Operation Heavy Check', icon: HardHat },
  { id: 'consultation', label: 'Emergency Video Support', icon: Video }
];

export default function OperatorDashboard() {
  const { getParam, setParam, currentUrl } = useListState({ tab: 'safety' });
  const tab = getParam('tab') || 'safety';
  const setTab = (nextTab) => setParam('tab', nextTab);
  const [machines, setMachines] = useState([]);
  const [selectedMachineId, setSelectedMachineId] = useState('');
  const [faults, setFaults] = useState([]);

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
      return;
    }
    apiRequest(`/diagnostics/faults?machineId=${selectedMachineId}`)
      .then((f) => setFaults(f.faults || []))
      .catch(() => setFaults([]));
  }, [selectedMachineId]);

  const criticalFaults = faults.filter((f) => f.severity === 'CRITICAL' && f.status !== 'RESOLVED_VERIFIED');

  return (
    <AppShell
      title="Driver & Heavy Equipment Operator Station"
      subtitle="Clear operational hazard alerts, hydraulic lockout advisories & unrestricted access to diagnostic troubleshooting tools"
      heroImage="/assets/images/login-operator.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      machines={machines}
    >
      {tab === 'safety' && (
        <div className="space-y-4">
          {criticalFaults.length > 0 && (
            <div className="p-4 rounded-xl bg-red-600/20 border-2 border-red-500 text-red-100 space-y-2">
              <div className="flex items-center gap-2 font-extrabold text-sm">
                <ShieldAlert className="w-5 h-5 text-red-400" />
                <span>IMMEDIATE SAFETY STOP ADVISORY ({criticalFaults.length} CRITICAL FAULT ACTIVE)</span>
              </div>
              {criticalFaults.map((f) => (
                <div key={f.id} className="text-xs bg-red-950/50 p-2.5 rounded border border-red-500/40 flex flex-wrap items-center justify-between gap-2">
                  <span><strong>{f.fault_code} — {f.title}:</strong> {f.simple_explanation}</span>
                  <Link to={`/dashboard/faults/${f.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2 text-[11px] shrink-0">
                    View Fault <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              ))}
            </div>
          )}

          <div className="gbs-panel p-4 space-y-3 text-xs">
            <h4 className="font-bold text-white text-sm">Assigned Fleet &amp; Equipment ({machines.length})</h4>
            {machines.length === 0 ? (
              <EmptyState
                title="No records available"
                description="No vehicles or heavy equipment are registered in your organization yet."
              />
            ) : (
              machines.map((m) => (
                <div
                  key={m.id}
                  onClick={() => setSelectedMachineId(m.id)}
                  className={`p-3 rounded-lg border cursor-pointer flex items-center justify-between ${
                    selectedMachineId === m.id ? 'bg-sky-500/15 border-sky-400' : 'bg-slate-950/70 border-slate-800'
                  }`}
                >
                  <div>
                    <div className="font-bold text-white">{m.manufacturer_name} {m.model_name} ({m.production_year})</div>
                    <div className="text-slate-400 font-mono">{m.vin_or_serial}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded bg-slate-800 text-amber-300 font-bold">{m.diagnostic_status}</span>
                    <Link
                      to={`/dashboard/machines/${m.id}`}
                      state={{ from: currentUrl }}
                      onClick={(ev) => ev.stopPropagation()}
                      className="gbs-btn-secondary py-1 px-2.5 text-[11px]"
                    >
                      View Details <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'diagnostics' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'aiMedia' && <AiMediaDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'heavy' && <HeavyDutyPanel machineId={selectedMachineId} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={false} />}
    </AppShell>
  );
}
