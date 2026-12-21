import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cpu, Wrench, Box, HardHat, Video, ArrowRight, Gauge, Camera } from 'lucide-react';
import AppShell from '../../components/AppShell';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import HeavyDutyPanel from '../../components/HeavyDutyPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import EngineeringExpansionPanel from '../../components/EngineeringExpansionPanel';
import AiMediaDiagnosticsPanel from '../../components/AiMediaDiagnosticsPanel';
import EmptyState from '../../components/EmptyState';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { useListState } from '../../hooks/useListState';
import { apiRequest } from '../../services/api';

const NAV = [
  { id: 'protocols', label: 'OEM Protocols & Signal Bench', icon: Cpu },
  { id: 'engineering', label: 'Knowledge, Wiring & OEM Coverage', icon: Gauge },
  { id: 'aiMedia', label: 'AI Visual & Audio Lab', icon: Camera },
  { id: 'firmware', label: 'Firmware Safety & Verification', icon: Wrench },
  { id: 'heavy', label: 'Heavy-Duty OEM Expansion', icon: HardHat },
  { id: 'anatomy', label: '3D Blueprints & Tolerances', icon: Box },
  { id: 'consultation', label: 'OEM Video Host', icon: Video }
];

export default function ManufacturerTechDashboard() {
  const { getParam, setParam, currentUrl } = useListState({ tab: 'protocols' });
  const tab = getParam('tab') || 'protocols';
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
      title="Authorized Manufacturer Technician Console"
      subtitle="Licensed OEM protocol expansion, safety-interlocked active ECU testing, firmware voltage gating & complex assembly certification"
      heroImage="/assets/images/login-manufacturer-tech.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      machines={machines}
    >
      {machines.length === 0 && (
        <EmptyState
          title="No records available"
          description="No OEM-covered vehicles or heavy machines are registered yet. Once registered, live protocols and firmware verification appear here."
        />
      )}
      {selectedMachineId && (
        <div className="flex justify-end">
          <Link to={`/dashboard/machines/${selectedMachineId}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1.5 px-3 text-xs">
            Open Selected Machine Details Page <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}
      {tab === 'protocols' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'engineering' && <EngineeringExpansionPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'aiMedia' && <AiMediaDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'firmware' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={true} />}
      {tab === 'heavy' && <HeavyDutyPanel machineId={selectedMachineId} />}
      {tab === 'anatomy' && <Machine3DViewer machineId={selectedMachineId} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={true} />}
    </AppShell>
  );
}
