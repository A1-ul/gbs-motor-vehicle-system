import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { apiRequest } from '../services/api';

const AuthContext = createContext(null);

export const ROLE_ROUTE_MAP = {
  TENANT_ADMIN: '/dashboard/admin',
  ENGINEER: '/dashboard/engineer',
  MECHANIC: '/dashboard/mechanic',
  MANUFACTURER_TECH: '/dashboard/oem-tech',
  OPERATOR: '/dashboard/operator',
  VEHICLE_OWNER: '/dashboard/owner'
};

export const ROLE_META = {
  TENANT_ADMIN: {
    label: 'Organization Administrator',
    shortLabel: 'Tenant Admin',
    image: '/assets/images/login-admin.png',
    badge: 'Fleet & User Governance'
  },
  ENGINEER: {
    label: 'Professional Engineer',
    shortLabel: 'Engineer',
    image: '/assets/images/login-engineer.png',
    badge: 'Deep Diagnostics & 3D MAAIE'
  },
  MECHANIC: {
    label: 'Certified Mechanic',
    shortLabel: 'Mechanic',
    image: '/assets/images/login-mechanic.png',
    badge: 'Guided Repair & Cables'
  },
  MANUFACTURER_TECH: {
    label: 'Authorized Manufacturer Technician',
    shortLabel: 'OEM Tech',
    image: '/assets/images/login-manufacturer-tech.png',
    badge: 'OEM Protocols & Firmware'
  },
  OPERATOR: {
    label: 'Driver / Heavy Equipment Operator',
    shortLabel: 'Operator',
    image: '/assets/images/login-operator.png',
    badge: 'Field Safety & Advisories'
  },
  VEHICLE_OWNER: {
    label: 'Ordinary Vehicle / Device Owner',
    shortLabel: 'Vehicle Owner',
    image: '/assets/images/login-vehicle-owner.png',
    badge: 'Plain-Language Health'
  }
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const raw = sessionStorage.getItem('gbs_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [demoSandbox, setDemoSandbox] = useState(() => {
    try {
      const raw = sessionStorage.getItem('gbs_demo_sandbox');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [devSession, setDevSession] = useState(() => {
    try {
      const raw = sessionStorage.getItem('gbs_dev_session');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [loading, setLoading] = useState(false);

  const persistTenantAuth = useCallback(({ accessToken, refreshToken, userObj, demoData = undefined }) => {
    if (accessToken) sessionStorage.setItem('gbs_access_token', accessToken);
    if (refreshToken) sessionStorage.setItem('gbs_refresh_token', refreshToken);
    if (userObj) {
      sessionStorage.setItem('gbs_user', JSON.stringify(userObj));
      setUser(userObj);
    }
    if (demoData !== undefined) {
      if (demoData) {
        sessionStorage.setItem('gbs_demo_sandbox', JSON.stringify(demoData));
      } else {
        sessionStorage.removeItem('gbs_demo_sandbox');
      }
      setDemoSandbox(demoData);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    const token = sessionStorage.getItem('gbs_access_token');
    if (!token) return null;
    try {
      const data = await apiRequest('/auth/me');
      if (data.user) {
        sessionStorage.setItem('gbs_user', JSON.stringify(data.user));
        setUser(data.user);
      }
      return data.user;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (sessionStorage.getItem('gbs_access_token') && !user) {
      refreshProfile();
    }
  }, [user, refreshProfile]);

  const login = useCallback(async ({ tenantCode, roleCode, email, password }) => {
    setLoading(true);
    try {
      const payload = { roleCode, email, password };
      if (tenantCode && String(tenantCode).trim()) {
        payload.tenantCode = String(tenantCode).trim();
      }
      const res = await apiRequest('/auth/login', {
        method: 'POST',
        body: payload
      });
      persistTenantAuth({
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
        userObj: res.user,
        demoData: null
      });
      return res;
    } finally {
      setLoading(false);
    }
  }, [persistTenantAuth]);

  const launchDemoSandbox = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/demo/sessions', { method: 'POST', body: {} });
      const eng = res.roleAccounts.find((a) => a.roleCode === 'ENGINEER') || res.roleAccounts[0];
      sessionStorage.setItem('gbs_access_token', eng.accessToken);
      const me = await apiRequest('/auth/me', { token: eng.accessToken });
      const demoData = {
        tenantId: res.demoSession.tenantId,
        tenantUid: res.demoSession.tenantUid,
        expiresAt: res.demoSession.expiresAt,
        roleAccounts: res.roleAccounts,
        demoMachines: res.demoMachines
      };
      persistTenantAuth({
        accessToken: eng.accessToken,
        refreshToken: eng.refreshToken,
        userObj: me.user,
        demoData
      });
      return { user: me.user, demoData };
    } finally {
      setLoading(false);
    }
  }, [persistTenantAuth]);

  const switchDemoRole = useCallback(async (roleCode) => {
    if (!demoSandbox) return null;
    const target = demoSandbox.roleAccounts.find((a) => a.roleCode === roleCode);
    if (!target) return null;
    sessionStorage.setItem('gbs_access_token', target.accessToken);
    if (target.refreshToken) sessionStorage.setItem('gbs_refresh_token', target.refreshToken);
    const me = await apiRequest('/auth/me', { token: target.accessToken });
    persistTenantAuth({
      accessToken: target.accessToken,
      refreshToken: target.refreshToken,
      userObj: me.user,
      demoData: demoSandbox
    });
    return me.user;
  }, [demoSandbox, persistTenantAuth]);

  const logout = useCallback(async () => {
    const refreshToken = sessionStorage.getItem('gbs_refresh_token');
    try {
      if (refreshToken && sessionStorage.getItem('gbs_access_token')) {
        await apiRequest('/auth/logout', { method: 'POST', body: { refreshToken } });
      }
      if (demoSandbox && demoSandbox.tenantId) {
        await apiRequest(`/demo/sessions/${demoSandbox.tenantId}`, { method: 'DELETE' }).catch(() => {});
      }
    } catch {
      // ignore logout transport error
    } finally {
      sessionStorage.removeItem('gbs_access_token');
      sessionStorage.removeItem('gbs_refresh_token');
      sessionStorage.removeItem('gbs_user');
      sessionStorage.removeItem('gbs_demo_sandbox');
      try {
        Object.keys(sessionStorage).forEach((k) => {
          if (k.startsWith('gbs_ctx_v2:') || k.startsWith('gbs_nav_')) {
            sessionStorage.removeItem(k);
          }
        });
      } catch (_) {}
      setUser(null);
      setDemoSandbox(null);
    }
  }, [demoSandbox]);

  const loginDeveloper = useCallback(async ({ email, password, totpCode, deviceFingerprint, deviceLabel }) => {
    const res = await apiRequest('/dev-control/auth/login', {
      method: 'POST',
      body: { email, password, totpCode, deviceFingerprint, deviceLabel, trustFirstDevice: true }
    });
    sessionStorage.setItem('gbs_dev_token', res.accessToken);
    const info = { developer: res.developer };
    sessionStorage.setItem('gbs_dev_session', JSON.stringify(info));
    setDevSession(info);
    return res;
  }, []);

  const verifyDeveloperDevice = useCallback(async ({ email, password, totpCode, deviceFingerprint, deviceLabel }) => {
    return apiRequest('/dev-control/auth/verify-device', {
      method: 'POST',
      body: { email, password, totpCode, deviceFingerprint, deviceLabel }
    });
  }, []);

  const logoutDeveloper = useCallback(() => {
    sessionStorage.removeItem('gbs_dev_token');
    sessionStorage.removeItem('gbs_dev_session');
    setDevSession(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        demoSandbox,
        devSession,
        loading,
        login,
        logout,
        launchDemoSandbox,
        switchDemoRole,
        refreshProfile,
        loginDeveloper,
        verifyDeveloperDevice,
        logoutDeveloper
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
