import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, Search, ArrowRight, Building2, ShieldAlert, MapPin, Send } from 'lucide-react';
import EmptyState from '../../components/EmptyState';
import { useListState } from '../../hooks/useListState';
import { apiRequest } from '../../services/api';

const ROLE_OPTIONS = [
  'TENANT_ADMIN',
  'ENGINEER',
  'MECHANIC',
  'MANUFACTURER_TECH',
  'OPERATOR',
  'VEHICLE_OWNER'
];

export default function DeveloperUsersSection({ users = [], onlineUsers = [], intrusionAttempts = [], onFeedback, onError }) {
  const { getParam, setParam, currentUrl } = useListState({ uq: '', urole: '', ustatus: '' });
  const [forwardingId, setForwardingId] = useState('');
  const onlineIdSet = new Set(onlineUsers.map((u) => u.id));

  const handleForwardIntrusion = async (att) => {
    const eventId = att.attempt_uid || att.id;
    setForwardingId(eventId);
    try {
      await apiRequest(`/dev-control/security/intrusions/${encodeURIComponent(eventId)}/send-to-tenant-admin`, {
        method: 'POST',
        isDeveloper: true,
        body: { note: 'Escalated from Developer Control Center Security Monitor.' }
      });
      onFeedback?.(`Intrusion evidence forwarded to ${att.matched_tenant_name || 'organization'} Administrator.`);
    } catch (e) {
      onError?.(e.message || 'Unable to forward intrusion evidence.');
    } finally {
      setForwardingId('');
    }
  };
  const search = getParam('uq') || '';
  const roleFilter = getParam('urole') || '';
  const statusFilter = getParam('ustatus') || '';

  const filtered = users.filter((u) => {
    const matchRole = !roleFilter || u.role_code === roleFilter;
    const matchStatus = !statusFilter || u.account_status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchSearch =
      !q ||
      [u.full_name, u.email, u.tenant_name, u.tenant_uid, u.tenant_code]
        .some((v) => String(v || '').toLowerCase().includes(q));
    return matchRole && matchStatus && matchSearch;
  });

  const activeCount = users.filter((u) => u.account_status === 'ACTIVE').length;
  const pendingCount = users.filter((u) => u.approval_status === 'PENDING_REVIEW').length;
  const adminCount = users.filter((u) => u.role_code === 'TENANT_ADMIN').length;

  return (
    <div className="space-y-5 text-xs">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="gbs-panel p-3">
          <div className="text-slate-400">Total Production Users</div>
          <div className="text-xl font-extrabold font-mono text-white mt-0.5">{users.length}</div>
        </div>
        <div className="gbs-panel p-3">
          <div className="text-slate-400">Active Users</div>
          <div className="text-xl font-extrabold font-mono text-emerald-300 mt-0.5">{activeCount}</div>
        </div>
        <div className="gbs-panel p-3">
          <div className="text-slate-400">Tenant Administrators</div>
          <div className="text-xl font-extrabold font-mono text-sky-300 mt-0.5">{adminCount}</div>
        </div>
        <div className="gbs-panel p-3">
          <div className="text-slate-400">Pending Staff Review</div>
          <div className="text-xl font-extrabold font-mono text-amber-300 mt-0.5">{pendingCount}</div>
        </div>
      </div>

      <div className="gbs-panel p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <Users className="w-4 h-4" />
            <span>Platform-Wide System Users Directory ({filtered.length})</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                value={search}
                onChange={(e) => setParam('uq', e.target.value)}
                placeholder="Search name, email, organization..."
                className="gbs-input pl-8 py-1.5 text-xs w-56"
              />
            </div>
            <select value={roleFilter} onChange={(e) => setParam('urole', e.target.value)} className="gbs-input py-1.5 text-xs w-40">
              <option value="">All Roles</option>
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <select value={statusFilter} onChange={(e) => setParam('ustatus', e.target.value)} className="gbs-input py-1.5 text-xs w-36">
              <option value="">All Statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="PENDING">PENDING</option>
              <option value="DISABLED">DISABLED</option>
              <option value="SUSPENDED">SUSPENDED</option>
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title="No records available"
            description="No production system users match the current filter. Registered users across approved organizations appear here automatically."
          />
        ) : (
          <div className="space-y-2">
            {filtered.map((u) => (
              <div key={u.id} className="p-3.5 rounded-xl bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="font-bold text-white text-sm flex items-center gap-2 flex-wrap">
                    <span>{u.full_name} <span className="font-mono text-sky-300 text-xs">({u.role_code})</span></span>
                    {onlineIdSet.has(u.id) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> ONLINE NOW
                      </span>
                    )}
                  </div>
                  <div className="text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>{u.email}</span>
                    <span>Status: <strong className={u.account_status === 'ACTIVE' ? 'text-emerald-300' : 'text-amber-300'}>{u.account_status}</strong></span>
                    <span>Approval: <strong className="text-slate-200">{u.approval_status}</strong></span>
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="w-3 h-3 text-slate-500" />
                      <strong className="text-slate-200">{u.tenant_name || '—'}</strong> ({u.tenant_uid || '—'})
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    Source: {u.record_source || 'APPLICATION'} · Env: {u.app_environment || 'PRODUCTION'} · Registered: {u.created_at ? new Date(u.created_at).toLocaleString() : '—'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {u.tenant_id && (
                    <Link to={`/gbs-dev-portal/tenants/${u.tenant_id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2.5 text-[11px]">
                      Org
                    </Link>
                  )}
                  <Link to={`/gbs-dev-portal/users/${u.id}`} state={{ from: currentUrl }} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
                    User Details <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Unauthorized Developer Login Attempts & Lockout Telemetry */}
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex items-center gap-2 text-red-400 font-bold text-sm">
          <ShieldAlert className="w-4 h-4" />
          <span>Unauthorized Developer Login Captures ({intrusionAttempts.length})</span>
        </div>
        {intrusionAttempts.length === 0 ? (
          <div className="text-slate-400 py-2">No unauthorized developer login attempts captured.</div>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {intrusionAttempts.map((att) => (
              <div key={att.attempt_uid || att.id} className="p-3 rounded-xl bg-slate-950/75 border border-red-900/50 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="font-bold text-white">
                    {att.submitted_email || 'Unknown Email'}{' '}
                    <span className="font-mono text-[11px] text-red-300">[{att.attempt_outcome}]</span>
                  </div>
                  <div className="text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
                    <span>IP: <strong className="text-slate-200">{att.ip_address || '—'}</strong></span>
                    <span>Device: <strong className="text-slate-200">{att.device_fingerprint || '—'}</strong></span>
                    {att.matched_tenant_name && (
                      <span>
                        Matched Org User: <strong className="text-amber-300">{att.matched_tenant_name} ({att.matched_user_role})</strong>
                      </span>
                    )}
                    <span>{att.created_at ? new Date(att.created_at).toLocaleString() : ''}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {Number.isFinite(Number(att.gps_latitude)) && Number.isFinite(Number(att.gps_longitude)) && (
                    <span className="text-[11px] font-mono text-slate-300">
                      {Number(att.gps_latitude).toFixed(5)}, {Number(att.gps_longitude).toFixed(5)}
                    </span>
                  )}
                  {att.google_maps_url && (
                    <a
                      href={att.google_maps_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="gbs-btn-secondary py-1 px-2.5 text-[11px] inline-flex items-center gap-1"
                    >
                      <MapPin className="w-3 h-3 text-emerald-400" /> View Map Pin
                    </a>
                  )}
                  {att.matched_tenant_id && (
                    <button
                      type="button"
                      disabled={forwardingId === (att.attempt_uid || att.id)}
                      onClick={() => handleForwardIntrusion(att)}
                      className="gbs-btn-secondary py-1 px-2.5 text-[11px] inline-flex items-center gap-1"
                    >
                      <Send className="w-3 h-3 text-amber-400" />
                      <span>{forwardingId === (att.attempt_uid || att.id) ? 'Sending...' : 'Notify Org Admin'}</span>
                    </button>
                  )}
                  {att.captured_image_data_url && (
                    <img
                      src={att.captured_image_data_url}
                      alt="Captured security snapshot"
                      data-previewable="true"
                      className="w-12 h-12 rounded-lg object-cover border border-red-500/60 cursor-pointer"
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
