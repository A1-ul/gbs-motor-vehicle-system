import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth, ROLE_ROUTE_MAP } from './context/AuthContext';
import PublicPortalPage from './pages/PublicPortalPage';
import RoleAuthPage from './pages/RoleAuthPage';
import InstitutionRegisterPage from './pages/InstitutionRegisterPage';
import HiddenDeveloperPortal from './pages/HiddenDeveloperPortal';
import AdminDashboard from './pages/dashboards/AdminDashboard';
import EngineerDashboard from './pages/dashboards/EngineerDashboard';
import MechanicDashboard from './pages/dashboards/MechanicDashboard';
import ManufacturerTechDashboard from './pages/dashboards/ManufacturerTechDashboard';
import OperatorDashboard from './pages/dashboards/OperatorDashboard';
import VehicleOwnerDashboard from './pages/dashboards/VehicleOwnerDashboard';

function ProtectedRoleRoute({ allowedRoles, children }) {
  const { user } = useAuth();
  if (!user) {
    return <Navigate to="/" replace />;
  }
  if (allowedRoles && !allowedRoles.includes(user.roleCode)) {
    return <Navigate to={ROLE_ROUTE_MAP[user.roleCode] || '/'} replace />;
  }
  return children;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<PublicPortalPage />} />
          <Route path="/login/:roleCode" element={<RoleAuthPage mode="login" />} />
          <Route path="/signup/:roleCode" element={<RoleAuthPage mode="signup" />} />
          <Route path="/register-institution" element={<InstitutionRegisterPage />} />

          {/* Hidden Developer Portal (NEVER linked anywhere in public or tenant UI) */}
          <Route path="/gbs-dev-portal" element={<HiddenDeveloperPortal />} />

          <Route
            path="/dashboard/admin"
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
            path="/dashboard/mechanic"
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
            path="/dashboard/operator"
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

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
