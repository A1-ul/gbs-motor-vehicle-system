const API_BASE = '/api/v1';
const DEFAULT_TIMEOUT_MS = 25000;
const inFlightGetRequests = new Map();

export function getStoredToken(isDeveloper = false) {
  return sessionStorage.getItem(isDeveloper ? 'gbs_dev_token' : 'gbs_access_token') || '';
}

function reportClientError({ sourceLayer = 'FRONTEND', httpMethod = 'GET', requestPath = '', httpStatus = 500, errorCode = 'CLIENT_API_ERROR', message = '' }) {
  if (String(requestPath).includes('/health/client-errors')) return;
  try {
    fetch(`${API_BASE}/health/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceLayer,
        httpMethod: String(httpMethod || 'GET').slice(0, 12),
        requestPath: String(requestPath || '/').split('?')[0].slice(0, 255),
        httpStatus,
        errorCode: String(errorCode || 'CLIENT_API_ERROR').slice(0, 80),
        message: String(message || 'API error').slice(0, 800)
      })
    }).catch(() => {});
  } catch {
    // Non-blocking telemetry
  }
}

export async function apiRequest(
  path,
  { method = 'GET', body = null, token = null, isDeveloper = false, isFormData = false, timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) {
  const url = path.startsWith('http') || path.startsWith('/api/') ? path : `${API_BASE}${path}`;
  const authToken = token || getStoredToken(isDeveloper);
  const upperMethod = String(method || 'GET').toUpperCase();
  const dedupeKey = upperMethod === 'GET' ? `${isDeveloper ? 'DEV' : 'USR'}:${authToken.slice(-12)}:${url}` : null;

  if (dedupeKey && inFlightGetRequests.has(dedupeKey)) {
    return inFlightGetRequests.get(dedupeKey);
  }

  const execute = async () => {
    const headers = {};
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    if (isDeveloper) {
      headers['X-GBS-Mode'] = 'LIVE_PRODUCTION';
      headers['X-System-Mode'] = 'LIVE_PRODUCTION';
    } else if (sessionStorage.getItem('gbs_demo_sandbox')) {
      headers['X-GBS-Mode'] = 'demo';
    }
    if (!isFormData && body !== null) {
      headers['Content-Type'] = 'application/json';
    }

    if (typeof window !== 'undefined') {
      window.__gbsInFlightRequests = (window.__gbsInFlightRequests || 0) + 1;
      window.__gbsLastNetworkActivityAt = Date.now();
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timerId = controller && timeoutMs > 0
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;

    let res;
    try {
      res = await fetch(url, {
        method: upperMethod,
        headers,
        body: body === null ? undefined : (isFormData ? body : JSON.stringify(body)),
        signal: controller ? controller.signal : undefined
      });
    } catch (fetchErr) {
      if (timerId) clearTimeout(timerId);
      if (fetchErr && fetchErr.name === 'AbortError') {
        const timeoutErr = new Error(`Central Engine request timed out after ${Math.round(timeoutMs / 1000)}s.`);
        timeoutErr.status = 408;
        timeoutErr.code = 'REQUEST_TIMEOUT';
        reportClientError({ sourceLayer: 'NETWORK', httpMethod: upperMethod, requestPath: path, httpStatus: 408, errorCode: 'REQUEST_TIMEOUT', message: timeoutErr.message });
        throw timeoutErr;
      }
      const netErr = new Error(fetchErr?.message || 'Unable to reach GBS Central Engine (network unreachable).');
      netErr.status = 0;
      netErr.code = 'NETWORK_UNREACHABLE';
      reportClientError({ sourceLayer: 'NETWORK', httpMethod: upperMethod, requestPath: path, httpStatus: 503, errorCode: 'NETWORK_UNREACHABLE', message: netErr.message });
      throw netErr;
    } finally {
      if (timerId) clearTimeout(timerId);
      if (typeof window !== 'undefined') {
        window.__gbsInFlightRequests = Math.max(0, (window.__gbsInFlightRequests || 1) - 1);
        window.__gbsLastNetworkActivityAt = Date.now();
      }
    }

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();

    // Automatic 401 session eviction for Developer Control Center (Command 12 Section 3.9)
    if (isDeveloper && res.status === 401 && !String(path).includes('/auth/login')) {
      try {
        sessionStorage.removeItem('gbs_dev_token');
        sessionStorage.removeItem('gbs_cde_access_token');
        window.dispatchEvent(new CustomEvent('gbs:developer-unauthorized'));
      } catch (_) {}
    }

    // Never accept success: false even on a 2xx transport payload
    const backendExplicitFailure = typeof data === 'object' && data !== null && data.success === false;
    if (!res.ok || backendExplicitFailure) {
      const errObj = typeof data === 'object' && data && data.error
        ? data.error
        : {
            code: (typeof data === 'object' && data?.code) || `HTTP_${res.status}`,
            message: (typeof data === 'object' && data?.message) || (typeof data === 'string' ? data : 'Request failed')
          };
      const err = new Error(errObj.message || 'API error');
      err.status = res.ok ? 422 : res.status;
      err.code = errObj.code;
      err.details = errObj.details || null;
      if (res.status >= 500) {
        reportClientError({
          sourceLayer: 'FRONTEND',
          httpMethod: upperMethod,
          requestPath: path,
          httpStatus: res.status,
          errorCode: errObj.code || `HTTP_${res.status}`,
          message: err.message
        });
      }
      throw err;
    }

    if (!isDeveloper && upperMethod !== 'GET' && sessionStorage.getItem('gbs_demo_sandbox')) {
      try {
        window.dispatchEvent(new CustomEvent('gbs:demo-quota-refresh'));
      } catch (_) {}
    }

    return data;
  };

  const promise = execute().finally(() => {
    if (dedupeKey) inFlightGetRequests.delete(dedupeKey);
  });

  if (dedupeKey) {
    inFlightGetRequests.set(dedupeKey, promise);
  }
  return promise;
}

export async function downloadProtectedFile(path, fallbackFilename = 'report.pdf', isDeveloper = false) {
  const url = path.startsWith('/api/') ? path : `${API_BASE}${path}`;
  const authToken = getStoredToken(isDeveloper);
  const headers = {};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (!isDeveloper && sessionStorage.getItem('gbs_demo_sandbox')) {
    headers['X-GBS-Mode'] = 'demo';
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    let errMsg = `Failed to download file (${res.status})`;
    try {
      const json = await res.json();
      if (json?.message) errMsg = json.message;
    } catch (_) {}
    throw new Error(errMsg);
  }
  const blob = await res.blob();
  const objUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objUrl;
  link.download = fallbackFilename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(objUrl);
}
