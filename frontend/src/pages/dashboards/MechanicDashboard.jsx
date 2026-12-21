import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cable, Wrench, Box, Video, ArrowRight, Gauge, Camera } from 'lucide-react';
import AppShell from '../../components/AppShell';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import EngineeringExpansionPanel from '../../components/EngineeringExpansionPanel';
import AiMediaDiagnosticsPanel from '../../components/AiMediaDiagnosticsPanel';
import EmptyState from '../../components/EmptyState';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { useListState } from '../../hooks/useListState';
import { apiRequest } from '../../services/api';

const NAV = [
  { id: 'cables', label: 'Visual Cable & Auto Scan', icon: Cable },
  { id: 'engineering', label: 'Physical Tests, Instruments & Wiring', icon: Gauge },
  { id: 'aiMedia', label: 'AI Visual & Audio Check', icon: Camera },
  { id: 'repair', label: 'AI Guided Repair & Parts', icon: Wrench },
  { id: 'anatomy', label: '3D Reference & Torque', icon: Box },
  { id: 'consultation', label: 'Join Video Engineering Help', icon: Video }
];

export default function MechanicDashboard() {
  const { getParam, setParam, currentUrl } = useListState({ tab: 'cables' });
  const tab = getParam('tab') || 'cables';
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
      {selectedMachineId && (
        <div className="flex justify-end">
          <Link to={`/dashboard/machines/${selectedMachineId}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1.5 px-3 text-xs">
            Open Selected Machine Details Page <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}
      {tab === 'cables' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'engineering' && <EngineeringExpansionPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'aiMedia' && <AiMediaDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'repair' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={true} />}
      {tab === 'anatomy' && <Machine3DViewer machineId={selectedMachineId} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={false} />}
    </AppShell>
  );
}
