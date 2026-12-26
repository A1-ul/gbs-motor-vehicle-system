import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Home, ShieldAlert, Cable, HardHat, Video, ArrowRight, Camera, Truck, ShieldCheck, MapPin } from 'lucide-react';
import AppShell from '../../components/AppShell';
import { KpiStatGrid, AnalyticsOverviewCard, QuickActionsCard, SystemStatusCard, BottomActivityRow } from '../../components/DashboardOverviewWidgets';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import HeavyDutyPanel from '../../components/HeavyDutyPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import AiMediaDiagnosticsPanel from '../../components/AiMediaDiagnosticsPanel';
import AttendanceClockPanel from '../../components/AttendanceClockPanel';
import CctvSurveillancePanel from '../../components/CctvSurveillancePanel';
import EmptyState from '../../components/EmptyState';
import { useDashboardModuleRoute } from '../../hooks/useDashboardModuleRoute';
import { useDashboardContextState } from '../../hooks/useListState';
import { apiRequest } from '../../services/api';
import { connectNamespace } from '../../services/socket';

const NAV = [
  { id: 'safety', label: 'Home & Safety Status', icon: Home },
  { id: 'diagnostics', label: 'Cable Guide & Field Scan', icon: Cable },
  { id: 'aiMedia', label: 'Photo / Sound AI Check', icon: Camera },
  { id: 'heavy', label: 'Pre-Operation Heavy Check', icon: HardHat },
  { id: 'consultation', label: 'Emergency Video Help', icon: Video },
  { id: 'attendance', label: 'Attendance & Clock-In', icon: MapPin },
  { id: 'cctv', label: 'Workshop CCTV', icon: Video }
];

