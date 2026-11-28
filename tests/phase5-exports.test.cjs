const assert = require('node:assert/strict');
const { parse } = require('csv-parse/sync');
const fs = require('node:fs');
const test = require('node:test');

test('G03 hash routes round-trip screen and reconciliation identity', async () => {
  const { pageHash, parseRoute } = await import('../src/routes.mjs');
  const id = 'a'.repeat(64);
  assert.deepEqual(parseRoute(pageHash('invoice', id)), { page: 'invoice', id });
  assert.deepEqual(parseRoute('#/ledger'), { page: 'ledger' });
  assert.deepEqual(parseRoute('#/invoice/invalid'), { page: 'dashboard' });
  console.log('Hash routes:', pageHash('ledger'), pageHash('invoice', id));
});

test('H08 exports all filtered pages with BOM, formula escaping and no mislabeled snapshots', async () => {
  const { ledgerCsv, fetchLedgerRows } = await import('../src/exports.mjs');
  const filters = { client_gstin: '29BBBBB1111B2Z6', search: 'in', risk_label: 'HIGH' };
  const calls = [];
  const rows = Array.from({ length: 107 }, (_, index) => ({
    reconciliation_id: String(index), invoice_number: index === 0 ? '=X' : 'IN-' + index,
    vendor_name: '+A\nहिन्दी "कंपनी"', vendor_gstin: ' @unsafe', client_gstin: filters.client_gstin,
    mismatch_type: '-value', itc_at_risk: -7,
  }));
  const signal = new AbortController().signal;
  const result = await fetchLedgerRows(async (params, actualSignal) => {
    assert.equal(actualSignal, signal);
    calls.push(params);
    return { data: { ...params, total: rows.length, data: rows.slice(params.offset, params.offset + params.limit) } };
  }, filters, signal);
  assert.deepEqual(calls, [{ ...filters, limit: 100, offset: 0 }, { ...filters, limit: 100, offset: 100 }]);
  const csv = ledgerCsv(result);
  assert.equal(csv[0], '\uFEFF');
  const records = parse(csv, { columns: true, bom: true });
  assert.equal(records.length, 107);
  assert.equal(records[0].invoice_number, "'=X");
  assert.equal(records[0].vendor_name, "'+A\nहिन्दी \"कंपनी\"");
  assert.equal(records[0].vendor_gstin, "' @unsafe");
  assert.equal(records[0].mismatch_type, "'-value");
  assert.equal(records[0].itc_at_risk, '-7');
  await assert.rejects(fetchLedgerRows(async () => ({ source: 'demo' }), filters, signal), /Demo exports/);
  await assert.rejects(fetchLedgerRows(async params => ({ data: { ...params, total: 100101, data: [] } }), filters, signal), /Narrow/);
  console.log('CSV:', records.length, 'rows | offsets', calls.map(call => call.offset), '| escaped:', JSON.stringify(records[0].vendor_name));
});

test('H08 PDF embeds the font and report types preserve distinct data', async () => {
  const PDFDocument = require('pdfkit');
  const { reportSections, createReportPdf } = await import('../src/reports.mjs');
  class UncompressedPdf extends PDFDocument {
    constructor(options) { super({ ...options, compress: false }); }
  }
  const font = fs.readFileSync('public/fonts/NotoSansDevanagari.ttf');
  const data = {
    clients: Array.from({ length: 11 }, () => ({ client_gstin: '29BBBBB1111B2Z6' })),
    trend: Array.from({ length: 13 }, () => ({ filing_period: '2025-11' })),
    distribution: [], rows: [{ invoice_number: 'IN-1', vendor_name: 'हिन्दी ग्राहक', validation_error: 'जानकारी जाँचें' }],
  };
  assert.deepEqual(reportSections('summary', data).slice(0, 2).map(([, list]) => list.length), [11, 13]);
  const titles = [];
  for (const type of ['summary', 'detailed', 'compliance', 'quality']) {
    titles.push(reportSections(type, data)[0][0]);
    const doc = createReportPdf(UncompressedPdf, font, { type, data, profile: { name: 'श्रद्धा शर्मा' } });
    const chunks = [];
    const pdf = new Promise((resolve, reject) => {
      doc.on('data', chunk => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks).toString('binary')));
      doc.on('error', reject);
    });
    doc.end();
    const binary = await pdf;
    assert.ok(binary.startsWith('%PDF-'));
    assert.match(binary, /\/FontFile2\b/);
    assert.match(binary, /\/ToUnicode\b/);
    assert.match(binary, /\/ActualText\b/);
  }
  assert.equal(new Set(titles).size, 4);
  console.log('PDF:', titles.join(' | '), '| FontFile2 + ToUnicode + ActualText | 11 clients and 13 filing periods');
});
