import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { UserCheck, UserX, Shield, Mail, Phone, Calendar } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import { apiRequest } from '../../services/api';

export default function UserDetailPage() {
  const { userId } = useParams();
  const [userRecord, setUserRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/users/${userId}`);
      setUserRecord(res.user || null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleApproval = async (decision) => {
    setErr('');
    try {
      await apiRequest(`/users/${userId}/approve`, { method: 'PATCH', body: { decision } });
      setMsg(`Account ${decision} cleanly.`);
      await load();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleStatus = async (accountStatus) => {
    setErr('');
    try {
      await apiRequest(`/users/${userId}/status`, { method: 'PATCH', body: { accountStatus } });
      setMsg(`Account status updated to ${accountStatus}.`);
      await load();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <DetailPageLayout
      title={userRecord ? userRecord.full_name : 'Staff Member Details'}
      subtitle={userRecord ? `${userRecord.role_code} • ${userRecord.email}` : 'Organization user record'}
      breadcrumbs={[
        { label: 'Admin Dashboard', to: '/dashboard/admin' },
        { label: 'Users', to: '/dashboard/admin?tab=overview' },
        { label: userRecord?.full_name || 'User Details' }
      ]}
      fallbackTo="/dashboard/admin?tab=overview"
      loading={loading}
      error={err}
      isEmpty={!loading && !userRecord}
      onRefresh={load}
    >
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}

      {userRecord && (
        <div className="grid lg:grid-cols-2 gap-6 text-xs">
          <div className="gbs-panel p-5 space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2"><Shield className="w-4 h-4 text-sky-400" /> Verified Identity &amp; Role</h2>
            <div className="space-y-2 text-slate-300">
              <div className="flex items-center gap-2"><Mail className="w-3.5 h-3.5 text-slate-400" /> Email: <strong className="text-white">{userRecord.email}</strong></div>
              <div className="flex items-center gap-2"><Phone className="w-3.5 h-3.5 text-slate-400" /> Phone: <strong className="text-white">{userRecord.phone || 'Not provided'}</strong></div>
              <div>Role: <span className="font-mono text-sky-300 font-bold">{userRecord.role_code}</span></div>
              <div>Certification Ref: <span className="font-mono text-slate-200">{userRecord.certification_ref || 'None'}</span></div>
              <div>Approval Status: <strong className="text-amber-300">{userRecord.approval_status}</strong></div>
              <div>Account Status: <strong className="text-emerald-300">{userRecord.account_status}</strong></div>
              <div className="flex items-center gap-2"><Calendar className="w-3.5 h-3.5 text-slate-400" /> Registered: <span className="font-mono">{userRecord.created_at ? new Date(userRecord.created_at).toLocaleString() : '—'}</span></div>
              <div className="text-[11px] text-slate-400 pt-2 border-t border-slate-800">
                Provenance Source: <span className="font-mono text-slate-200">{userRecord.record_source || 'APPLICATION'}</span> · Env: <span className="font-mono text-slate-200">{userRecord.app_environment || '—'}</span>
              </div>
            </div>
          </div>

          <div className="gbs-panel p-5 space-y-3">
            <h2 className="text-sm font-bold text-white">Organization Administrator Actions</h2>
            <p className="text-slate-400">All approvals and account state transitions are audited and dynamically reflected in PostgreSQL role counts.</p>
            <div className="flex flex-wrap gap-2 pt-2">
              {userRecord.approval_status === 'PENDING_REVIEW' && userRecord.role_code !== 'TENANT_ADMIN' && (
                <>
                  <button onClick={() => handleApproval('APPROVED')} className="gbs-btn-primary text-xs">
                    <UserCheck className="w-4 h-4" /> Approve &amp; Activate
                  </button>
                  <button onClick={() => handleApproval('REJECTED')} className="gbs-btn-danger text-xs">
                    <UserX className="w-4 h-4" /> Reject Registration
                  </button>
                </>
              )}
              {userRecord.account_status !== 'ACTIVE' && userRecord.approval_status === 'APPROVED' && (
                <button onClick={() => handleStatus('ACTIVE')} className="gbs-btn-primary text-xs">Activate Account</button>
              )}
              {userRecord.account_status === 'ACTIVE' && userRecord.role_code !== 'TENANT_ADMIN' && (
                <button onClick={() => handleStatus('DISABLED')} className="gbs-btn-danger text-xs">Disable Account</button>
              )}
            </div>
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