export default function OperatorDashboard() {
  const { tab, setTab, homePath, homeTab, currentUrl } = useDashboardModuleRoute({
    basePath: '/dashboard/operator',
    homeTab: 'safety',
    navItems: NAV
  });
  const [machines, setMachines] = useState([]);
  const [selectedMachineId, setSelectedMachineId] = useDashboardContextState('operator:selectedMachineId', '');
  const [faults, setFaults] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loadErr, setLoadErr] = useState('');

  const loadMachinesAndAlerts = () => {
    setLoadErr('');
    apiRequest('/machines')
      .then((res) => {
        const list = res.machines || [];
        setMachines(list);
        if (list[0] && !selectedMachineId) {
          setSelectedMachineId(list[0].id);
        }
      })
      .catch((e) => setLoadErr((prev) => prev || e.message || 'Unable to load assigned equipment list.'));
    apiRequest('/notifications')
      .then((r) => setNotifications(r.notifications || []))
      .catch((e) => setLoadErr((prev) => prev || e.message || 'Unable to load operator notifications.'));
  };

  const loadSelectedFaults = () => {
    if (!selectedMachineId) {
      setFaults([]);
      return;
    }
    apiRequest(`/diagnostics/faults?machineId=${selectedMachineId}`)
      .then((f) => setFaults(f.faults || []))
      .catch((e) => {
        setFaults([]);
        setLoadErr((prev) => prev || e.message || 'Unable to verify machine safety faults.');
      });
  };

  useEffect(() => {
    loadMachinesAndAlerts();
  }, []);

  useEffect(() => {
    loadSelectedFaults();
  }, [selectedMachineId]);

  useEffect(() => {
    const sock = connectNamespace('/telemetry', false);
    const refresh = () => {
      loadMachinesAndAlerts();
      loadSelectedFaults();
    };
    sock.on('tenant:machine-registered', refresh);
    sock.on('telemetry:scan-completed', refresh);
    sock.on('telemetry:sensors', refresh);
    sock.on('telemetry:repair-verified', refresh);
    sock.on('telemetry:heavy-safety-alert', refresh);
    return () => {
      sock.off('tenant:machine-registered', refresh);
      sock.off('telemetry:scan-completed', refresh);
      sock.off('telemetry:sensors', refresh);
      sock.off('telemetry:repair-verified', refresh);
      sock.off('telemetry:heavy-safety-alert', refresh);
      sock.disconnect();
    };
  }, [selectedMachineId]);

  const criticalFaults = faults.filter((f) => f.severity === 'CRITICAL' && f.status !== 'RESOLVED_VERIFIED');
  const openFaults = faults.filter((f) => f.status !== 'RESOLVED_VERIFIED');

  return (
    <AppShell
      title="Driver & Equipment Operator Station"
      subtitle="Simple safety warnings, pre-operation equipment checks & instant help from engineers"
      heroImage="/assets/images/login-operator.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      homeTabId={homeTab}
      homePath={homePath}
      machines={machines}
    >
      {loadErr && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>Safety telemetry warning: {loadErr}</span>
          <button
            type="button"
            onClick={() => { loadMachinesAndAlerts(); loadSelectedFaults(); }}
            className="gbs-btn-secondary py-1 px-2.5 text-[11px]"
          >
            Retry
          </button>
        </div>
      )}

      {tab === 'safety' && (
        <div className="space-y-6">
          <KpiStatGrid
            items={[
              { label: 'Assigned Equipment', value: machines.length, sub: 'Vehicles & Heavy Machines', icon: Truck, accent: 'maroon', onClick: () => setTab('diagnostics') },
              { label: 'Critical Stop Alerts', value: loadErr ? 'ERR' : criticalFaults.length, sub: loadErr ? 'Safety Telemetry Unreachable' : (criticalFaults.length > 0 ? 'Stop & Inspect Immediately' : 'No Critical Stop Alerts'), icon: ShieldAlert, accent: 'gold', onClick: () => setTab('heavy') },
              { label: 'Open Warnings', value: loadErr ? 'ERR' : openFaults.length, sub: loadErr ? 'Safety Telemetry Unreachable' : 'Active Equipment Notices', icon: HardHat, accent: 'maroon', onClick: () => setTab('heavy') },
              { label: 'Operator Status', value: loadErr ? 'CHECK ERR' : (criticalFaults.length === 0 ? 'CLEAR' : 'HOLD'), sub: loadErr ? 'Verify connection before operating' : 'Live Safety Evaluation', icon: ShieldCheck, accent: 'gold', onClick: () => setTab('diagnostics') }
            ]}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5">
              <AnalyticsOverviewCard
                title="Safety & Equipment Readiness"
                subtitle="Live Fleet Check"
                series={[
                  { label: 'Assigned Units', value: machines.length },
                  { label: 'Critical Alerts', value: criticalFaults.length },
                  { label: 'Total Open', value: openFaults.length },
                  { label: 'Notifications', value: notifications.length }
                ]}
              />
            </div>
            <div className="lg:col-span-4">
              <QuickActionsCard
                title="Quick Operator Actions"
                actions={[
                  { label: 'Run Field Scan', icon: Cable, onClick: () => setTab('diagnostics') },
                  { label: 'Photo/Sound Check', icon: Camera, onClick: () => setTab('aiMedia') },
                  { label: 'Pre-Op Check', icon: HardHat, onClick: () => setTab('heavy') },
                  { label: 'Call Engineer', icon: Video, onClick: () => setTab('consultation') },
                  { label: 'Operating Guide', icon: ShieldCheck, to: '/dashboard/guides', state: { from: currentUrl } },
                  { label: 'All Notices', icon: ShieldAlert, to: '/dashboard/notifications', state: { from: currentUrl } }
                ]}
              />
            </div>
            <div className="lg:col-span-3">
              <SystemStatusCard />
            </div>
          </div>

          {criticalFaults.length > 0 && (
            <div className="p-4 rounded-xl bg-red-600/15 border-2 border-red-600 space-y-2">
              <div className="flex items-center gap-2 font-extrabold text-sm text-red-700 dark:text-red-300">
                <ShieldAlert className="w-5 h-5" />
                <span>IMMEDIATE SAFETY STOP ADVISORY ({criticalFaults.length} CRITICAL FAULT ACTIVE)</span>
              </div>
              {criticalFaults.map((f) => (
                <div key={f.id} className="text-xs p-2.5 rounded border border-red-500/40 bg-red-950/20 flex flex-wrap items-center justify-between gap-2">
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
                    selectedMachineId === m.id ? 'bg-[#D49A2A]/15 border-[#D49A2A]' : 'bg-slate-950/70 border-slate-800'
                  }`}
                >
                  <div>
                    <div className="font-bold text-white">{m.manufacturer_name} {m.model_name} ({m.production_year})</div>
                    <div className="text-slate-400 font-mono">
                      {m.vin_or_serial}{m.registration_plate ? ` • Plate: ${m.registration_plate}` : ''}
                    </div>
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

          <BottomActivityRow
            activities={faults.slice(0, 5).map((f) => ({
              id: f.id,
              title: `${f.fault_code} — ${f.title}`,
              sub: f.simple_explanation || f.status,
              time: f.severity
            }))}
            activitiesTo={selectedMachineId ? `/dashboard/machines/${selectedMachineId}` : '/dashboard/notifications'}
            scheduleItems={machines.slice(0, 3).map((m) => ({
              id: m.id,
              title: `Pre-Op Inspection: ${m.manufacturer_name} ${m.model_name}`,
              time: m.diagnostic_status
            }))}
            scheduleAction={() => setTab('heavy')}
            notifications={notifications}
            notificationsTo="/dashboard/notifications"
            fromUrl={currentUrl}
          />
        </div>
      )}

      {['heavy', 'consultation'].includes(tab) && machines.length > 0 && (
        <div className="gbs-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
            <span className="font-bold text-white shrink-0">Active Equipment:</span>
            <select
              aria-label="Select Active Operator Equipment"
              value={selectedMachineId}
              onChange={(e) => setSelectedMachineId(e.target.value)}
              className="gbs-input max-w-md py-1.5 text-xs"
            >
              {machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.manufacturer_name} {m.model_name} ({m.production_year}) — {m.vin_or_serial}{m.registration_plate ? ` [${m.registration_plate}]` : ''}
                </option>
              ))}
            </select>
          </div>
          {selectedMachineId && (
            <Link to={`/dashboard/machines/${selectedMachineId}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1.5 px-3 text-xs shrink-0">
              Open Equipment Details <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>
      )}

      {tab === 'diagnostics' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'aiMedia' && <AiMediaDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'heavy' && <HeavyDutyPanel machineId={selectedMachineId} />}
      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={false} />}
      {tab === 'attendance' && <AttendanceClockPanel />}
      {tab === 'cctv' && <CctvSurveillancePanel machines={machines} />}
    </AppShell>
  );
}
