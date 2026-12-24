const API_BASE = '/api/v1';
const DEFAULT_TIMEOUT_MS = 25000;

export function getStoredToken(isDeveloper = false) {
  return sessionStorage.getItem(isDeveloper ? 'gbs_dev_token' : 'gbs_access_token') || '';
}

export async function apiRequest(
  path,
  { method = 'GET', body = null, token = null, isDeveloper = false, isFormData = false, timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) {
  const url = path.startsWith('http') || path.startsWith('/api/') ? path : `${API_BASE}${path}`;
  const authToken = token || getStoredToken(isDeveloper);

  const headers = {};
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  if (!isDeveloper && sessionStorage.getItem('gbs_demo_sandbox')) {
    headers['X-GBS-Mode'] = 'demo';
  }
  if (!isFormData && body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller && timeoutMs > 0
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;

  let res;
  try {
    res = await fetch(url, {
      method,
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
      throw timeoutErr;
    }
    const netErr = new Error(fetchErr?.message || 'Unable to reach GBS Central Engine (network unreachable).');
    netErr.status = 0;
    netErr.code = 'NETWORK_UNREACHABLE';
    throw netErr;
  } finally {
    if (timerId) clearTimeout(timerId);
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const errObj = typeof data === 'object' && data && data.error
      ? data.error
      : { code: `HTTP_${res.status}`, message: typeof data === 'string' ? data : 'Request failed' };
    const err = new Error(errObj.message || 'API error');
    err.status = res.status;
    err.code = errObj.code;
    err.details = errObj.details || null;
    throw err;
  }

  if (!isDeveloper && method !== 'GET' && sessionStorage.getItem('gbs_demo_sandbox')) {
    try {
      window.dispatchEvent(new CustomEvent('gbs:demo-quota-refresh'));
    } catch (_) {}
  }

  return data;
}

export async function downloadProtectedFile(path, fallbackFilename = 'report.pdf', isDeveloper = false) {
  const url = path.startsWith('/api/') ? path : `${API_BASE}${path}`;
  const authToken = getStoredToken(isDeveloper);
  const res = await fetch(url, {
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : {}
  });
  if (!res.ok) {
    throw new Error(`Failed to download file (${res.status})`);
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
