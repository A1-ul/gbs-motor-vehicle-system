import React, { useEffect, useState } from 'react';
import { Activity, HardHat, Box, Wrench, Video } from 'lucide-react';
import AppShell from '../../components/AppShell';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import HeavyDutyPanel from '../../components/HeavyDutyPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import { apiRequest } from '../../services/api';

const NAV = [
  { id: 'diagnostics', label: 'Deep Diagnostics & Cables', icon: Activity },
  { id: 'heavy', label: 'Heavy-Duty 15-Pt & Hydraulics', icon: HardHat },
  { id: 'anatomy', label: '3D Exploded Digital Twin', icon: Box },
  { id: 'repair', label: 'Repair, Verify & PDF Reports', icon: Wrench },
  { id: 'consultation', label: 'Live Video Mesh Host', icon: Video }
];

export default function EngineerDashboard() {
  const [tab, setTab] = useState('diagnostics');
  const [machines, setMachines] = useState([]);
  const [selectedMachineId, setSelectedMachineId] = useState('');

  useEffect(() => {
    apiRequest('/machines')
      .then((res) => {
        const list = res.machines || [];
        setMachines(list);
        if (list[0]) setSelectedMachineId(list[0].id);
      })
      .catch(() => {});
  }, []);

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
      {tab === 'diagnostics' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'heavy' && <HeavyDutyPanel machineId={selectedMachineId} />}
      {tab === 'anatomy' && <Machine3DViewer machineId={selectedMachineId} />}
      {tab === 'repair' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={true} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={true} />}
    </AppShell>
  );
}
