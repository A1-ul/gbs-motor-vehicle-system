/**
 * GBS Intelligent Central Engine Connection Monitor (Procedure 34)
 * - Independently monitors Frontend network status, Backend Central Engine status, and PostgreSQL Database status
 * - Prevents false offline notifications via failure debouncing (1 transient blip = DEGRADED/RECONNECTING, >=2 confirmed failures or browser offline = OFFLINE)
 * - Controlled exponential backoff retry (3s -> 6s -> 12s -> 24s -> 30s) + steady 30s heartbeat when healthy
 * - Emits 'gbs-central-engine-recovered' whenever transitioning back to ONLINE so offline data auto-syncs & backs up to cloud
 */

const HEALTH_ENDPOINT = '/api/v1/health/central-engine';
const PROBE_TIMEOUT_MS = 8000;
const HEALTHY_INTERVAL_MS = 30000;
const BACKOFF_SCHEDULE_MS = [3000, 6000, 12000, 24000, 30000];
const MAX_RECENT_ERRORS = 15;
const RECOVERY_EVENT = 'gbs-central-engine-recovered';

const listeners = new Set();
let pollTimer = null;
let started = false;
let inFlightProbe = null;

const state = {
  frontendStatus: typeof navigator === 'undefined' ? 'ONLINE' : (navigator.onLine ? 'ONLINE' : 'OFFLINE'),
  centralEngineStatus: typeof navigator === 'undefined' ? 'ONLINE' : (navigator.onLine ? 'ONLINE' : 'OFFLINE'),
  databaseStatus: 'UNKNOWN',
  overallState: typeof navigator === 'undefined' ? 'ONLINE' : (navigator.onLine ? 'ONLINE' : 'OFFLINE'),
  apiResponseTimeMs: null,
  databaseLatencyMs: null,
  lastSuccessfulConnectionAt: null,
  lastFailureReason: null,
  serverUptimeSeconds: null,
  poolAlertLevel: 'HEALTHY',
  consecutiveFailures: 0,
  nextRetryDelayMs: HEALTHY_INTERVAL_MS,
  probing: false,
  recentConnectionErrors: []
};

function notify() {
  const snapshot = getConnectionState();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch (_) {
      // ignore subscriber errors
    }
  }
}

function recordError(code, message) {
  const entry = {
    timestamp: new Date().toISOString(),
    code: code || 'CONNECTION_ERROR',
    message: String(message || 'Connection check failed').slice(0, 220),
    overallState: state.overallState
  };
  state.lastFailureReason = `${entry.code}: ${entry.message}`;
  state.recentConnectionErrors = [entry, ...state.recentConnectionErrors].slice(0, MAX_RECENT_ERRORS);
}

function scheduleNextProbe(delayMs) {
  if (typeof window === 'undefined') return;
  if (pollTimer) clearTimeout(pollTimer);
  state.nextRetryDelayMs = delayMs;
  pollTimer = setTimeout(() => {
    probeCentralEngineNow();
  }, delayMs);
}

export function getConnectionState() {
  return {
    ...state,
    recentConnectionErrors: [...state.recentConnectionErrors]
  };
}

