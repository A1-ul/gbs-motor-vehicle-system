import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Home, Cpu, Wrench, Box, HardHat, Video, ArrowRight, Gauge, Camera, Truck, AlertTriangle, ShieldCheck, MapPin } from 'lucide-react';
import AppShell from '../../components/AppShell';
import { KpiStatGrid, AnalyticsOverviewCard, QuickActionsCard, SystemStatusCard, BottomActivityRow } from '../../components/DashboardOverviewWidgets';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import HeavyDutyPanel from '../../components/HeavyDutyPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import EngineeringExpansionPanel from '../../components/EngineeringExpansionPanel';
import AiMediaDiagnosticsPanel from '../../components/AiMediaDiagnosticsPanel';
import AttendanceClockPanel from '../../components/AttendanceClockPanel';
import CctvSurveillancePanel from '../../components/CctvSurveillancePanel';
import EmptyState from '../../components/EmptyState';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { useDashboardModuleRoute } from '../../hooks/useDashboardModuleRoute';
import { useDashboardContextState } from '../../hooks/useListState';
import { apiRequest } from '../../services/api';
import { connectNamespace } from '../../services/socket';

const NAV = [
  { id: 'home', label: 'Home Overview', icon: Home },
  { id: 'protocols', label: 'OEM Protocols & Signal Bench', icon: Cpu },
  { id: 'engineering', label: 'Knowledge, Wiring & OEM Coverage', icon: Gauge },
  { id: 'aiMedia', label: 'AI Photo & Sound Lab', icon: Camera },
  { id: 'firmware', label: 'Firmware Safety & Verification', icon: Wrench },
  { id: 'heavy', label: 'Heavy-Duty OEM Checks', icon: HardHat },
  { id: 'anatomy', label: '3D Blueprints & Tolerances', icon: Box },
  { id: 'consultation', label: 'Live OEM Video Host', icon: Video },
  { id: 'attendance', label: 'Attendance & Clock-In', icon: MapPin },
  { id: 'cctv', label: 'Workshop CCTV', icon: Video }
];

