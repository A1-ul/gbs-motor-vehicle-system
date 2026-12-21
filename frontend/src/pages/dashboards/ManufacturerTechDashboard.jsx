import React, { useEffect, useState } from 'react';
import { Cpu, Wrench, Box, HardHat, Video } from 'lucide-react';
import AppShell from '../../components/AppShell';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import HeavyDutyPanel from '../../components/HeavyDutyPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import EmptyState from '../../components/EmptyState';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { apiRequest } from '../../services/api';

const NAV = [
  { id: 'protocols', label: 'OEM Protocols & Signal Bench', icon: Cpu },
  { id: 'firmware', label: 'Firmware Safety & Verification', icon: Wrench },
  { id: 'heavy', label: 'Heavy-Duty OEM Expansion', icon: HardHat },
  { id: 'anatomy', label: '3D Blueprints & Tolerances', icon: Box },
  { id: 'consultation', label: 'OEM Video Host', icon: Video }
];

export default function ManufacturerTechDashboard() {
  const [tab, setTab] = useState('protocols');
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
      {tab === 'protocols' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'firmware' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={true} />}
      {tab === 'heavy' && <HeavyDutyPanel machineId={selectedMachineId} />}
      {tab === 'anatomy' && <Machine3DViewer machineId={selectedMachineId} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={true} />}
    </AppShell>
  );
}
