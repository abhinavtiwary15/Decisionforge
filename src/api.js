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
    if (accessToken && !headers.Authorization) headers.Authorization = `Bearer ${accessToken}`;
    const res = await fetch(url, { ...options, headers, signal, cache: 'no-store' });
    const body = await res.json().catch(() => null);
    if (res.status === 401 && !options.headers?.Authorization && requestToken === accessToken && !signal?.aborted) window.dispatchEvent(new Event('decisionforge:unauthorized'));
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

const scopedQuery = (client, source) => {
  const q = new URLSearchParams();
  if (client) q.set('client_gstin', client);
  if (source) q.set('source', source);
  const query = q.toString();
  return query ? `?${query}` : '';
};

export const api = {
  getClientIntake: (token, signal) => apiFetch('/api/client-intake', signal, { headers: { Authorization: 'Intake ' + token } }),
  receiveClientIntake: (token, kind, body, signal) => apiFetch('/api/client-intake/' + kind, signal, {
    method: 'POST', body, headers: { Authorization: 'Intake ' + token },
  }),
  getHealth: signal => apiFetch('/api/health', signal),
  getSession: signal => apiFetch('/api/session', signal),
  getDemoInfo: signal => apiFetch('/api/demo/info', signal),
  resetDemo: signal => apiPost('/api/demo/reset', {}, false, signal),
  getAgentSandbox: signal => apiFetch('/api/agent-sandbox', signal),
  runAgentSandbox: (action, signal) => apiPost('/api/agent-sandbox/' + encodeURIComponent(action), {}, false, signal),
  getClients: (signal, source) => apiFetch('/api/clients' + scopedQuery('', source), signal),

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

  getInvoiceCase: (id, signal) => apiFetch(`/api/cases?reconciliation_id=${encodeURIComponent(id)}`, signal),
  openInvoiceCase: (id, signal) => apiPost('/api/cases', { reconciliation_id: id }, false, signal),
  refreshCaseEvidence: (id, version, signal) =>
    apiPost(`/api/cases/${encodeURIComponent(id)}/evidence`, { expected_version: version }, false, signal),
  signOffCase: (id, version, signal) =>
    apiPost(`/api/cases/${encodeURIComponent(id)}/sign-off`, { expected_version: version }, false, signal),
  investigateCase: (id, signal) => apiPost(`/api/cases/${encodeURIComponent(id)}/investigate`, {}, false, signal),
  updateCaseMemory: (id, record, signal) => apiPost(`/api/cases/${encodeURIComponent(id)}/memory`, record, false, signal),
  getClosePeriods: (offset, signal) => apiFetch(`/api/close-periods?offset=${offset}`, signal),
  getImportExceptions: (offset, signal) => apiFetch(`/api/import-exceptions?offset=${offset}`, signal),
  getCloseMembers: (client, signal) => apiFetch(`/api/close-members/${encodeURIComponent(client)}`, signal),
  getIntakeRequests: (id, signal) => apiFetch(`/api/close-periods/${encodeURIComponent(id)}/intake-requests`, signal),
  createIntakeRequest: (id, kinds, signal) => apiPost(`/api/close-periods/${encodeURIComponent(id)}/intake-requests`, { kinds }, false, signal),
  revokeIntakeRequest: (id, request, signal) =>
    apiPost(`/api/close-periods/${encodeURIComponent(id)}/intake-requests/${encodeURIComponent(request)}/revoke`, {}, false, signal),
  saveClosePeriod: (record, signal) => apiPost('/api/close-periods', record, false, signal),
  getClosePack: (id, signal) => apiFetch(`/api/close-periods/${encodeURIComponent(id)}/pack`, signal),
  signClosePack: (id, record, signal) => apiPost(`/api/close-periods/${encodeURIComponent(id)}/pack/sign`, record, false, signal),
  getSignedClosePack: (id, version, signal) => apiFetch(`/api/close-periods/${encodeURIComponent(id)}/pack/${version}`, signal),
  handoffCase: (id, record, signal) => apiPost(`/api/cases/${encodeURIComponent(id)}/handoff`, record, false, signal),
  approveCaseOutreach: (id, approval, signal) =>
    apiPost(`/api/cases/${encodeURIComponent(id)}/outreach`, approval, false, signal),
  withdrawCaseOutreach: (id, signal) =>
    apiPost(`/api/cases/${encodeURIComponent(id)}/outreach/withdraw`, {}, false, signal),

  getDataQuality: async (client, signal, source) => {
    const result = await apiFetch('/api/data-quality' + scopedQuery(client, source), signal);
    return result.data?.coverage === 'local_only'
      ? { ...result, data: result.data.data, coverage: 'local_only' }
      : result;
  },

  getBenchmark: signal => apiFetch('/api/benchmark', signal),

  getCommunicationDraft: (reconciliationId, draft_type, lang = 'en', signal) =>
    apiFetch(`/api/communication/draft?reconciliation_id=${encodeURIComponent(reconciliationId)}&draft_type=${encodeURIComponent(draft_type)}&lang=${encodeURIComponent(lang)}`, signal),

  stageImport: (kind, clientGstin, form, signal) =>
    apiPost(`/api/${kind === 'gstr2b' ? 'gstr2b' : 'purchase-register'}/upload?client_gstin=${encodeURIComponent(clientGstin)}`, form, true, signal),

  savePRMapping: (client_gstin, import_id, mapping, signal, expected_revision) =>
    apiPost('/api/purchase-register/save-mapping', { client_gstin, import_id, mapping, expected_revision }, false, signal),

  commitImport: (client_gstin, import_id, mapping, signal, filing_period) =>
    apiPost('/api/purchase-register/ingest', { client_gstin, import_id, mapping, filing_period }, false, signal),

  getImport: (clientGstin, id, signal) =>
    apiFetch(`/api/imports/${encodeURIComponent(id)}?client_gstin=${encodeURIComponent(clientGstin)}`, signal),

  getImportResults: (clientGstin, id, offset = 0, signal) =>
    apiFetch(`/api/imports/${encodeURIComponent(id)}/results?client_gstin=${encodeURIComponent(clientGstin)}&offset=${offset}`, signal),

  addClient: (client_gstin, client_name, signal) =>
    apiPost('/api/clients', { client_gstin, client_name }, false, signal),

  getAnalyticsRiskByClient: (signal, source) => apiFetch('/api/analytics/risk-by-client' + scopedQuery('', source), signal),

  getAnalyticsTrend: (client, signal, source) => apiFetch('/api/analytics/trend' + scopedQuery(client, source), signal),

  getVendorSummary: (client, signal, source) => apiFetch('/api/vendor-summary' + scopedQuery(client, source), signal),

  getReview: (id, signal) => apiFetch(`/api/reconciliation/review?reconciliation_id=${encodeURIComponent(id)}`, signal),

  saveReview: (reconciliation_id, status, note, signal) =>
    apiPost('/api/reconciliation/review', { reconciliation_id, status, note }, false, signal),
};