export default function ManufacturerTechDashboard() {
  const { tab, setTab, homePath, homeTab, currentUrl } = useDashboardModuleRoute({
    basePath: '/dashboard/oem-tech',
    homeTab: 'home',
    navItems: NAV
  });
  const [selectedMachineId, setSelectedMachineId] = useDashboardContextState('oem-tech:selectedMachineId', '');
  const [faults, setFaults] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loadErr, setLoadErr] = useState('');
  const { data: machinesRes } = useLiveQuery(() => apiRequest('/machines'), {
    socketNamespace: '/telemetry',
    socketEvents: ['tenant:machine-registered', 'telemetry:scan-completed', 'telemetry:heavy-safety-alert', 'telemetry:repair-verified'],
    initialData: { machines: [] }
  });
  const machines = machinesRes?.machines || [];

  useEffect(() => {
    if (machines[0] && !selectedMachineId) setSelectedMachineId(machines[0].id);
  }, [machines, selectedMachineId]);

  const loadFaultsAndAlerts = () => {
    setLoadErr('');
    apiRequest('/notifications')
      .then((r) => setNotifications(r.notifications || []))
      .catch((e) => setLoadErr((prev) => prev || e.message || 'Unable to load OEM technical notifications.'));
    if (!selectedMachineId) {
      setFaults([]);
      return;
    }
    apiRequest(`/diagnostics/faults?machineId=${selectedMachineId}`)
      .then((r) => setFaults(r.faults || []))
      .catch((e) => {
        setFaults([]);
        setLoadErr((prev) => prev || e.message || 'Unable to load machine OEM faults.');
      });
  };

  useEffect(() => {
    loadFaultsAndAlerts();
  }, [selectedMachineId]);

  useEffect(() => {
    const sock = connectNamespace('/telemetry', false);
    const refresh = () => loadFaultsAndAlerts();
    sock.on('telemetry:scan-completed', refresh);
    sock.on('telemetry:sensors', refresh);
    sock.on('telemetry:heavy-safety-alert', refresh);
    sock.on('telemetry:repair-verified', refresh);
    sock.on('tenant:machine-registered', refresh);
    return () => {
      sock.off('telemetry:scan-completed', refresh);
      sock.off('telemetry:sensors', refresh);
      sock.off('telemetry:heavy-safety-alert', refresh);
      sock.off('telemetry:repair-verified', refresh);
      sock.off('tenant:machine-registered', refresh);
      sock.disconnect();
    };
  }, [selectedMachineId]);

  const openFaults = faults.filter((f) => f.status !== 'RESOLVED_VERIFIED');
  const verifiedFixes = faults.filter((f) => f.status === 'RESOLVED_VERIFIED');

  return (
    <AppShell
      title="Authorized Manufacturer Technician Console"
      subtitle="Clear OEM protocol bench, firmware voltage safety gates, 3D blueprints & live specialist video support"
      heroImage="/assets/images/login-manufacturer-tech.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      homeTabId={homeTab}
      homePath={homePath}
      machines={machines}
    >
      {loadErr && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{loadErr}</div>}

      {tab === 'home' && (
        <div className="space-y-6">
          <KpiStatGrid
            items={[
              { label: 'OEM-Covered Fleet', value: machines.length, sub: 'Registered Machines', icon: Truck, accent: 'maroon', onClick: () => setTab('protocols') },
              { label: 'Open OEM Faults', value: openFaults.length, sub: 'Active Diagnostics Queue', icon: AlertTriangle, accent: 'gold', onClick: () => setTab('protocols') },
              { label: 'Verified Certs', value: verifiedFixes.length, sub: 'Firmware & Repair Cleared', icon: ShieldCheck, accent: 'maroon', onClick: () => setTab('firmware') },
              { label: 'OEM Alerts', value: notifications.length, sub: 'Live Technical Notices', icon: Cpu, accent: 'gold', onClick: () => setTab('consultation') }
            ]}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5">
              <AnalyticsOverviewCard
                title="OEM Specialist Overview"
                subtitle="Live Telemetry"
                series={[
                  { label: 'Fleet Units', value: machines.length },
                  { label: 'Open Faults', value: openFaults.length },
                  { label: 'Cleared', value: verifiedFixes.length },
                  { label: 'Notices', value: notifications.length }
                ]}
              />
            </div>
            <div className="lg:col-span-4">
              <QuickActionsCard
                title="Quick OEM Actions"
                actions={[
                  { label: 'OEM Protocols', icon: Cpu, onClick: () => setTab('protocols') },
                  { label: 'Firmware Gate', icon: Wrench, onClick: () => setTab('firmware') },
                  { label: 'Wiring & Coverage', icon: Gauge, onClick: () => setTab('engineering') },
                  { label: 'AI Visual Lab', icon: Camera, onClick: () => setTab('aiMedia') },
                  { label: '3D Blueprints', icon: Box, onClick: () => setTab('anatomy') },
                  { label: 'Host OEM Video', icon: Video, onClick: () => setTab('consultation') }
                ]}
              />
            </div>
            <div className="lg:col-span-3">
              <SystemStatusCard />
            </div>
          </div>

          <BottomActivityRow
            activities={faults.slice(0, 5).map((f) => ({
              id: f.id,
              title: `${f.fault_code} — ${f.title}`,
              sub: `Severity: ${f.severity} · Status: ${f.status}`,
              time: f.detected_at ? new Date(f.detected_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
            }))}
            activitiesTo={selectedMachineId ? `/dashboard/machines/${selectedMachineId}` : '/dashboard/notifications'}
            scheduleItems={machines.slice(0, 3).map((m) => ({
              id: m.id,
              title: `${m.manufacturer_name} ${m.model_name}`,
              time: `${m.vin_or_serial} · ${m.diagnostic_status}`
            }))}
            scheduleAction={() => setTab('protocols')}
            notifications={notifications}
            notificationsTo="/dashboard/notifications"
            fromUrl={currentUrl}
          />
        </div>
      )}

      {['protocols', 'firmware', 'heavy', 'anatomy', 'aiMedia'].includes(tab) && machines.length === 0 && (
        <EmptyState
          title="No records available"
          description="No OEM-covered vehicles or heavy machines are registered yet. Once registered, live protocols and firmware verification appear here."
        />
      )}
      {tab !== 'home' && selectedMachineId && (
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
      {tab === 'attendance' && <AttendanceClockPanel />}
      {tab === 'cctv' && <CctvSurveillancePanel machines={machines} />}
    </AppShell>
  );
}
