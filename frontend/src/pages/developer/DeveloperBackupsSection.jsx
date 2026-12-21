import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { HardDrive, Download, ShieldCheck, RotateCcw, ArrowRight } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../services/api';
import EmptyState from '../../components/EmptyState';

export default function DeveloperBackupsSection({ backups = [], restoreOperations = [], onRefresh, onFeedback, onError }) {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const [creating, setCreating] = useState(false);
  const [verifyingId, setVerifyingId] = useState('');
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [restoreForm, setRestoreForm] = useState({ totpCode: '', confirmationPhrase: '', reason: '' });

  const handleCreateBackup = async () => {
    setCreating(true);
    onError('');
    try {
      const res = await apiRequest('/dev-control/backups', {
        method: 'POST',
        isDeveloper: true,
        body: { backupType: 'DATABASE', triggerMode: 'MANUAL' }
      });
      onFeedback(`Created encrypted DB-archived backup ${res.backup.id.slice(0, 8)} (${res.backup.table_count} tables, ${res.backup.total_row_count} rows). Click Verify Restore to run scratch-schema validation.`);
      await onRefresh();
    } catch (e) {
      onError(e.message);
    } finally {
      setCreating(false);
    }
  };

  const handleVerify = async (backupId) => {
    setVerifyingId(backupId);
    onError('');
    try {
      const res = await apiRequest(`/dev-control/backups/${backupId}/verify-restore`, {
        method: 'POST',
        isDeveloper: true,
        body: {}
      });
      onFeedback(`Backup ${backupId.slice(0, 8)} verification status: ${res.verificationStatus} (${res.validation?.restored_table_count ?? 0} tables scratch-restored & rolled back cleanly).`);
      await onRefresh();
    } catch (e) {
      onError(e.message);
    } finally {
      setVerifyingId('');
    }
  };

  const handleDownload = async (backup) => {
    onError('');
    try {
      await downloadProtectedFile(
        `/dev-control/backups/${backup.id}/download`,
        `gbs-backup-${backup.id.slice(0, 8)}.enc`,
        true
      );
      onFeedback(`Downloaded encrypted AES-256-GCM archive for ${backup.id.slice(0, 8)}.`);
    } catch (e) {
      onError(e.message);
    }
  };

  const handleExecuteRestore = async (e) => {
    e.preventDefault();
    if (!restoreTarget) return;
    onError('');
    try {
      const res = await apiRequest(`/dev-control/backups/${restoreTarget.id}/restore`, {
        method: 'POST',
        isDeveloper: true,
        body: restoreForm
      });
      onFeedback(`Database restore COMPLETED (${res.tablesRestored} tables, ${res.rowsRestored} rows). Automatic PRE_RESTORE safety backup: ${res.preRestoreBackupId.slice(0, 8)}.`);
      setRestoreTarget(null);
      setRestoreForm({ totpCode: '', confirmationPhrase: '', reason: '' });
      await onRefresh();
    } catch (ex) {
      onError(ex.message);
      await onRefresh();
    }
  };

  return (
    <div className="space-y-6 text-xs">
      <div className="gbs-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sky-400 font-bold text-sm">
            <HardDrive className="w-4 h-4" />
            <span>Persistent AES-256-GCM Database Backups ({backups.length})</span>
          </div>
          <button disabled={creating} onClick={handleCreateBackup} className="gbs-btn-primary py-1.5 px-3 text-xs">
            {creating ? 'Creating Encrypted Archive...' : 'Create Encrypted DB Backup'}
          </button>
        </div>

        {restoreTarget && (
          <form onSubmit={handleExecuteRestore} className="p-4 rounded-xl bg-red-950/40 border border-red-500/40 space-y-3">
            <div className="font-bold text-red-200 text-sm">
              Authorized Protected Restore — Backup {restoreTarget.id.slice(0, 8)}
            </div>
            <p className="text-red-200/80">
              Requires exact confirmation phrase <code className="font-mono bg-red-900/60 px-1.5 py-0.5 rounded">RESTORE {restoreTarget.id.slice(0, 8)}</code>, a reason (min 10 chars), and your live 6-digit TOTP MFA code. An automatic PRE_RESTORE backup is taken first.
            </p>
            <div className="grid sm:grid-cols-3 gap-2">
              <div>
                <label className="gbs-label">Confirmation Phrase</label>
                <input required value={restoreForm.confirmationPhrase} onChange={(e) => setRestoreForm((p) => ({ ...p, confirmationPhrase: e.target.value }))} placeholder={`RESTORE ${restoreTarget.id.slice(0, 8)}`} className="gbs-input font-mono" />
              </div>
              <div>
                <label className="gbs-label">6-Digit TOTP MFA</label>
                <input required value={restoreForm.totpCode} onChange={(e) => setRestoreForm((p) => ({ ...p, totpCode: e.target.value }))} className="gbs-input font-mono" />
              </div>
              <div>
                <label className="gbs-label">Restore Reason</label>
                <input required value={restoreForm.reason} onChange={(e) => setRestoreForm((p) => ({ ...p, reason: e.target.value }))} placeholder="Explain authorized recovery reason..." className="gbs-input" />
              </div>
            </div>
            <div className="flex gap-2">
              <button type="submit" className="gbs-btn-danger py-1.5 px-3 text-xs">Execute Authorized Restore</button>
              <button type="button" onClick={() => setRestoreTarget(null)} className="gbs-btn-secondary py-1.5 px-3 text-xs">Cancel</button>
            </div>
          </form>
        )}

        {backups.length === 0 ? (
          <EmptyState title="No records available" description="No encrypted backups stored yet. Click Create Encrypted DB Backup to archive the full database." />
        ) : (
          <div className="space-y-2">
            {backups.map((b) => (
              <div key={b.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="font-mono font-bold text-white">
                    {b.backup_type} [{b.trigger_mode}] · {b.storage_location || 'LOCAL_FILE'} · {b.file_size_bytes} B
                  </div>
                  <div className="text-slate-400">
                    Tables: {b.table_count ?? '—'} · Rows: {b.total_row_count ?? '—'} · Env: {b.app_environment || '—'} · Created: {new Date(b.created_at).toLocaleString()}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`px-2 py-0.5 rounded font-mono font-bold ${b.verification_status === 'VERIFIED' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
                    {b.verification_status}
                  </span>
                  <Link to={`/gbs-dev-portal/backups/${b.id}`} state={{ from: currentUrl }} className="gbs-btn-secondary py-1 px-2 text-[11px]">
                    Details <ArrowRight className="w-3 h-3" />
                  </Link>
                  <button disabled={verifyingId === b.id} onClick={() => handleVerify(b.id)} className="gbs-btn-secondary py-1 px-2 text-[11px]">
                    <ShieldCheck className="w-3.5 h-3.5" /> {verifyingId === b.id ? 'Testing...' : 'Verify Restore'}
                  </button>
                  <button onClick={() => handleDownload(b)} className="gbs-btn-secondary py-1 px-2 text-[11px]">
                    <Download className="w-3.5 h-3.5" /> .enc
                  </button>
                  {b.verification_status === 'VERIFIED' && (
                    <button onClick={() => setRestoreTarget(b)} className="gbs-btn-danger py-1 px-2 text-[11px]">
                      <RotateCcw className="w-3.5 h-3.5" /> Restore
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="gbs-panel p-4 space-y-2">
        <h4 className="font-bold text-white text-sm">Audited Restore Operations History ({restoreOperations.length})</h4>
        {restoreOperations.length === 0 ? (
          <EmptyState title="No records available" description="No database restore operations have been executed." />
        ) : (
          <div className="space-y-1.5">
            {restoreOperations.map((op) => (
              <div key={op.id} className="p-2.5 rounded bg-slate-950/75 border border-slate-800 flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-mono font-bold text-sky-300">{op.status}</span> — <span className="text-slate-200">{op.reason}</span>
                  {op.error && <div className="text-red-300 text-[11px]">{op.error}</div>}
                </div>
                <span className="text-slate-400 font-mono">{new Date(op.created_at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
