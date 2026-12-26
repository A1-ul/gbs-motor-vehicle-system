import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Home, Car, HeartPulse, FileDown, Video, Wrench, ArrowRight, Camera, ShieldCheck, AlertTriangle, CreditCard } from 'lucide-react';
import AppShell from '../../components/AppShell';
import { KpiStatGrid, AnalyticsOverviewCard, QuickActionsCard, SystemStatusCard, BottomActivityRow } from '../../components/DashboardOverviewWidgets';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import ConsultationMeshPanel from '../../components/ConsultationMeshPanel';
import AiMediaDiagnosticsPanel from '../../components/AiMediaDiagnosticsPanel';
import PaymentCommandHubPanel from '../../components/PaymentCommandHubPanel';
import EmptyState from '../../components/EmptyState';
import { useDashboardModuleRoute } from '../../hooks/useDashboardModuleRoute';
import { useDashboardContextState } from '../../hooks/useListState';
import { apiRequest, downloadProtectedFile } from '../../services/api';
import { connectNamespace } from '../../services/socket';

const NAV = [
  { id: 'summary', label: 'Home & Vehicle Health', icon: Home },
  { id: 'aiMedia', label: 'Photo / Sound AI Check', icon: Camera },
  { id: 'repair', label: 'Simple Repair & Cost Guide', icon: Wrench },
  { id: 'reports', label: 'Service History & PDF Reports', icon: FileDown },
  { id: 'payments', label: 'Payments & Receipts', icon: CreditCard },
  { id: 'consultation', label: 'Talk to Certified Engineer', icon: Video }
];

