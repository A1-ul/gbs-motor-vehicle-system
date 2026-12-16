import React, { useEffect, useState } from 'react';
import { Cpu, Wrench, Box, HardHat, Video } from 'lucide-react';
import AppShell from '../../components/AppShell';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import HeavyDutyPanel from '../../components/HeavyDutyPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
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
      title="Authorized Manufacturer Technician Console"
      subtitle="Licensed OEM protocol expansion, safety-interlocked active ECU testing, firmware voltage gating & complex assembly certification"
      heroImage="/assets/images/login-manufacturer-tech.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      machines={machines}
    >
      {tab === 'protocols' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'firmware' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={true} />}
      {tab === 'heavy' && <HeavyDutyPanel machineId={selectedMachineId} />}
      {tab === 'anatomy' && <Machine3DViewer machineId={selectedMachineId} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={true} />}
    </AppShell>
  );
}
