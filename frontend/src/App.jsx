import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth, ROLE_ROUTE_MAP } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { LanguageProvider } from './context/LanguageContext';
import GlobalScrollRestorationManager from './components/GlobalScrollRestorationManager';
import ScrollNavControls from './components/ScrollNavControls';
import { GlobalImagePreviewProvider } from './components/GlobalImagePreviewProvider';
import ErrorBoundary from './components/ErrorBoundary';
import PublicPortalPage from './pages/PublicPortalPage';
import MainLoginPage from './pages/MainLoginPage';
import RoleAuthPage from './pages/RoleAuthPage';
import InstitutionRegisterPage from './pages/InstitutionRegisterPage';
import UniversalOnboardingPage from './pages/UniversalOnboardingPage';
import OnboardingTrackPage from './pages/OnboardingTrackPage';
import HiddenDeveloperPortal from './pages/HiddenDeveloperPortal';
import AdminDashboard from './pages/dashboards/AdminDashboard';
import EngineerDashboard from './pages/dashboards/EngineerDashboard';
import MechanicDashboard from './pages/dashboards/MechanicDashboard';
import ManufacturerTechDashboard from './pages/dashboards/ManufacturerTechDashboard';
import OperatorDashboard from './pages/dashboards/OperatorDashboard';
import VehicleOwnerDashboard from './pages/dashboards/VehicleOwnerDashboard';
import UserDetailPage from './pages/details/UserDetailPage';
import MachineDetailPage from './pages/details/MachineDetailPage';
import FaultDetailPage from './pages/details/FaultDetailPage';
import ReportDetailPage from './pages/details/ReportDetailPage';
import NotificationsPage from './pages/details/NotificationsPage';
import SubscriptionDetailPage from './pages/details/SubscriptionDetailPage';
import AuditHistoryPage from './pages/details/AuditHistoryPage';
import ConsultationDetailPage from './pages/details/ConsultationDetailPage';
import MigrationJobDetailPage from './pages/details/MigrationJobDetailPage';
import OperatingGuidesPage from './pages/details/OperatingGuidesPage';
import KnowledgeDocDetailPage from './pages/details/KnowledgeDocDetailPage';
import AiDiagnosticDetailPage from './pages/details/AiDiagnosticDetailPage';
import DeveloperTenantDetailPage from './pages/details/DeveloperTenantDetailPage';
import DeveloperBackupDetailPage from './pages/details/DeveloperBackupDetailPage';
import DeveloperLogsDetailPage from './pages/details/DeveloperLogsDetailPage';
import DeveloperDataAuditDetailPage from './pages/details/DeveloperDataAuditDetailPage';
import DeveloperUserDetailPage from './pages/details/DeveloperUserDetailPage';
import DeveloperSubscriptionDetailPage from './pages/details/DeveloperSubscriptionDetailPage';
import DeveloperActivityDetailPage from './pages/details/DeveloperActivityDetailPage';
import DeveloperCrashDetailPage from './pages/details/DeveloperCrashDetailPage';
import DeveloperOnboardingDetailPage from './pages/details/DeveloperOnboardingDetailPage';
import InvoiceDetailPage from './pages/details/InvoiceDetailPage';

const ALL_TENANT_ROLES = [
  'TENANT_ADMIN',
  'ENGINEER',
  'MECHANIC',
  'MANUFACTURER_TECH',
  'OPERATOR',
  'VEHICLE_OWNER'
];

function ProtectedRoleRoute({ allowedRoles, children }) {
  const { user } = useAuth();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (allowedRoles && !allowedRoles.includes(user.roleCode)) {
    return <Navigate to={ROLE_ROUTE_MAP[user.roleCode] || '/login'} replace />;
  }
  return children;
}

function ProtectedDeveloperRoute({ children }) {
  const { devSession } = useAuth();
  if (!devSession) {
    return <Navigate to="/gbs-dev-portal" replace />;
  }
  return children;
}

