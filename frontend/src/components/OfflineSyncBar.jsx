import React, { useEffect, useState } from 'react';
import { Wifi, WifiOff, RefreshCw, Download } from 'lucide-react';
import { getOfflineQueue, subscribeOfflineQueue, syncOfflineQueueNow } from '../services/offlineQueue';

/**
 * Compact PWA Online/Offline Status, Local Queue Cloud Sync & Install App Bar (REQ-091, REQ-092).
 */
export default function OfflineSyncBar() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [queuedCount, setQueuedCount] = useState(() => getOfflineQueue().length);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [installPrompt, setInstallPrompt] = useState(null);

  const runSync = async () => {
    if (getOfflineQueue().length === 0) return;
    setSyncing(true);
    setSyncMsg('');
    try {
      const res = await syncOfflineQueueNow();
      setSyncMsg(`Synced ${res.syncedCount} offline reading(s) to cloud${res.failedCount ? ` (${res.failedCount} pending)` : ''}.`);
    } catch (e) {
      setSyncMsg(e.message || 'Offline sync will retry when online.');
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      runSync();
    };
    const onOffline = () => setOnline(false);
    const onInstallPrompt = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    const unsub = subscribeOfflineQueue(() => setQueuedCount(getOfflineQueue().length));

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onInstallPrompt);
      unsub();
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    setInstallPrompt(null);
  };

  if (online && queuedCount === 0 && !syncMsg && !installPrompt) {
    return null;
  }

  return (
    <div className={`px-4 py-1.5 border-b text-[11px] flex flex-wrap items-center justify-between gap-2 ${
      online ? 'bg-slate-900/90 border-slate-800 text-slate-200' : 'bg-amber-950/90 border-amber-500/40 text-amber-100'
    }`}>
      <div className="flex items-center gap-2">
        {online ? <Wifi className="w-3.5 h-3.5 text-emerald-400" /> : <WifiOff className="w-3.5 h-3.5 text-amber-400" />}
        <span>
          {online
            ? (syncMsg || `PWA Online • ${queuedCount} local reading(s) ready to sync`)
            : `OFFLINE PWA MODE — Readings are queued locally (${queuedCount} pending) and auto-sync when connection returns.`}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {online && queuedCount > 0 && (
          <button type="button" onClick={runSync} disabled={syncing} className="gbs-btn-primary py-1 px-2.5 text-[11px]">
            <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : `Sync ${queuedCount} Now`}</span>
          </button>
        )}
        {installPrompt && (
          <button type="button" onClick={handleInstallPwa} className="gbs-btn-secondary py-1 px-2.5 text-[11px] border-sky-500/40 text-sky-300">
            <Download className="w-3 h-3" /> Install PWA App
          </button>
        )}
      </div>
    </div>
  );
}
