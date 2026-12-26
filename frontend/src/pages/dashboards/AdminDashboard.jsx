import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Home, Users, Truck, Box, Wrench, Database, CreditCard, ShieldCheck, ChevronDown, ArrowRight, BookOpen, Camera, FileText, MapPin, Headphones, IdCard, Video, HardHat } from 'lucide-react';
import AppShell from '../../components/AppShell';
import { KpiStatGrid, AnalyticsOverviewCard, QuickActionsCard, SystemStatusCard, BottomActivityRow } from '../../components/DashboardOverviewWidgets';
import CableAndDiagnosticsPanel from '../../components/CableAndDiagnosticsPanel';
import HeavyDutyPanel from '../../components/HeavyDutyPanel';
import Machine3DViewer from '../../components/Machine3DViewer';
import RepairAndVerificationPanel from '../../components/RepairAndVerificationPanel';
import DataMigrationPanel from '../../components/DataMigrationPanel';
import EngineeringExpansionPanel from '../../components/EngineeringExpansionPanel';
import FleetHistoryPanel from '../../components/FleetHistoryPanel';
import AiMediaDiagnosticsPanel from '../../components/AiMediaDiagnosticsPanel';
import AttendanceClockPanel from '../../components/AttendanceClockPanel';
import CctvSurveillancePanel from '../../components/CctvSurveillancePanel';
import DeveloperSupportChannelPanel from '../../components/DeveloperSupportChannelPanel';
import StaffIdAndBrandingPanel from '../../components/StaffIdAndBrandingPanel';
import PaymentCommandHubPanel from '../../components/PaymentCommandHubPanel';
import EmptyState from '../../components/EmptyState';
import { useListState, useDashboardContextState } from '../../hooks/useListState';
import { useDashboardModuleRoute } from '../../hooks/useDashboardModuleRoute';
import { apiRequest } from '../../services/api';
import { connectNamespace } from '../../services/socket';

const NAV = [
  { id: 'overview', label: 'Home & Staff Access', icon: Home },
  { id: 'fleet', label: 'Vehicles & Machines', icon: Truck },
  { id: 'fleetHistory', label: 'Fleet Service History', icon: FileText },
  { id: 'diagnostics', label: 'Diagnostics & Cables', icon: Wrench },
  { id: 'heavy', label: 'Heavy-Duty & Hydraulics', icon: HardHat },
  { id: 'engineering', label: 'Tests & Knowledge Base', icon: BookOpen },
  { id: 'aiMedia', label: 'AI Photo & Sound Lab', icon: Camera },
  { id: 'anatomy', label: '3D Vehicle Twin', icon: Box },
  { id: 'repair', label: 'Repairs & PDF Reports', icon: ShieldCheck },
  { id: 'attendance', label: 'Attendance & Clock-In', icon: MapPin },
  { id: 'cctv', label: 'Workshop CCTV', icon: Video },
  { id: 'brandingIds', label: 'Branding & Staff IDs', icon: IdCard },
  { id: 'support', label: 'Developer Support', icon: Headphones },
  { id: 'migration', label: 'Data Import & Migration', icon: Database },
  { id: 'billing', label: 'Subscription & Audit', icon: CreditCard }
];

