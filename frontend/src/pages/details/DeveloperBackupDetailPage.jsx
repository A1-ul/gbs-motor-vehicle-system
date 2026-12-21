import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { HardDrive, Download, ShieldCheck } from 'lucide-react';
import DetailPageLayout from '../../layouts/DetailPageLayout';
import EmptyState from '../../components/EmptyState';
import { apiRequest, downloadProtectedFile } from '../../services/api';

export default function DeveloperBackupDetailPage() {
  const { backupId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await apiRequest(`/dev-control/backups/${backupId}`, { isDeveloper: true });
      setData(res);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [backupId]);

  useEffect(() => {
    load();
  }, [load]);

  const b = data?.backup;

  const handleVerify = async () => {
    setErr('');
    try {
      const res = await apiRequest(`/dev-control/backups/${backupId}/verify-restore`, { method: 'POST', isDeveloper: true, body: {} });
      setMsg(`Scratch-schema test-restore result: ${res.verificationStatus}.`);
      await load();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <DetailPageLayout
      title={b ? `Encrypted Backup ${b.id.slice(0, 8)}` : 'Backup Archive Details'}
      subtitle={b ? `${b.backup_type} • ${b.storage_location} • ${b.verification_status}` : 'Persistent encrypted backup record'}
      breadcrumbs={[
        { label: 'Developer Control Center', to: '/gbs-dev-portal' },
        { label: 'Backups', to: '/gbs-dev-portal?tab=backups' },
        { label: b ? b.id.slice(0, 8) : 'Backup Details' }
      ]}
      fallbackTo="/gbs-dev-portal?tab=backups"
      isDeveloper={true}
      loading={loading}
      error={err}
      isEmpty={!loading && !b}
      onRefresh={load}
      headerActions={b && (
        <>
          <button onClick={handleVerify} className="gbs-btn-secondary py-1.5 px-3 text-xs"><ShieldCheck className="w-3.5 h-3.5" /> Verify Restore</button>
          <button onClick={() => downloadProtectedFile(`/dev-control/backups/${b.id}/download`, `gbs-backup-${b.id.slice(0, 8)}.enc`, true)} className="gbs-btn-primary py-1.5 px-3 text-xs">
            <Download className="w-3.5 h-3.5" /> Download .enc
          </button>
        </>
      )}
    >
      {msg && <div className="p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-200">{msg}</div>}
      {b && (
        <div className="space-y-6 text-xs">
          <div className="gbs-panel p-5 space-y-2">
            <div className="flex items-center gap-2 text-sky-400 font-bold text-sm"><HardDrive className="w-4 h-4" /> Archive Metadata</div>
            <div className="grid sm:grid-cols-2 gap-2 text-slate-300 font-mono">
              <div>Format: <strong className="text-white">{b.payload_format || 'V1'}</strong></div>
              <div>Algorithm: <strong className="text-emerald-300">{b.encryption_algorithm}</strong></div>
              <div>Storage: <strong className="text-sky-300">{b.storage_location}</strong></div>
              <div>Size: <strong className="text-white">{b.file_size_bytes} bytes</strong></div>
              <div>Tables / Rows: <strong className="text-white">{b.table_count ?? '—'} tables / {b.total_row_count ?? '—'} rows</strong></div>
              <div>Environment: <strong className="text-amber-300">{b.app_environment || '—'}</strong></div>
              <div className="sm:col-span-2">SHA-256: <strong className="text-emerald-300 break-all">{b.sha256_checksum}</strong></div>
            </div>
          </div>

          <div className="gbs-panel p-4 space-y-3">
            <h3 className="font-bold text-white text-sm">Scratch-Schema Recovery Validations ({(data.validations || []).length})</h3>
            {(data.validations || []).length === 0 ? (
              <EmptyState title="No records available" description="No scratch-schema test-restore runs recorded yet for this archive." />
            ) : (
              data.validations.map((v) => (
                <div key={v.id} className="p-3 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                  <div className="font-mono text-emerald-300">
                    Checksum: {String(v.checksum_matched)} • Decrypted: {String(v.decryption_verified)} • Test-Restore: {String(v.restore_test_passed)} ({v.restored_table_count} tables)
                  </div>
                  <div className="text-slate-300">{v.notes}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </DetailPageLayout>
  );
}
