import { apiRequest } from './api';

const QUEUE_KEY = 'gbs_offline_reading_queue_v1';
const LAST_RECEIPT_KEY = 'gbs_offline_last_receipt_v1';
const EVENT_NAME = 'gbs-offline-queue-updated';

function emitUpdate() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  }
}

export function getOfflineQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

export function getLastCloudSyncReceipt() {
  try {
    const raw = localStorage.getItem(LAST_RECEIPT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export function enqueueOfflineReading(itemType, payload) {
  const queue = getOfflineQueue();
  const entry = {
    localId: `OFF-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    itemType,
    payload,
    capturedAt: new Date().toISOString()
  };
  queue.push(entry);
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch (_) {
    // ignore quota errors
  }
  emitUpdate();
  return entry;
}

export function enqueueOfflineNote({ title, notes, severity = 'INFO', machineId = null, itemType = 'DIAGNOSTIC_NOTE' }) {
  return enqueueOfflineReading(itemType, {
    title: String(title || 'Offline Diagnostic Field Note').trim(),
    notes: String(notes || '').trim(),
    severity,
    machineId: machineId || undefined
  });
}

export function clearSyncedOfflineItems(syncedLocalIds = []) {
  const idSet = new Set(syncedLocalIds);
  const remaining = getOfflineQueue().filter((item) => !idSet.has(item.localId));
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
  } catch (_) {
    // ignore
  }
  emitUpdate();
  return remaining;
}

export function exportOfflineBackupSnapshot() {
  if (typeof window === 'undefined') return null;
  const queue = getOfflineQueue();
  const snapshot = {
    format: 'GBS_UIMDES_OFFLINE_BACKUP_V1',
    exportedAt: new Date().toISOString(),
    itemCount: queue.length,
    lastCloudSyncReceipt: getLastCloudSyncReceipt(),
    items: queue
  };
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `gbs-offline-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
  return snapshot;
}

/**
 * Restores a previously exported GBS offline JSON backup into the local queue
 * with strict format validation and localId deduplication before cloud sync.
 */
export function importOfflineBackupSnapshot(rawJsonText) {
  const parsed = typeof rawJsonText === 'string' ? JSON.parse(rawJsonText) : rawJsonText;
  if (!parsed || parsed.format !== 'GBS_UIMDES_OFFLINE_BACKUP_V1' || !Array.isArray(parsed.items)) {
    throw new Error('Invalid offline backup file. Expected GBS_UIMDES_OFFLINE_BACKUP_V1 JSON snapshot.');
  }
  const existing = getOfflineQueue();
  const existingIds = new Set(existing.map((i) => i.localId));
  let importedCount = 0;
  let skippedDuplicates = 0;

  for (const item of parsed.items) {
    if (!item || !item.localId || !item.itemType || !item.payload) continue;
    if (existingIds.has(item.localId)) {
      skippedDuplicates += 1;
      continue;
    }
    existing.push({
      localId: String(item.localId),
      itemType: String(item.itemType),
      payload: item.payload,
      capturedAt: item.capturedAt || new Date().toISOString()
    });
    existingIds.add(item.localId);
    importedCount += 1;
  }

  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(existing));
  } catch (_) {
    // ignore quota errors
  }
  emitUpdate();
  return { importedCount, skippedDuplicates, totalQueued: existing.length };
}

export async function syncOfflineQueueNow(deviceLabel = 'GBS PWA Device') {
  const queue = getOfflineQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, deduplicatedCount: 0, failedCount: 0, remaining: 0, cloudBackupReceiptId: null };
  }
  const res = await apiRequest('/engineering/offline-sync', {
    method: 'POST',
    body: { deviceLabel, queuedItems: queue }
  });
  const clearedIds = (res.results || [])
    .filter((r) => r.status === 'SYNCED' || r.status === 'DEDUPLICATED')
    .map((r) => r.localId);
  const remaining = clearSyncedOfflineItems(clearedIds);

  const receipt = {
    cloudBackupReceiptId: res.cloudBackupReceiptId || null,
    cloudHost: res.cloudHost || 'POSTGRESQL_CLOUD_PERSISTENT',
    syncedCount: res.syncedCount || 0,
    deduplicatedCount: res.deduplicatedCount || 0,
    failedCount: res.failedCount || 0,
    syncedAt: res.syncedAt || new Date().toISOString()
  };
  try {
    localStorage.setItem(LAST_RECEIPT_KEY, JSON.stringify(receipt));
  } catch (_) {
    // ignore
  }
  emitUpdate();

  return {
    ...receipt,
    remaining: remaining.length,
    results: res.results || []
  };
}

export function subscribeOfflineQueue(handler) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(EVENT_NAME, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(EVENT_NAME, handler);
    window.removeEventListener('storage', handler);
  };
}
