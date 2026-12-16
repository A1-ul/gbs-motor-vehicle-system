import React, { useEffect, useState } from 'react';
import { Cable, Wrench, Box, Video } from 'lucide-react';
import AppShell from '../../components/AppShell';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import { apiRequest } from '../../services/api';

const NAV = [
  { id: 'cables', label: 'Visual Cable & Auto Scan', icon: Cable },
  { id: 'repair', label: 'AI Guided Repair & Parts', icon: Wrench },
  { id: 'anatomy', label: '3D Reference & Torque', icon: Box },
  { id: 'consultation', label: 'Join Video Engineering Help', icon: Video }
];

export default function MechanicDashboard() {
  const [tab, setTab] = useState('cables');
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
      title="Certified Mechanic Service Bay Dashboard"
      subtitle="Zero-guess visual cable matching, step-by-step repair avoiding unnecessary dismantling, spare parts compatibility & verification"
      heroImage="/assets/images/login-mechanic.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      machines={machines}
    >
      {tab === 'cables' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'repair' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={true} />}
      {tab === 'anatomy' && <Machine3DViewer machineId={selectedMachineId} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={false} />}
    </AppShell>
  );
}