export default function AdminDashboard() {
  const { tab, setTab, homePath, homeTab, currentUrl } = useDashboardModuleRoute({
    basePath: '/dashboard/admin',
    homeTab: 'overview',
    navItems: NAV
  });
  const { getParam, setParam } = useListState({ role: '' });
  const selectedRoleDrop = getParam('role') || '';
  const setSelectedRoleDrop = (nextRole) => setParam('role', nextRole);
  const [roleCounts, setRoleCounts] = useState(null);
  const [dropListOpen, setDropListOpen] = useState(Boolean(selectedRoleDrop));
  const [users, setUsers] = useState([]);
  const [machines, setMachines] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [selectedMachineId, setSelectedMachineId] = useDashboardContextState('admin:selectedMachineId', '');
  const [subInfo, setSubInfo] = useState(null);
  const [subErr, setSubErr] = useState('');
  const [auditLogs, setAuditLogs] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [newMachine, setNewMachine] = useState({ generationId: '', vinOrSerial: '', productionYear: '2024', registrationPlate: '' });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadRoleCountsAndUsers = async (roleFilter = '') => {
    try {
      const [rc, u] = await Promise.all([
        apiRequest('/users/role-counts'),
        apiRequest(`/users${roleFilter ? `?role=${encodeURIComponent(roleFilter)}` : ''}`)
      ]);
      setRoleCounts(rc);
      setUsers(u.users || []);
    } catch (e) {
      setErr(e.message || 'Unable to load staff directory and role counts.');
    }
  };

  const loadMachines = async () => {
    try {
      const [m, c] = await Promise.all([
        apiRequest('/machines'),
        apiRequest('/machines/catalog')
      ]);
      setMachines(m.machines || []);
      setCatalog(c.generations || []);
      if (m.machines?.[0] && !selectedMachineId) setSelectedMachineId(m.machines[0].id);
      if (c.generations?.[0] && !newMachine.generationId) {
        setNewMachine((p) => ({ ...p, generationId: c.generations[0].id }));
      }
    } catch (e) {
      setErr(e.message || 'Unable to load organization fleet and catalog.');
    }
  };

  const loadSubscriptionAndAudit = () => {
    apiRequest('/tenants/me/subscription')
      .then((res) => {
        setSubInfo(res);
        setSubErr('');
      })
      .catch((e) => setSubErr(e.message || 'Unable to load subscription details.'));
    apiRequest('/audit')
      .then((r) => setAuditLogs(r.auditLogs || []))
      .catch((e) => setErr((prev) => prev || e.message || 'Unable to load audit logs.'));
    apiRequest('/notifications')
      .then((r) => setNotifications(r.notifications || []))
      .catch((e) => setErr((prev) => prev || e.message || 'Unable to load notifications.'));
  };

  useEffect(() => {
    loadRoleCountsAndUsers(selectedRoleDrop);
    loadMachines();
    loadSubscriptionAndAudit();

    const sock = connectNamespace('/telemetry', false);
    const onStaffRegistered = () => {
      loadRoleCountsAndUsers(selectedRoleDrop);
      loadSubscriptionAndAudit();
    };
    const onMachineUpdated = () => {
      loadMachines();
      loadSubscriptionAndAudit();
    };
    const onPaymentUpdated = () => {
      loadSubscriptionAndAudit();
    };
    sock.on('tenant:user-registered', onStaffRegistered);
    sock.on('tenant:machine-registered', onMachineUpdated);
    sock.on('telemetry:scan-completed', onMachineUpdated);
    sock.on('telemetry:sensors', onMachineUpdated);
    sock.on('telemetry:heavy-safety-alert', onMachineUpdated);
    sock.on('telemetry:repair-verified', onMachineUpdated);
    sock.on('billing:payment-successful', onPaymentUpdated);
    sock.on('rcce:domain-event', onPaymentUpdated);
    return () => {
      sock.off('tenant:user-registered', onStaffRegistered);
      sock.off('tenant:machine-registered', onMachineUpdated);
      sock.off('telemetry:scan-completed', onMachineUpdated);
      sock.off('telemetry:sensors', onMachineUpdated);
      sock.off('telemetry:heavy-safety-alert', onMachineUpdated);
      sock.off('telemetry:repair-verified', onMachineUpdated);
      sock.off('billing:payment-successful', onPaymentUpdated);
      sock.off('rcce:domain-event', onPaymentUpdated);
      sock.disconnect();
    };
  }, [selectedRoleDrop]);

  const handleSelectRoleFilter = async (roleCode) => {
    setSelectedRoleDrop(roleCode);
    await loadRoleCountsAndUsers(roleCode);
  };

  const handleApproveUser = async (userId, decision) => {
    setErr('');
    try {
      await apiRequest(`/users/${userId}/approve`, { method: 'PATCH', body: { decision } });
      setMsg(`User ${decision} successfully (DB role counts synchronized).`);
      await loadRoleCountsAndUsers(selectedRoleDrop);
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleRegisterMachine = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await apiRequest('/machines', {
        method: 'POST',
        body: {
          generationId: newMachine.generationId,
          vinOrSerial: newMachine.vinOrSerial,
          productionYear: Number(newMachine.productionYear),
          registrationPlate: newMachine.registrationPlate || undefined
        }
      });
      setMsg(`Registered ${res.machine.vin_or_serial} with auto-provisioned 3D Digital Twin!`);
      setSelectedMachineId(res.machine.id);
      setNewMachine((p) => ({ ...p, vinOrSerial: '', registrationPlate: '' }));
      await loadMachines();
    } catch (ex) {
      setErr(ex.message);
    }
  };

  return (
    <AppShell
      title="Tenant Administrator Operational Center"
      subtitle="Organization governance, live PostgreSQL-verified role registration counts, machine onboarding, billing & 12-stage data migration"
      heroImage="/assets/images/login-admin.png"
      navItems={NAV}
      activeTab={tab}
      onTabChange={setTab}
      homeTabId={homeTab}
      homePath={homePath}
      machines={machines}
    >
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200">{err}</div>}

      {tab === 'overview' && (
        <div className="space-y-6">
          {/* Royal Crimson & Gold Executive KPI Row (100% Live PostgreSQL Data) */}
          <KpiStatGrid
            items={[
              {
                label: 'Total Staff Users',
                value: roleCounts?.totals?.totalRegisteredUsers ?? users.length,
                sub: `${roleCounts?.totals?.totalActiveUsers ?? 0} Active · ${roleCounts?.totals?.totalPendingApprovals ?? 0} Pending`,
                icon: Users,
                accent: 'maroon',
                onClick: () => setDropListOpen(true)
              },
              {
                label: 'Registered Fleet',
                value: machines.length,
                sub: 'Vehicles & Heavy Machines',
                icon: Truck,
                accent: 'gold',
                onClick: () => setTab('fleet')
              },
              {
                label: 'Subscription Status',
                value: subInfo?.countdown?.isLifetime ? 'LIFETIME' : `${subInfo?.countdown?.remainingDays ?? 0}d`,
                sub: subInfo?.tenant?.status || 'Verified Active',
                icon: CreditCard,
                accent: 'maroon',
                onClick: () => setTab('billing')
              },
              {
                label: 'Audit Trail Events',
                value: auditLogs.length,
                sub: 'Live Verified Activity',
                icon: ShieldCheck,
                accent: 'gold',
                onClick: () => setTab('billing')
              }
            ]}
          />

          {/* 3-Column Bento Grid: Analytics Overview, Quick Actions, Live System Status */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5">
              <AnalyticsOverviewCard
                title="Organization Overview"
                subtitle="Live DB Counts"
                series={[
                  { label: 'Active Staff', value: roleCounts?.totals?.totalActiveUsers ?? 0 },
                  { label: 'Pending Staff', value: roleCounts?.totals?.totalPendingApprovals ?? 0 },
                  { label: 'Fleet Units', value: machines.length },
                  { label: 'Audit Logs', value: auditLogs.length }
                ]}
              />
            </div>
            <div className="lg:col-span-4">
              <QuickActionsCard
                title="Quick Actions"
                actions={[
                  { label: 'Approve Staff', icon: Users, onClick: () => setDropListOpen(true) },
                  { label: 'Add Vehicle', icon: Truck, onClick: () => setTab('fleet') },
                  { label: 'Run Scan', icon: Wrench, onClick: () => setTab('diagnostics') },
                  { label: 'AI Photo Lab', icon: Camera, onClick: () => setTab('aiMedia') },
                  { label: 'Renew Plan', icon: CreditCard, to: '/dashboard/subscription', state: { from: currentUrl } },
                  { label: 'View Audit', icon: FileText, to: '/dashboard/audit', state: { from: currentUrl } }
                ]}
              />
            </div>
            <div className="lg:col-span-3">
              <SystemStatusCard />
            </div>
          </div>

          {/* Mandatory Admin Drop-List Role Registration Counts (Live DB Parity) */}
          <div className="gbs-panel p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-bold text-white text-sm">Live Registered Users by Role (PostgreSQL Source of Truth)</h4>
                <p className="text-xs text-slate-400">
                  Total Registered Users: <span className="font-bold text-sky-300">{roleCounts?.totals?.totalRegisteredUsers ?? 0}</span> • Active: <span className="text-emerald-300">{roleCounts?.totals?.totalActiveUsers ?? 0}</span> • Pending Review: <span className="text-amber-300">{roleCounts?.totals?.totalPendingApprovals ?? 0}</span>
                </p>
              </div>
              <button
                onClick={() => setDropListOpen((v) => !v)}
                className="gbs-btn-primary text-xs"
              >
                <span>Role Registration Count Drop-List</span>
                <ChevronDown className={`w-4 h-4 transition-transform ${dropListOpen ? 'rotate-180' : ''}`} />
              </button>
            </div>

            {dropListOpen && roleCounts?.roles && (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2 border-t border-slate-800">
                {roleCounts.roles.map((r) => (
                  <button
                    key={r.roleCode}
                    onClick={() => handleSelectRoleFilter(r.roleCode === selectedRoleDrop ? '' : r.roleCode)}
                    className={`text-left p-3 rounded-lg border text-xs transition ${
                      selectedRoleDrop === r.roleCode ? 'bg-sky-500/20 border-sky-400' : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold text-white">
                      <span>{r.roleName}</span>
                      <span className="text-base text-sky-300 font-mono">{r.totalRegistered}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      Active: {r.activeUsers} • Pending: {r.pendingApprovalUsers} • Inactive: {r.inactiveDisabledUsers}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* User Approval & Cross-Check List */}
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-300">
                  Cross-Check Directory {selectedRoleDrop ? `(Filtered: ${selectedRoleDrop})` : '(All Organization Roles)'}: {users.length} record(s)
                </span>
                {selectedRoleDrop && (
                  <button onClick={() => handleSelectRoleFilter('')} className="text-sky-400 hover:underline">Clear Role Filter</button>
                )}
              </div>
              {users.length === 0 ? (
                <EmptyState
                  title="No records available"
                  description={selectedRoleDrop ? `No registered users found for role ${selectedRoleDrop}.` : 'No users registered in this organization yet.'}
                />
              ) : (
                users.map((u) => (
                  <div key={u.id} className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-white flex items-center gap-2 flex-wrap">
                        <span>{u.full_name} <span className="text-sky-300 font-mono">[{u.role_code}]</span></span>
                        {u.online_status === 'ONLINE' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> ONLINE
                          </span>
                        )}
                      </div>
                      <div className="text-slate-400">{u.email} • Approval: {u.approval_status} • Status: {u.account_status}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {u.approval_status === 'PENDING_REVIEW' && (
                        <>
                          <button onClick={() => handleApproveUser(u.id, 'APPROVED')} className="gbs-btn-primary py-1 px-2.5 text-xs">Approve</button>
                          <button onClick={() => handleApproveUser(u.id, 'REJECTED')} className="gbs-btn-danger py-1 px-2.5 text-xs">Reject</button>
                        </>
                      )}
                      <Link to={`/dashboard/users/${u.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-xs">
                        View Details <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Bottom 3-Column Row: Recent Activities, Live Calendar & Notifications */}
          <BottomActivityRow
            activities={auditLogs.slice(0, 5).map((a) => ({
              id: a.id,
              title: a.action,
              sub: `${a.entity_type || 'system'} • ${a.actor_role || a.actor_type || ''}`,
              time: a.created_at ? new Date(a.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
            }))}
            activitiesTo="/dashboard/audit"
            scheduleItems={[
              {
                id: 'sub-renewal',
                title: subInfo?.countdown?.isLifetime
                  ? 'Lifetime Plan Active'
                  : `Subscription Window (${subInfo?.countdown?.remainingDays ?? 0} days left)`,
                time: subInfo?.tenant?.planName || 'Active Enterprise Plan'
              },
              {
                id: 'staff-pending',
                title: `${roleCounts?.totals?.totalPendingApprovals ?? 0} Staff Approval(s) Waiting`,
                time: 'Review in Staff Directory above'
              }
            ]}
            scheduleAction={() => setTab('billing')}
            notifications={notifications}
            notificationsTo="/dashboard/notifications"
            fromUrl={currentUrl}
          />
        </div>
      )}

      {tab === 'fleet' && (
        <div className="gbs-panel p-4 space-y-4">
          <h4 className="font-bold text-white text-sm">Version-Controlled Machine Registration</h4>
          <form onSubmit={handleRegisterMachine} className="grid sm:grid-cols-5 gap-3 items-end text-xs">
            <div>
              <label className="gbs-label">Reference Generation</label>
              <select value={newMachine.generationId} onChange={(e) => setNewMachine((p) => ({ ...p, generationId: e.target.value }))} className="gbs-input">
                {catalog.map((g) => (
                  <option key={g.id} value={g.id}>{g.manufacturer_name} {g.model_name} — {g.generation_code} ({g.year_start}-{g.year_end || 'Present'})</option>
                ))}
              </select>
            </div>
            <div><label className="gbs-label">VIN / Serial #</label><input required value={newMachine.vinOrSerial} onChange={(e) => setNewMachine((p) => ({ ...p, vinOrSerial: e.target.value }))} className="gbs-input" /></div>
            <div><label className="gbs-label">Registration Plate</label><input value={newMachine.registrationPlate} onChange={(e) => setNewMachine((p) => ({ ...p, registrationPlate: e.target.value }))} placeholder="e.g. GR-2026-GBS" className="gbs-input" /></div>
            <div><label className="gbs-label">Production Year</label><input required type="number" value={newMachine.productionYear} onChange={(e) => setNewMachine((p) => ({ ...p, productionYear: e.target.value }))} className="gbs-input" /></div>
            <button type="submit" className="gbs-btn-primary">Register &amp; Provision Twin</button>
          </form>

          <div className="space-y-2 text-xs">
            {machines.length === 0 ? (
              <EmptyState
                title="No records available"
                description="No vehicles or heavy machines registered in your organization yet. Use the form above to register your first asset."
              />
            ) : (
              machines.map((m) => (
                <div
                  key={m.id}
                  onClick={() => setSelectedMachineId(m.id)}
                  className={`p-3 rounded-lg border cursor-pointer flex items-center justify-between ${
                    selectedMachineId === m.id ? 'bg-sky-500/15 border-sky-400' : 'bg-slate-950/70 border-slate-800'
                  }`}
                >
                  <div>
                    <div className="font-bold text-white">{m.manufacturer_name} {m.model_name} ({m.production_year})</div>
                    <div className="text-slate-400 font-mono">
                      {m.vin_or_serial} • Gen: {m.generation_code}{m.registration_plate ? ` • Plate: ${m.registration_plate}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-300 font-semibold">{m.diagnostic_status}</span>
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
        </div>
      )}

      {['heavy', 'anatomy', 'repair'].includes(tab) && machines.length > 0 && (
        <div className="gbs-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="font-bold text-white">Active Vehicle / Machine Context</div>
          <select
            aria-label="Select Active Machine"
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
      )}

      {tab === 'fleetHistory' && <FleetHistoryPanel />}
      {tab === 'diagnostics' && <CableAndDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'heavy' && <HeavyDutyPanel machineId={selectedMachineId} />}
      {tab === 'engineering' && <EngineeringExpansionPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'aiMedia' && <AiMediaDiagnosticsPanel machines={machines} selectedMachineId={selectedMachineId} onSelectMachine={setSelectedMachineId} />}
      {tab === 'anatomy' && <Machine3DViewer machineId={selectedMachineId} />}
      {tab === 'repair' && <RepairAndVerificationPanel machineId={selectedMachineId} canCertifyReport={true} />}
      {tab === 'attendance' && <AttendanceClockPanel />}
      {tab === 'cctv' && <CctvSurveillancePanel machines={machines} />}
      {tab === 'brandingIds' && <StaffIdAndBrandingPanel users={users} />}
      {tab === 'support' && <DeveloperSupportChannelPanel />}
      {tab === 'migration' && <DataMigrationPanel />}

      {tab === 'billing' && (
        <div className="space-y-6">
          <div className="grid lg:grid-cols-2 gap-6 text-xs">
            <div className="gbs-panel p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-bold text-white text-sm">Active Tenant Subscription &amp; Plan</h4>
                <Link to="/dashboard/subscription" state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                  Full Billing Page <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {subErr ? (
                <p className="text-red-300">{subErr}</p>
              ) : subInfo?.tenant ? (
                <div className="space-y-1 text-slate-300">
                  <div>Plan: <strong className="text-sky-300">{subInfo.tenant.planName || subInfo.tenant.planCode}</strong> ({subInfo.tenant.billingCycle})</div>
                  <div>Status: <strong className="text-emerald-300">{subInfo.tenant.status}</strong></div>
                  <div>Quota: {subInfo.tenant.maxUsers} users / {subInfo.tenant.maxMachines} machines</div>
                  <div>
                    Countdown: {subInfo.countdown?.isLifetime
                      ? 'LIFETIME (No Expiry)'
                      : `${subInfo.countdown?.remainingDays ?? 0}d ${subInfo.countdown?.remainingHours ?? 0}h`}
                  </div>
                </div>
              ) : <p className="text-slate-400">Loading subscription...</p>}
            </div>
            <div className="gbs-panel p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-bold text-white text-sm">Immutable Audit Logs ({auditLogs.length})</h4>
                <Link to="/dashboard/audit" state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                  Full Audit Trail <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              <div data-scroll-container="admin-audit-list" className="max-h-56 overflow-y-auto space-y-1.5">
                {auditLogs.length === 0 ? (
                  <EmptyState
                    title="No records available"
                    description="No audit trail entries recorded yet."
                  />
                ) : (
                  auditLogs.slice(0, 15).map((a) => (
                    <div key={a.id} className="p-2 rounded bg-slate-950/70 border border-slate-800">
                      <span className="font-mono text-sky-300">{a.action}</span> — <span className="text-slate-400">{a.entity_type}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <PaymentCommandHubPanel roleMode="ADMIN" machines={machines} defaultChannel="WORKSHOP_SERVICE" />
        </div>
      )}
    </AppShell>
  );
}
