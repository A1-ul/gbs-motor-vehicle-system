import { apiRequest } from './api';

const QUEUE_KEY = 'gbs_offline_reading_queue_v1';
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

export async function syncOfflineQueueNow(deviceLabel = 'GBS PWA Device') {
  const queue = getOfflineQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, failedCount: 0, remaining: 0 };
  }
  const res = await apiRequest('/engineering/offline-sync', {
    method: 'POST',
    body: { deviceLabel, queuedItems: queue }
  });
  const syncedIds = (res.results || [])
    .filter((r) => r.status === 'SYNCED')
    .map((r) => r.localId);
  const remaining = clearSyncedOfflineItems(syncedIds);
  return {
    syncedCount: res.syncedCount || 0,
    failedCount: res.failedCount || 0,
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
