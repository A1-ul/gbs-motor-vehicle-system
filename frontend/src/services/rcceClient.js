/**
 * GBS-RCCE Frontend Client Helper (Zero AI — Deterministic Response & Idempotency Standard)
 */
export function createIdempotencyKey(prefix = 'gbs') {
  const rand = Math.random().toString(36).slice(2, 10).toUpperCase();
  return `${prefix}-${Date.now()}-${rand}`;
}

export function extractRcceFeedback(payload, fallback = 'Operation completed.') {
  if (!payload || typeof payload !== 'object') {
    return { success: false, code: 'OPERATION_INCOMPLETE', message: fallback, requestId: null, errors: [] };
  }
  return {
    success: Boolean(payload.success),
    code: payload.code || payload.error?.code || 'OPERATION_SUCCESS',
    message: payload.message || payload.error?.message || fallback,
    requestId: payload.requestId || null,
    timestamp: payload.timestamp || null,
    errors: Array.isArray(payload.errors) ? payload.errors : []
  };
}