export async function probeCentralEngineNow() {
  if (inFlightProbe) return inFlightProbe;

  const browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  const previousOverall = state.overallState;
  state.frontendStatus = browserOnline ? 'ONLINE' : 'OFFLINE';

  if (!browserOnline) {
    state.centralEngineStatus = 'OFFLINE';
    state.databaseStatus = 'DISCONNECTED';
    state.overallState = 'OFFLINE';
    state.consecutiveFailures += 1;
    recordError('BROWSER_OFFLINE', 'Device network interface is offline (operating in local Offline Mode).');
    notify();
    scheduleNextProbe(BACKOFF_SCHEDULE_MS[Math.min(state.consecutiveFailures - 1, BACKOFF_SCHEDULE_MS.length - 1)]);
    return getConnectionState();
  }

  state.probing = true;
  notify();

  inFlightProbe = (async () => {
    const startedAt = Date.now();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS) : null;

    try {
      const res = await fetch(HEALTH_ENDPOINT, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: controller ? controller.signal : undefined
      });
      if (timeoutId) clearTimeout(timeoutId);

      const elapsedMs = Date.now() - startedAt;
      state.apiResponseTimeMs = elapsedMs;

      if (!res.ok) {
        throw Object.assign(new Error(`Central Engine returned HTTP ${res.status}`), { code: `HTTP_${res.status}` });
      }

      const data = await res.json();
      state.centralEngineStatus = data.centralEngineStatus || 'ONLINE';
      state.databaseStatus = data.databaseStatus || 'CONNECTED';
      state.databaseLatencyMs = data.databaseLatencyMs ?? null;
      state.serverUptimeSeconds = data.uptimeSeconds ?? null;
      state.poolAlertLevel = data.poolAlertLevel || 'HEALTHY';
      state.overallState = data.overallState || (state.databaseStatus === 'CONNECTED' ? 'ONLINE' : 'DEGRADED');

      if (state.overallState === 'ONLINE') {
        state.consecutiveFailures = 0;
        state.lastSuccessfulConnectionAt = new Date().toISOString();
        if (previousOverall !== 'ONLINE' && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(RECOVERY_EVENT, { detail: getConnectionState() }));
        }
        scheduleNextProbe(HEALTHY_INTERVAL_MS);
      } else {
        // Backend Central Engine responded truthfully that DB or pool is DEGRADED
        state.consecutiveFailures += 1;
        recordError('CENTRAL_ENGINE_DEGRADED', data.failureReason || `Database status: ${state.databaseStatus}`);
        const backoff = BACKOFF_SCHEDULE_MS[Math.min(state.consecutiveFailures - 1, BACKOFF_SCHEDULE_MS.length - 1)];
        scheduleNextProbe(backoff);
      }
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      state.apiResponseTimeMs = Date.now() - startedAt;
      state.consecutiveFailures += 1;

      const isTimeout = err && err.name === 'AbortError';
      const code = isTimeout ? 'HEALTH_PROBE_TIMEOUT' : (err?.code || 'NETWORK_ERROR');
      const message = isTimeout
        ? `Central Engine health probe timed out after ${PROBE_TIMEOUT_MS / 1000}s (retrying automatically).`
        : (err?.message || 'Unable to reach Central Engine.');

      // FALSE-OFFLINE PREVENTION:
      // 1 single transient failure transitions to DEGRADED (reconnecting); >= 2 confirmed failures transition to OFFLINE.
      if (state.consecutiveFailures === 1) {
        state.centralEngineStatus = 'DEGRADED';
        state.overallState = 'DEGRADED';
      } else {
        state.centralEngineStatus = 'OFFLINE';
        state.databaseStatus = 'DISCONNECTED';
        state.overallState = 'OFFLINE';
      }

      recordError(code, message);
      const backoff = BACKOFF_SCHEDULE_MS[Math.min(state.consecutiveFailures - 1, BACKOFF_SCHEDULE_MS.length - 1)];
      scheduleNextProbe(backoff);
    } finally {
      state.probing = false;
      inFlightProbe = null;
      notify();
    }

    return getConnectionState();
  })();

  return inFlightProbe;
}

export function startConnectionMonitor() {
  if (started || typeof window === 'undefined') return;
  started = true;

  window.addEventListener('online', () => {
    state.frontendStatus = 'ONLINE';
    probeCentralEngineNow();
  });

  window.addEventListener('offline', () => {
    state.frontendStatus = 'OFFLINE';
    state.centralEngineStatus = 'OFFLINE';
    state.databaseStatus = 'DISCONNECTED';
    state.overallState = 'OFFLINE';
    recordError('BROWSER_OFFLINE', 'Browser detected offline network state.');
    notify();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      probeCentralEngineNow();
    }
  });

  probeCentralEngineNow();
}

export function subscribeConnectionState(handler) {
  listeners.add(handler);
  startConnectionMonitor();
  handler(getConnectionState());
  return () => {
    listeners.delete(handler);
  };
}

export function onCentralEngineRecovered(handler) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(RECOVERY_EVENT, handler);
  return () => window.removeEventListener(RECOVERY_EVENT, handler);
}
