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

async function apiFetch(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      return { data: null, error: `API ${res.status}: ${text}` };
    }
    const body = await res.json();
    const source = body?.source === 'demo' ? 'demo' : null;
    const data = source && Array.isArray(body.data) && !Object.hasOwn(body, 'total') ? body.data : body;
    return { data, error: null, source };
  } catch (err) {
    console.error('[apiFetch error]', url, err);
    return { data: null, error: err.message || 'Network error' };
  }
}

async function apiPost(url, body, isFormData = false) {
  try {
    const options = {
      method: 'POST',
      body: isFormData ? body : JSON.stringify(body)
    };
    if (!isFormData) {
      options.headers = { 'Content-Type': 'application/json' };
    }
    const res = await fetch(url, options);
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      let errMsg = text;
      try {
        const jsonErr = JSON.parse(text);
        if (jsonErr.error) errMsg = jsonErr.error;
      } catch (e) {}
      return { data: null, error: errMsg };
    }
    return { data: await res.json(), error: null };
  } catch (err) {
    console.error('[apiPost error]', url, err);
    return { data: null, error: err.message || 'Network error' };
  }
}

export const api = {
  getHealth: () => apiFetch('/api/health'),
  getClients: () => apiFetch('/api/clients'),

  getReconciliation: (params = {}) => {
    const q = new URLSearchParams();
    if (params.client_gstin) q.set('client_gstin', params.client_gstin);
    if (params.risk_label)   q.set('risk_label',   params.risk_label);
    if (params.mismatch_type) q.set('mismatch_type', params.mismatch_type);
    if (params.search)       q.set('search',        params.search);
    if (params.exclude_clean) q.set('exclude_clean', String(params.exclude_clean));
    q.set('limit',  String(params.limit  ?? 25));
    q.set('offset', String(params.offset ?? 0));
    return apiFetch(`/api/reconciliation?${q.toString()}`);
  },

  getReconciliationDetail: (reconciliationId) =>
    apiFetch(`/api/reconciliation/detail?reconciliation_id=${encodeURIComponent(reconciliationId)}`),

  getDataQuality: () => apiFetch('/api/data-quality'),

  getBenchmark: () => apiFetch('/api/benchmark'),

  getCommunicationDraft: (reconciliationId, draft_type, lang = 'en') =>
    apiFetch(`/api/communication/draft?reconciliation_id=${encodeURIComponent(reconciliationId)}&draft_type=${encodeURIComponent(draft_type)}&lang=${encodeURIComponent(lang)}`),

  stageImport: (kind, clientGstin, form) =>
    apiPost(`/api/${kind === 'gstr2b' ? 'gstr2b' : 'purchase-register'}/upload?client_gstin=${encodeURIComponent(clientGstin)}`, form, true),

  savePRMapping: (client_gstin, import_id, mapping) =>
    apiPost('/api/purchase-register/save-mapping', { client_gstin, import_id, mapping }),

  commitImport: (client_gstin, import_id, mapping) =>
    apiPost('/api/purchase-register/ingest', { client_gstin, import_id, mapping }),

  getImport: (clientGstin, id) =>
    apiFetch(`/api/imports/${encodeURIComponent(id)}?client_gstin=${encodeURIComponent(clientGstin)}`),

  getImportResults: (clientGstin, id, offset = 0) =>
    apiFetch(`/api/imports/${encodeURIComponent(id)}/results?client_gstin=${encodeURIComponent(clientGstin)}&offset=${offset}`),

  addClient: (client_gstin, client_name) =>
    apiPost('/api/clients', { client_gstin, client_name }),

  getAnalyticsRiskByClient: () => apiFetch('/api/analytics/risk-by-client'),

  getAnalyticsTrend: (clientGstin) =>
    apiFetch(`/api/analytics/trend${clientGstin ? `?client_gstin=${encodeURIComponent(clientGstin)}` : ''}`),

  getVendorSummary: () => apiFetch('/api/vendor-summary'),
};
