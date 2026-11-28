/**
 * src/api.js
 * -----------
 * Thin wrapper around fetch for every backend endpoint.
 *
 * All functions return { data, error }.
 * Components check `error` before rendering — they NEVER .map() on undefined.
 *
 * The server already runs formatBqRow() to flatten BigQuery date objects
 * ({ value: 'YYYY-MM-DD' } → 'YYYY-MM-DD').  safeStr() here is a second-
 * line defence that coerces any object that slips through to a display string.
 */

/** Coerce a value that might be a BQ date object to a plain string. */
export function safeStr(val, fallback = '') {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'object' && val.value !== undefined) return String(val.value ?? fallback);
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

/** Coerce a value to a float, returning 0 for null/undefined/object. */
export function safeFloat(val) {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'object' && val.value !== undefined) return parseFloat(val.value) || 0;
  return parseFloat(val) || 0;
}

/** Coerce to int. */
export function safeInt(val) {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'object' && val.value !== undefined) return parseInt(val.value, 10) || 0;
  return parseInt(val, 10) || 0;
}

let accessToken = '';
export function setAccessToken(token) {
  accessToken = token;
}

async function apiFetch(url, signal, options = {}) {
  try {
    const requestToken = accessToken;
    const headers = { ...options.headers };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const res = await fetch(url, { ...options, headers, signal, cache: 'no-store' });
    const body = await res.json().catch(() => null);
    if (res.status === 401 && requestToken === accessToken && !signal?.aborted) window.dispatchEvent(new Event('decisionforge:unauthorized'));
    if (!res.ok) return { data: null, error: body?.error || `API ${res.status}`, status: res.status, code: body?.code, retryAfter: Number(res.headers.get('Retry-After')) };
    const source = body?.source === 'demo' ? 'demo' : null;
    const data = source && Array.isArray(body.data) && !Object.hasOwn(body, 'total') ? body.data : body;
    return { data, error: null, source };
  } catch (error) {
    if (signal?.aborted) return { data: null, error: null, aborted: true };
    return { data: null, error: error.message || 'Network error' };
  }
}

function apiPost(url, body, isFormData = false, signal) {
  return apiFetch(url, signal, {
    method: 'POST',
    headers: isFormData ? undefined : { 'Content-Type': 'application/json' },
    body: isFormData ? body : JSON.stringify(body),
  });
}

const clientQuery = client => client ? `?client_gstin=${encodeURIComponent(client)}` : '';

export const api = {
  getHealth: signal => apiFetch('/api/health', signal),
  getSession: signal => apiFetch('/api/session', signal),
  getClients: signal => apiFetch('/api/clients', signal),

  getReconciliation: (params = {}, signal) => {
    const q = new URLSearchParams();
    if (params.client_gstin) q.set('client_gstin', params.client_gstin);
    if (params.risk_label)   q.set('risk_label',   params.risk_label);
    if (params.mismatch_type) q.set('mismatch_type', params.mismatch_type);
    if (params.search)       q.set('search',        params.search);
    if (params.source)       q.set('source',        params.source);
    if (params.exclude_clean) q.set('exclude_clean', String(params.exclude_clean));
    q.set('limit',  String(params.limit  ?? 25));
    q.set('offset', String(params.offset ?? 0));
    return apiFetch(`/api/reconciliation?${q.toString()}`, signal);
  },

  getExportSnapshot: (params, signal) => {
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) q.set(key, String(value));
    return apiFetch('/api/exports?' + q, signal);
  },

  getReconciliationDetail: (reconciliationId, signal) =>
    apiFetch(`/api/reconciliation/detail?reconciliation_id=${encodeURIComponent(reconciliationId)}`, signal),

  getDataQuality: async (client, signal) => {
    const result = await apiFetch('/api/data-quality' + clientQuery(client), signal);
    return result.data?.coverage === 'local_only'
      ? { ...result, data: result.data.data, coverage: 'local_only' }
      : result;
  },

  getBenchmark: signal => apiFetch('/api/benchmark', signal),

  getCommunicationDraft: (reconciliationId, draft_type, lang = 'en', signal) =>
    apiFetch(`/api/communication/draft?reconciliation_id=${encodeURIComponent(reconciliationId)}&draft_type=${encodeURIComponent(draft_type)}&lang=${encodeURIComponent(lang)}`, signal),

  stageImport: (kind, clientGstin, form, signal) =>
    apiPost(`/api/${kind === 'gstr2b' ? 'gstr2b' : 'purchase-register'}/upload?client_gstin=${encodeURIComponent(clientGstin)}`, form, true, signal),

  savePRMapping: (client_gstin, import_id, mapping, signal) =>
    apiPost('/api/purchase-register/save-mapping', { client_gstin, import_id, mapping }, false, signal),

  commitImport: (client_gstin, import_id, mapping, signal, filing_period) =>
    apiPost('/api/purchase-register/ingest', { client_gstin, import_id, mapping, filing_period }, false, signal),

  getImport: (clientGstin, id, signal) =>
    apiFetch(`/api/imports/${encodeURIComponent(id)}?client_gstin=${encodeURIComponent(clientGstin)}`, signal),

  getImportResults: (clientGstin, id, offset = 0, signal) =>
    apiFetch(`/api/imports/${encodeURIComponent(id)}/results?client_gstin=${encodeURIComponent(clientGstin)}&offset=${offset}`, signal),

  addClient: (client_gstin, client_name, signal) =>
    apiPost('/api/clients', { client_gstin, client_name }, false, signal),

  getAnalyticsRiskByClient: signal => apiFetch('/api/analytics/risk-by-client', signal),

  getAnalyticsTrend: (client, signal) => apiFetch('/api/analytics/trend' + clientQuery(client), signal),

  getVendorSummary: (client, signal) => apiFetch('/api/vendor-summary' + clientQuery(client), signal),

  getReview: (id, signal) => apiFetch(`/api/reconciliation/review?reconciliation_id=${encodeURIComponent(id)}`, signal),

  saveReview: (reconciliation_id, status, note, signal) =>
    apiPost('/api/reconciliation/review', { reconciliation_id, status, note }, false, signal),
};