const DEV_NAV_EXCLUDED_PREFIXES = ['/gbs-dev-portal', '/developer-control-center', '/developer'];
const FLOATING_NAV_EXCLUDED_PREFIXES = ['/gbs-dev-portal', '/developer-control-center', '/developer', '/login', '/signup'];

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
          <GlobalImagePreviewProvider>
            <BrowserRouter>
            <GlobalScrollRestorationManager excludedPrefixes={DEV_NAV_EXCLUDED_PREFIXES} />
            <Routes>
          <Route path="/" element={<PublicPortalPage />} />
          <Route path="/login" element={<MainLoginPage />} />
          <Route path="/login/:roleCode" element={<RoleAuthPage mode="login" />} />
          <Route path="/signup/:roleCode" element={<RoleAuthPage mode="signup" />} />
          <Route path="/register-institution" element={<InstitutionRegisterPage />} />
          <Route path="/onboarding" element={<UniversalOnboardingPage />} />
          <Route path="/onboarding/track" element={<OnboardingTrackPage />} />

          {/* Hidden Developer Portal & Dedicated Developer Detail Pages (NEVER linked in public/tenant UI) */}
          <Route path="/gbs-dev-portal" element={<HiddenDeveloperPortal />} />
          <Route path="/developer-control-center" element={<HiddenDeveloperPortal />} />
          <Route path="/developer-control-center/login" element={<HiddenDeveloperPortal />} />
          <Route path="/developer" element={<HiddenDeveloperPortal />} />
          <Route
            path="/gbs-dev-portal/tenants/:tenantId"
            element={(
              <ProtectedDeveloperRoute>
                <DeveloperTenantDetailPage />
              </ProtectedDeveloperRoute>
            )}
          />
          <Route
            path="/gbs-dev-portal/backups/:backupId"
            element={(
              <ProtectedDeveloperRoute>
                <DeveloperBackupDetailPage />
              </ProtectedDeveloperRoute>
            )}
          />
          <Route
            path="/gbs-dev-portal/logs"
            element={(
              <ProtectedDeveloperRoute>
                <DeveloperLogsDetailPage />
              </ProtectedDeveloperRoute>
            )}
          />
          <Route
            path="/gbs-dev-portal/logs/:logId"
            element={(
              <ProtectedDeveloperRoute>
                <DeveloperActivityDetailPage />
              </ProtectedDeveloperRoute>
            )}
          />
          <Route
            path="/gbs-dev-portal/users/:userId"
            element={(
              <ProtectedDeveloperRoute>
                <DeveloperUserDetailPage />
              </ProtectedDeveloperRoute>
            )}
          />
          <Route
            path="/gbs-dev-portal/subscriptions/:tenantId"
            element={(
              <ProtectedDeveloperRoute>
                <DeveloperSubscriptionDetailPage />
              </ProtectedDeveloperRoute>
            )}
          />
          <Route
            path="/gbs-dev-portal/crashes/:crashId"
            element={(
              <ProtectedDeveloperRoute>
                <DeveloperCrashDetailPage />
              </ProtectedDeveloperRoute>
            )}
          />
          <Route
            path="/gbs-dev-portal/data-audit"
            element={(
              <ProtectedDeveloperRoute>
                <DeveloperDataAuditDetailPage />
              </ProtectedDeveloperRoute>
            )}
          />
          <Route
            path="/gbs-dev-portal/onboarding/:applicationId"
            element={(
              <ProtectedDeveloperRoute>
                <DeveloperOnboardingDetailPage />
              </ProtectedDeveloperRoute>
            )}
          />

          {/* Role Dashboards & Dedicated Per-Module Page Routes (CP-070 — Excludes Developer Portal) */}
          <Route
            path="/dashboard/admin"
            element={(
              <ProtectedRoleRoute allowedRoles={['TENANT_ADMIN']}>
                <AdminDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/admin/:moduleId"
            element={(
              <ProtectedRoleRoute allowedRoles={['TENANT_ADMIN']}>
                <AdminDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/engineer"
            element={(
              <ProtectedRoleRoute allowedRoles={['ENGINEER']}>
                <EngineerDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/engineer/:moduleId"
            element={(
              <ProtectedRoleRoute allowedRoles={['ENGINEER']}>
                <EngineerDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/mechanic"
            element={(
              <ProtectedRoleRoute allowedRoles={['MECHANIC']}>
                <MechanicDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/mechanic/:moduleId"
            element={(
              <ProtectedRoleRoute allowedRoles={['MECHANIC']}>
                <MechanicDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/oem-tech"
            element={(
              <ProtectedRoleRoute allowedRoles={['MANUFACTURER_TECH']}>
                <ManufacturerTechDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/oem-tech/:moduleId"
            element={(
              <ProtectedRoleRoute allowedRoles={['MANUFACTURER_TECH']}>
                <ManufacturerTechDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/operator"
            element={(
              <ProtectedRoleRoute allowedRoles={['OPERATOR']}>
                <OperatorDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/operator/:moduleId"
            element={(
              <ProtectedRoleRoute allowedRoles={['OPERATOR']}>
                <OperatorDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/owner"
            element={(
              <ProtectedRoleRoute allowedRoles={['VEHICLE_OWNER']}>
                <VehicleOwnerDashboard />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/owner/:moduleId"
            element={(
              <ProtectedRoleRoute allowedRoles={['VEHICLE_OWNER']}>
                <VehicleOwnerDashboard />
              </ProtectedRoleRoute>
            )}
          />

          {/* Universal Dedicated Detail Pages with Top-Left Back Button (REQ-065–REQ-068, REQ-078) */}
          <Route
            path="/dashboard/users/:userId"
            element={(
              <ProtectedRoleRoute allowedRoles={['TENANT_ADMIN']}>
                <UserDetailPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/machines/:machineId"
            element={(
              <ProtectedRoleRoute allowedRoles={ALL_TENANT_ROLES}>
                <MachineDetailPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/faults/:faultId"
            element={(
              <ProtectedRoleRoute allowedRoles={ALL_TENANT_ROLES}>
                <FaultDetailPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/reports/:reportId"
            element={(
              <ProtectedRoleRoute allowedRoles={ALL_TENANT_ROLES}>
                <ReportDetailPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/notifications"
            element={(
              <ProtectedRoleRoute allowedRoles={ALL_TENANT_ROLES}>
                <NotificationsPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/subscription"
            element={(
              <ProtectedRoleRoute allowedRoles={['TENANT_ADMIN']}>
                <SubscriptionDetailPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/invoices/:invoiceId"
            element={(
              <ProtectedRoleRoute allowedRoles={['TENANT_ADMIN']}>
                <InvoiceDetailPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/audit"
            element={(
              <ProtectedRoleRoute allowedRoles={['TENANT_ADMIN']}>
                <AuditHistoryPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/consultations/:consultationId"
            element={(
              <ProtectedRoleRoute allowedRoles={ALL_TENANT_ROLES}>
                <ConsultationDetailPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/migrations/:jobId"
            element={(
              <ProtectedRoleRoute allowedRoles={['TENANT_ADMIN']}>
                <MigrationJobDetailPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/guides"
            element={(
              <ProtectedRoleRoute allowedRoles={ALL_TENANT_ROLES}>
                <OperatingGuidesPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/knowledge/:docId"
            element={(
              <ProtectedRoleRoute allowedRoles={ALL_TENANT_ROLES}>
                <KnowledgeDocDetailPage />
              </ProtectedRoleRoute>
            )}
          />
          <Route
            path="/dashboard/ai-diagnostics/:analysisId"
            element={(
              <ProtectedRoleRoute allowedRoles={ALL_TENANT_ROLES}>
                <AiDiagnosticDetailPage />
              </ProtectedRoleRoute>
            )}
          />

          <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <ScrollNavControls excludedPrefixes={FLOATING_NAV_EXCLUDED_PREFIXES} />
          </BrowserRouter>
        </GlobalImagePreviewProvider>
      </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
    </ErrorBoundary>
  );
}
