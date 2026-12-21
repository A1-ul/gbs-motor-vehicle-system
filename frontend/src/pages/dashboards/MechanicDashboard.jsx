import React, { useEffect, useState } from 'react';
import { Cable, Wrench, Box, Video } from 'lucide-react';
import AppShell from '../../components/AppShell';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import EmptyState from '../../components/EmptyState';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { apiRequest } from '../../services/api';

const NAV = [
  { id: 'cables', label: 'Visual Cable & Auto Scan', icon: Cable },
  { id: 'repair', label: 'AI Guided Repair & Parts', icon: Wrench },
  { id: 'anatomy', label: '3D Reference & Torque', icon: Box },
  { id: 'consultation', label: 'Join Video Engineering Help', icon: Video }
];

export default function MechanicDashboard() {
  const [tab, setTab] = useState('cables');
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
      title="Certified Mechanic Service Bay Dashboard"
      subtitle="Zero-guess visual cable matching, step-by-step repair avoiding unnecessary dismantling, spare parts compatibility & verification"
      heroImage="/assets/images/login-mechanic.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      machines={machines}
    >
      {machines.length === 0 && (
        <EmptyState
          title="No records available"
          description="No vehicles or machines registered in your organization yet. Once registered, assigned repairs and cable guides appear here automatically."
        />
      )}
      {tab === 'cables' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'repair' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={true} />}
      {tab === 'anatomy' && <Machine3DViewer machineId={selectedMachineId} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={false} />}
    </AppShell>
  );
}