export default function VehicleOwnerDashboard() {
  const { tab, setTab, homePath, homeTab, currentUrl } = useDashboardModuleRoute({
    basePath: '/dashboard/owner',
    homeTab: 'summary',
    navItems: NAV
  });
  const [machines, setMachines] = useState([]);
  const [selectedMachineId, setSelectedMachineId] = useDashboardContextState('owner:selectedMachineId', '');
  const [faults, setFaults] = useState([]);
  const [reports, setReports] = useState([]);
  const [history, setHistory] = useState([]);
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
      .catch((e) => setLoadErr((prev) => prev || e.message || 'Unable to load your registered vehicles.'));
    apiRequest('/notifications')
      .then((r) => setNotifications(r.notifications || []))
      .catch((e) => setLoadErr((prev) => prev || e.message || 'Unable to load notifications.'));
  };

  const loadSelectedVehicleRecords = () => {
    if (!selectedMachineId) {
      setFaults([]);
      setReports([]);
      setHistory([]);
      return;
    }
    apiRequest(`/diagnostics/faults?machineId=${selectedMachineId}`)
      .then((f) => setFaults(f.faults || []))
      .catch((e) => {
        setFaults([]);
        setLoadErr((prev) => prev || e.message || 'Unable to load vehicle fault alerts.');
      });
    apiRequest(`/reports?machineId=${selectedMachineId}`)
      .then((r) => setReports(r.reports || []))
      .catch((e) => {
        setReports([]);
        setLoadErr((prev) => prev || e.message || 'Unable to load PDF engineering reports.');
      });
    apiRequest(`/maintenance/machines/${selectedMachineId}/service-history`)
      .then((h) => setHistory(h.serviceHistory || []))
      .catch((e) => {
        setHistory([]);
        setLoadErr((prev) => prev || e.message || 'Unable to load verified service history.');
      });
  };

  useEffect(() => {
    loadMachinesAndAlerts();
  }, []);

  useEffect(() => {
    loadSelectedVehicleRecords();
  }, [selectedMachineId]);

  useEffect(() => {
    const sock = connectNamespace('/telemetry', false);
    const refresh = () => {
      loadMachinesAndAlerts();
      loadSelectedVehicleRecords();
    };
    sock.on('tenant:machine-registered', refresh);
    sock.on('telemetry:scan-completed', refresh);
    sock.on('telemetry:heavy-safety-alert', refresh);
    sock.on('telemetry:repair-verified', refresh);
    sock.on('billing:payment-successful', refresh);
    return () => {
      sock.off('tenant:machine-registered', refresh);
      sock.off('telemetry:scan-completed', refresh);
      sock.off('telemetry:heavy-safety-alert', refresh);
      sock.off('telemetry:repair-verified', refresh);
      sock.off('billing:payment-successful', refresh);
      sock.disconnect();
    };
  }, [selectedMachineId]);

  const activeIssues = faults.filter((f) => f.status !== 'RESOLVED_VERIFIED');

  return (
    <AppShell
      title="Vehicle & Device Owner Health Portal"
      subtitle="Clear plain-English health summary, verified service history, PDF reports & live engineer help"
      heroImage="/assets/images/login-vehicle-owner.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      homeTabId={homeTab}
      homePath={homePath}
      machines={machines}
    >
      {loadErr && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>{loadErr}</span>
          <button
            type="button"
            onClick={() => { loadMachinesAndAlerts(); loadSelectedVehicleRecords(); }}
            className="gbs-btn-secondary py-1 px-2.5 text-[11px]"
          >
            Retry
          </button>
        </div>
      )}

      {tab === 'summary' && (
        <div className="space-y-6">
          <KpiStatGrid
            items={[
              { label: 'My Vehicles', value: machines.length, sub: 'Registered under your account', icon: Car, accent: 'maroon', onClick: () => setTab('summary') },
              { label: 'Active Warnings', value: loadErr ? 'ERR' : activeIssues.length, sub: loadErr ? 'Unable to verify vehicle alerts' : (activeIssues.length === 0 ? 'All Clear' : 'Plain-English Guide Below'), icon: AlertTriangle, accent: 'gold', onClick: () => setTab('repair') },
              { label: 'Certified Reports', value: reports.length, sub: 'Ready to Download', icon: FileDown, accent: 'maroon', onClick: () => setTab('reports') },
              { label: 'Service Visits', value: history.length, sub: 'Verified Workshop History', icon: ShieldCheck, accent: 'gold', onClick: () => setTab('reports') }
            ]}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5">
              <AnalyticsOverviewCard
                title="Vehicle Care Summary"
                subtitle="Live Records"
                series={[
                  { label: 'My Vehicles', value: machines.length },
                  { label: 'Open Alerts', value: activeIssues.length },
                  { label: 'PDF Reports', value: reports.length },
                  { label: 'Service Logs', value: history.length }
                ]}
              />
            </div>
            <div className="lg:col-span-4">
              <QuickActionsCard
                title="Quick Owner Actions"
                actions={[
                  { label: 'Photo / Sound Check', icon: Camera, onClick: () => setTab('aiMedia') },
                  { label: 'Cost & Repair Info', icon: Wrench, onClick: () => setTab('repair') },
                  { label: 'Download Reports', icon: FileDown, onClick: () => setTab('reports') },
                  { label: 'Pay Service Bill', icon: CreditCard, onClick: () => setTab('payments') },
                  { label: 'Talk to Engineer', icon: Video, onClick: () => setTab('consultation') },
                  { label: 'Owner Guide', icon: HeartPulse, to: '/dashboard/guides', state: { from: currentUrl } }
                ]}
              />
            </div>
            <div className="lg:col-span-3">
              <SystemStatusCard />
            </div>
          </div>

          {machines.length === 0 ? (
            <EmptyState
              title="No records available"
              description="No vehicles or machines are registered under your account yet. Once your organization registers your vehicle, live health status and reports appear here."
            />
          ) : (
            <div className="grid sm:grid-cols-2 gap-4">
              {machines.map((m) => (
                <div
                  key={m.id}
                  onClick={() => setSelectedMachineId(m.id)}
                  className={`gbs-panel p-4 space-y-2 cursor-pointer border ${selectedMachineId === m.id ? 'border-[#D49A2A]' : 'border-slate-800'}`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-white font-bold">
                      <Car className="w-5 h-5 text-sky-400" />
                      <span>{m.manufacturer_name} {m.model_name}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 text-xs font-bold">{m.diagnostic_status}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="text-xs text-slate-400 font-mono">
                      VIN: {m.vin_or_serial}{m.registration_plate ? ` • Plate: ${m.registration_plate}` : ''} • Health Score: {m.health_score != null ? `${m.health_score}%` : 'Not yet scanned'}
                    </div>
                    <Link
                      to={`/dashboard/machines/${m.id}`}
                      state={{ from: currentUrl }}
                      onClick={(ev) => ev.stopPropagation()}
                      className="gbs-btn-secondary py-1 px-2 text-[11px] shrink-0"
                    >
                      Vehicle Details <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="gbs-panel p-4 space-y-3">
            <h4 className="font-bold text-white text-sm">
              Plain-Language Explanation of Active Issues ({activeIssues.length})
            </h4>
            {activeIssues.length === 0 ? (
              <EmptyState title="No records available" description="No active fault warnings detected for the selected vehicle." />
            ) : (
              activeIssues.map((f) => (
                <div key={f.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="font-bold text-amber-300">{f.title} ({f.severity})</div>
                    <p className="text-slate-200">{f.simple_explanation}</p>
                  </div>
                  <Link to={`/dashboard/faults/${f.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px] shrink-0">
                    View Fault <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              ))
            )}
          </div>

          <BottomActivityRow
            activities={history.slice(0, 5).map((h) => ({
              id: h.id,
              title: h.service_summary,
              sub: h.verified_resolved ? 'Verified Resolved' : 'Recorded Service Entry',
              time: ''
            }))}
            activitiesTo={selectedMachineId ? `/dashboard/machines/${selectedMachineId}` : '/dashboard/notifications'}
            scheduleItems={reports.slice(0, 3).map((r) => ({
              id: r.id,
              title: `Certified Report ${r.report_number}`,
              time: 'Available in Service History & Reports'
            }))}
            scheduleAction={() => setTab('reports')}
            notifications={notifications}
            notificationsTo="/dashboard/notifications"
            fromUrl={currentUrl}
          />
        </div>
      )}

      {['repair', 'reports', 'payments', 'consultation'].includes(tab) && machines.length > 0 && (
        <div className="gbs-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
            <span className="font-bold text-white shrink-0">Active Vehicle:</span>
            <select
              aria-label="Select Active Owner Vehicle"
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
              Vehicle Details <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>
      )}

      {tab === 'aiMedia' && <AiMediaDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'repair' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={false} />}

      {tab === 'reports' && (
        <div className="space-y-6">
          <div className="grid lg:grid-cols-2 gap-4 text-xs">
            <div className="gbs-panel p-4 space-y-2">
              <h4 className="font-bold text-white text-sm">Verified Service History ({history.length})</h4>
              {history.length === 0 ? <EmptyState title="No records available" description="No completed service logs recorded yet." /> : history.map((h) => (
                <div key={h.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800">
                  <div className="font-semibold text-white">{h.service_summary}</div>
                  <div className="text-emerald-300">Verified Resolved: {String(h.verified_resolved)}</div>
                </div>
              ))}
            </div>
            <div className="gbs-panel p-4 space-y-2">
              <h4 className="font-bold text-white text-sm">Official PDF Reports ({reports.length})</h4>
              {reports.length === 0 ? <EmptyState title="No records available" description="No engineering PDF reports issued yet." /> : reports.map((r) => (
                <div key={r.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sky-300">{r.report_number}</span>
                  <div className="flex items-center gap-2">
                    <Link to={`/dashboard/reports/${r.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2 text-xs">
                      View Details <ArrowRight className="w-3 h-3" />
                    </Link>
                    <button
                      type="button"
                      onClick={() => downloadProtectedFile(`/reports/${r.id}/download`, `${r.report_number}.pdf`).catch((e) => setLoadErr(e.message || 'Failed to download PDF report.'))}
                      className="gbs-btn-secondary py-1 px-2 text-xs"
                    >
                      Download PDF
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'payments' && <PaymentCommandHubPanel roleMode="OWNER" machines={machines} defaultChannel="WORKSHOP_SERVICE" />}

      {tab === 'consultation' && <ConsultationMeshPanel machineId={selectedMachineId} canHost={false} />}
    </AppShell>
  );
}
