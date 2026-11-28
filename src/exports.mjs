/** @param {unknown} value */
export function csvCell(value) {
  const text = value == null ? '' : String(value);
  const safe = typeof value !== 'number' && /^[\s\uFEFF]*[=+\-@\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

const ledgerColumns = [
  'client_gstin', 'vendor_gstin', 'vendor_name', 'invoice_number', 'pr_invoice_date', 'b_invoice_date',
  'filing_period', 'mismatch_type', 'risk_label', 'pr_taxable_value', 'b_taxable_value',
  'pr_total_itc_claimed', 'b_itc_available', 'itc_variance', 'itc_at_risk', 'reconciliation_id',
];

/** @param {Record<string, unknown>[]} rows */
export function ledgerCsv(rows) {
  return '\uFEFF' + [ledgerColumns.map(csvCell).join(','), ...rows.map(row =>
    ledgerColumns.map(column => csvCell(row[column])).join(','))].join('\r\n') + '\r\n';
}

/** @typedef {{data?: {data: Record<string, any>[], total: number, offset: number}, source?: string, error?: string, code?: string, retryAfter?: number}} LedgerPage */
/**
 * @param {(params: Record<string, unknown>, signal: AbortSignal) => Promise<LedgerPage>} load
 * @param {Record<string, unknown>} filters
 * @param {AbortSignal} signal
 */
export async function fetchLedgerRows(load, filters, signal) {
  const rows = [];
  const ids = new Set();
  let expected;
  const limit = 100;
  do {
    signal.throwIfAborted();
    const params = { ...filters, limit, offset: rows.length };
    let result = await load(params, signal);
    if (result.code === 'RATE_LIMITED' && result.retryAfter && result.retryAfter <= 60) {
      await waitForRateWindow(result.retryAfter * 1000, signal);
      result = await load(params, signal);
    }
    signal.throwIfAborted();
    if (result.source === 'demo') throw new Error('Demo exports are disabled.');
    if (result.error || !result.data) throw new Error(result.error || 'Could not read ledger records for export.');
    const page = result.data;
    if (page.total > 100100) throw new Error('Narrow the filters to export up to 100,100 records.');
    expected ??= page.total;
    if (!Number.isSafeInteger(expected) || expected < 0 || !Array.isArray(page.data) ||
      expected !== page.total || page.offset !== rows.length || rows.length + page.data.length > expected ||
      (!page.data.length && rows.length < expected)) {
      throw new Error('Ledger data changed during export. Please retry.');
    }
    for (const row of page.data) {
      if (!row.reconciliation_id || ids.has(row.reconciliation_id)) throw new Error('Ledger data changed during export. Please retry.');
      ids.add(row.reconciliation_id);
      rows.push(row);
    }
  } while (rows.length < expected);
  return rows;
}

/** @param {number} ms @param {AbortSignal} signal */
function waitForRateWindow(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve(undefined);
    }, ms + 100);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

/** @param {Blob} blob @param {string} filename */
export function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const element = document.createElement('a');
  element.href = url;
  element.download = filename;
  element.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** @param {string} text @param {string} filename */
export function downloadCsv(text, filename) {
  downloadFile(new Blob([text], { type: 'text/csv;charset=utf-8' }), filename);
}
