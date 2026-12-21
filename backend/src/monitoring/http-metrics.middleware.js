'use strict';

const MAX_SAMPLES = 500;
const latencySamples = [];
const slowEndpoints = [];

const counters = {
  startedAt: new Date().toISOString(),
  totalRequests: 0,
  status2xx: 0,
  status3xx: 0,
  status4xx: 0,
  status5xx: 0,
  activeInFlight: 0,
  peakInFlight: 0,
  maxLatencyMs: 0
};

function recordSample(entry) {
  latencySamples.push(entry.durationMs);
  if (latencySamples.length > MAX_SAMPLES) {
    latencySamples.shift();
  }
  if (entry.durationMs > counters.maxLatencyMs) {
    counters.maxLatencyMs = entry.durationMs;
  }
  if (entry.durationMs >= 500 || entry.statusCode >= 500) {
    slowEndpoints.unshift(entry);
    if (slowEndpoints.length > 15) {
      slowEndpoints.pop();
    }
  }
}

function percentile(sortedArr, pct) {
  if (sortedArr.length === 0) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.max(0, Math.ceil((pct / 100) * sortedArr.length) - 1));
  return Number(sortedArr[idx].toFixed(2));
}

function httpMetricsMiddleware(req, res, next) {
  const startNs = process.hrtime.bigint();
  counters.activeInFlight += 1;
  if (counters.activeInFlight > counters.peakInFlight) {
    counters.peakInFlight = counters.activeInFlight;
  }

  let finished = false;
  const finalize = () => {
    if (finished) return;
    finished = true;
    counters.activeInFlight = Math.max(0, counters.activeInFlight - 1);
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const statusCode = res.statusCode || 200;

    counters.totalRequests += 1;
    if (statusCode >= 500) counters.status5xx += 1;
    else if (statusCode >= 400) counters.status4xx += 1;
    else if (statusCode >= 300) counters.status3xx += 1;
    else counters.status2xx += 1;

    const cleanPath = String(req.originalUrl || req.url || '/').split('?')[0].slice(0, 120);
    recordSample({
      timestamp: new Date().toISOString(),
      method: req.method,
      path: cleanPath,
      statusCode,
      durationMs: Number(durationMs.toFixed(2))
    });
  };

  res.on('finish', finalize);
  res.on('close', finalize);
  return next();
}

function getHttpMetricsSnapshot() {
  const sorted = [...latencySamples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const avgMs = sorted.length > 0 ? Number((sum / sorted.length).toFixed(2)) : 0;
  const serverErrorRatePct = counters.totalRequests > 0
    ? Number(((counters.status5xx / counters.totalRequests) * 100).toFixed(2))
    : 0;

  return {
    startedAt: counters.startedAt,
    totalRequests: counters.totalRequests,
    activeInFlight: counters.activeInFlight,
    peakInFlight: counters.peakInFlight,
    statusBreakdown: {
      '2xx': counters.status2xx,
      '3xx': counters.status3xx,
      '4xx': counters.status4xx,
      '5xx': counters.status5xx
    },
    failedRequests5xx: counters.status5xx,
    serverErrorRatePercent: serverErrorRatePct,
    latencyMs: {
      sampleCount: sorted.length,
      avg: avgMs,
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      max: Number(counters.maxLatencyMs.toFixed(2))
    },
    recentSlowOrErrorRequests: slowEndpoints.slice(0, 10)
  };
}

function resetHttpMetrics() {
  latencySamples.length = 0;
  slowEndpoints.length = 0;
  counters.totalRequests = 0;
  counters.status2xx = 0;
  counters.status3xx = 0;
  counters.status4xx = 0;
  counters.status5xx = 0;
  counters.activeInFlight = 0;
  counters.peakInFlight = 0;
  counters.maxLatencyMs = 0;
  counters.startedAt = new Date().toISOString();
}

module.exports = {
  httpMetricsMiddleware,
  getHttpMetricsSnapshot,
  resetHttpMetrics
};
