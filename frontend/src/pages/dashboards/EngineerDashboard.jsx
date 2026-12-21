import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, HardHat, Box, Wrench, Video, ArrowRight, Gauge, Truck, Camera } from 'lucide-react';
import AppShell from '../../components/AppShell';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import HeavyDutyPanel from '../../components/HeavyDutyPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import EngineeringExpansionPanel from '../../components/EngineeringExpansionPanel';
import FleetHistoryPanel from '../../components/FleetHistoryPanel';
import AiMediaDiagnosticsPanel from '../../components/AiMediaDiagnosticsPanel';
import EmptyState from '../../components/EmptyState';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { useListState } from '../../hooks/useListState';
import { apiRequest } from '../../services/api';

const NAV = [
  { id: 'diagnostics', label: 'Deep Diagnostics & Cables', icon: Activity },
  { id: 'engineering', label: 'Physical Tests, Instruments & Knowledge', icon: Gauge },
  { id: 'aiMedia', label: 'AI Visual & Audio Lab', icon: Camera },
  { id: 'fleetHistory', label: 'Fleet History Centre', icon: Truck },
  { id: 'heavy', label: 'Heavy-Duty 15-Pt & Hydraulics', icon: HardHat },
  { id: 'anatomy', label: '3D Exploded Digital Twin', icon: Box },
  { id: 'repair', label: 'Repair, Verify & PDF Reports', icon: Wrench },
  { id: 'consultation', label: 'Live Video Mesh Host', icon: Video }
];

export default function EngineerDashboard() {
  const { getParam, setParam, currentUrl } = useListState({ tab: 'diagnostics' });
  const tab = getParam('tab') || 'diagnostics';
  const setTab = (nextTab) => setParam('tab', nextTab);
  const [selectedMachineId, setSelectedMachineId] = useState('');
  const { data: machinesRes } = useLiveQuery(() => apiRequest('/machines'), {
    socketNamespace: '/telemetry',
    socketEvents: ['tenant:machine-registered', 'telemetry:repair-verified'],
    initialData: { machines: [] }
  });
  const machines = machinesRes?.machines || [];

  useEffect(() => {
    if (machines[0] && !selectedMachineId) setSelectedMachineId(machines[0].id);
  }, [machines, selectedMachineId]);

  return (
    <AppShell
      title="Professional Engineering Diagnostic Workbench"
      subtitle="Full unrestricted ECU/motherboard analysis, 15-pt CAT excavator intelligence, 3D MAAIE inspection, repair certification & WebRTC consultation hosting"
      heroImage="/assets/images/login-engineer.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      machines={machines}
    >
      {machines.length === 0 && (
        <EmptyState
          title="No records available"
          description="No vehicles or heavy machines are registered in your organization yet. Once your Organization Administrator registers a machine, live diagnostics appear here automatically."
        />
      )}
      {selectedMachineId && (
        <div className="flex justify-end">
          <Link to={`/dashboard/machines/${selectedMachineId}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1.5 px-3 text-xs">
            Open Selected Machine Details Page <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}
      {tab === 'diagnostics' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'engineering' && <EngineeringExpansionPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'aiMedia' && <AiMediaDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'fleetHistory' && <FleetHistoryPanel />}
      {tab === 'heavy' && <HeavyDutyPanel machineId={selectedMachineId} />}
      {tab === 'anatomy' && <Machine3DViewer machineId={selectedMachineId} />}
      {tab === 'repair' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={true} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={true} />}
    </AppShell>
  );
}
