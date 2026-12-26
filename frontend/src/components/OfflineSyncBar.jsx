import React, { useCallback, useEffect, useState } from 'react';
import { Wifi, WifiOff, RefreshCw, Download, AlertTriangle, CloudUpload, Save } from 'lucide-react';
import {
  getOfflineQueue,
  getLastCloudSyncReceipt,
  enqueueOfflineNote,
  exportOfflineBackupSnapshot,
  importOfflineBackupSnapshot,
  subscribeOfflineQueue,
  syncOfflineQueueNow
} from '../services/offlineQueue';
import {
  subscribeConnectionState,
  onCentralEngineRecovered,
  probeCentralEngineNow
} from '../services/connectionMonitor';
import {
  getPwaInstallState,
  subscribePwaInstallState,
  triggerPwaInstall,
  applyPwaLiveUpgrade
} from '../services/pwaInstall';

/**
 * Intelligent Central Engine Connection Status, Offline Work Vault & Automatic Cloud Backup Bar
 * (REQ-091, REQ-092 & Procedures 34–35).
 */
export default function OfflineSyncBar() {
  const [conn, setConn] = useState({
    frontendStatus: typeof navigator === 'undefined' ? 'ONLINE' : (navigator.onLine ? 'ONLINE' : 'OFFLINE'),
    centralEngineStatus: 'ONLINE',
    databaseStatus: 'CONNECTED',
    overallState: typeof navigator === 'undefined' ? 'ONLINE' : (navigator.onLine ? 'ONLINE' : 'OFFLINE'),
    apiResponseTimeMs: null
  });
  const [queuedCount, setQueuedCount] = useState(() => getOfflineQueue().length);
  const [lastReceipt, setLastReceipt] = useState(() => getLastCloudSyncReceipt());
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [pwaState, setPwaState] = useState(() => getPwaInstallState());
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');

  const runSync = useCallback(async () => {
    if (getOfflineQueue().length === 0) return;
    setSyncing(true);
    setSyncMsg('');
    try {
      const res = await syncOfflineQueueNow();
      setLastReceipt(getLastCloudSyncReceipt());
      setSyncMsg(
        `Cloud backup synced: ${res.syncedCount} saved${res.deduplicatedCount ? `, ${res.deduplicatedCount} deduplicated` : ''}${res.cloudBackupReceiptId ? ` (Receipt: ${res.cloudBackupReceiptId})` : ''}.`
      );
    } catch (e) {
      setSyncMsg(e.message || 'Offline data preserved locally; cloud backup will retry automatically when online.');
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    const unsubConn = subscribeConnectionState((next) => setConn(next));
    const unsubRecover = onCentralEngineRecovered(() => {
      runSync();
    });
    const unsubQueue = subscribeOfflineQueue(() => {
      setQueuedCount(getOfflineQueue().length);
      setLastReceipt(getLastCloudSyncReceipt());
    });
    const unsubPwa = subscribePwaInstallState(setPwaState);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (!reg) return;
        reg.addEventListener('updatefound', () => {
          reg.update().catch(() => {});
        });
      }).catch(() => {});
    }

    return () => {
      unsubConn();
      unsubRecover();
      unsubQueue();
      unsubPwa();
    };
  }, [runSync]);

  const handleInstallPwa = async () => {
    const res = await triggerPwaInstall();
    if (res.outcome === 'accepted') {
      setSyncMsg('GBS UIMDES installed cleanly on this device with automatic live upgrades enabled.');
    }
  };

  const handleSaveOfflineNote = (e) => {
    e.preventDefault();
    if (!noteBody.trim()) return;
    enqueueOfflineNote({
      title: noteTitle.trim() || 'Offline Field Diagnostic Note',
      notes: noteBody.trim(),
      itemType: 'DIAGNOSTIC_NOTE'
    });
    setNoteTitle('');
    setNoteBody('');
    setShowNoteForm(false);
    setSyncMsg('Saved to local Offline Vault — will automatically back up to cloud host once Central Engine is ONLINE.');
  };

  const handleImportOfflineBackup = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = importOfflineBackupSnapshot(text);
      setSyncMsg(
        `Restored ${res.importedCount} offline record(s)${res.skippedDuplicates ? ` (${res.skippedDuplicates} duplicates skipped)` : ''}. ${conn.overallState === 'ONLINE' ? 'Ready to sync to cloud host.' : 'Stored safely for auto-sync when online.'}`
      );
    } catch (err) {
      setSyncMsg(err.message || 'Unable to import offline backup snapshot.');
    }
  };

  const handleUpgradeApp = () => {
    applyPwaLiveUpgrade();
  };

  const isOnline = conn.overallState === 'ONLINE';
  const isDegraded = conn.overallState === 'DEGRADED';

  if (isOnline && queuedCount === 0 && !syncMsg && !pwaState.canNativeInstall && !pwaState.updateAvailable && !showNoteForm) {
    return null;
  }

  return (
    <div className={`px-4 py-2 border-b text-[11px] space-y-2 ${
      isOnline
        ? 'bg-slate-900/95 border-slate-800 text-slate-200'
        : (isDegraded
            ? 'bg-amber-950/80 border-amber-500/40 text-amber-100'
            : 'bg-rose-950/85 border-rose-500/40 text-rose-100')
    }`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isOnline && <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
          {isDegraded && <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
          {!isOnline && !isDegraded && <WifiOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
          <span>
            {isOnline && (
              syncMsg || `Central Engine ONLINE (${conn.apiResponseTimeMs ?? '—'}ms) • ${queuedCount} local record(s) ready for cloud backup`
            )}
            {isDegraded && (
              `CENTRAL ENGINE DEGRADED / RECONNECTING (Engine: ${conn.centralEngineStatus}, DB: ${conn.databaseStatus}) — Working safely; ${queuedCount} local item(s) protected.`
            )}
            {!isOnline && !isDegraded && (
              `OFFLINE WORK MODE — All saved readings & field notes (${queuedCount} queued) are preserved locally and auto-backup to cloud host when connection returns.`
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!isOnline && (
            <button type="button" onClick={() => probeCentralEngineNow()} className="gbs-btn-secondary py-1 px-2 text-[11px]">
              <RefreshCw className={`w-3 h-3 ${conn.probing ? 'animate-spin' : ''}`} /> Reconnect
            </button>
          )}
          <button type="button" onClick={() => setShowNoteForm((v) => !v)} className="gbs-btn-secondary py-1 px-2 text-[11px]">
            <Save className="w-3 h-3" /> Save Offline Note
          </button>
          {queuedCount > 0 && (
            <button type="button" onClick={() => exportOfflineBackupSnapshot()} className="gbs-btn-secondary py-1 px-2 text-[11px]">
              <Download className="w-3 h-3" /> Local Backup (.json)
            </button>
          )}
          <label className="gbs-btn-secondary py-1 px-2 text-[11px] cursor-pointer inline-flex items-center gap-1">
            <CloudUpload className="w-3 h-3" />
            <span>Import Backup</span>
            <input type="file" accept=".json,application/json" onChange={handleImportOfflineBackup} className="hidden" />
          </label>
          {isOnline && queuedCount > 0 && (
            <button type="button" onClick={runSync} disabled={syncing} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
              <CloudUpload className={`w-3 h-3 ${syncing ? 'animate-pulse' : ''}`} />
              <span>{syncing ? 'Backing Up to Cloud...' : `Sync & Cloud Backup (${queuedCount})`}</span>
            </button>
          )}
          {pwaState.canNativeInstall && !pwaState.isInstalled && (
            <button type="button" onClick={handleInstallPwa} className="gbs-btn-secondary py-1 px-2.5 text-[11px] border-sky-500/40 text-sky-300">
              <Download className="w-3 h-3" /> Install App
            </button>
          )}
          {pwaState.updateAvailable && (
            <button type="button" onClick={handleUpgradeApp} className="px-2.5 py-1 rounded bg-[#D49A2A] hover:brightness-110 text-[#28050A] font-bold text-[11px]">
              Upgrade App Ready (Reload)
            </button>
          )}
        </div>
      </div>

      {lastReceipt && isOnline && queuedCount === 0 && syncMsg && (
        <div className="font-mono text-[10px] text-emerald-300/90">
          Last Cloud Backup Receipt: {lastReceipt.cloudBackupReceiptId} · {new Date(lastReceipt.syncedAt).toLocaleString()}
        </div>
      )}

      {showNoteForm && (
        <form onSubmit={handleSaveOfflineNote} className="pt-2 border-t border-slate-700/60 flex flex-wrap gap-2 items-center">
          <input
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Title (e.g., Engine bay inspection)"
            className="gbs-input py-1 text-xs w-56"
          />
          <input
            required
            value={noteBody}
            onChange={(e) => setNoteBody(e.target.value)}
            placeholder="Record offline diagnostic findings, measurements or repair steps..."
            className="gbs-input py-1 text-xs flex-1 min-w-[220px]"
          />
          <button type="submit" className="gbs-btn-primary py-1 px-3 text-xs">Save to Local Vault</button>
          <button type="button" onClick={() => setShowNoteForm(false)} className="gbs-btn-secondary py-1 px-2 text-xs">Cancel</button>
        </form>
      )}
    </div>
  );
}
