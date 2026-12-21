import React from 'react';
import { Link } from 'react-router-dom';
import { Users, Search, ArrowRight, Building2 } from 'lucide-react';
import EmptyState from '../../components/EmptyState';
import { useListState } from '../../hooks/useListState';

const ROLE_OPTIONS = [
  'TENANT_ADMIN',
  'ENGINEER',
  'MECHANIC',
  'MANUFACTURER_TECH',
  'OPERATOR',
  'VEHICLE_OWNER'
];

export default function DeveloperUsersSection({ users = [] }) {
  const { getParam, setParam, currentUrl } = useListState({ uq: '', urole: '', ustatus: '' });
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
                  <div className="font-bold text-white text-sm">
                    {u.full_name} <span className="font-mono text-sky-300 text-xs">({u.role_code})</span>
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
    </div>
  );
}
