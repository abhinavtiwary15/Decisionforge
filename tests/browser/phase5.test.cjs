const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const puppeteer = require('puppeteer-core');
const { once } = require('node:events');
const test = require('node:test');

const client = '29BBBBB1111B2Z6';
const empty = '27AAAAA0000A1Z5';
const id = 'e'.repeat(64);
const invoice = {
  reconciliation_id: id, client_gstin: client, vendor_gstin: '07AAAAA0000A1Z5', vendor_name: 'हिन्दी कंपनी',
  invoice_number: 'IN-1', mismatch_type: 'MISSING_IN_2B', risk_label: 'HIGH', itc_at_risk: 100,
  pr_total_itc_claimed: 100,
};
const pageAt = (rows, offset = 0, limit = 25) => ({ data: rows, total: rows.length ? 50 : 0, offset, limit });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const rowList = Array.from({ length: 50 }, (_, index) => ({
  ...invoice, invoice_number: index === 0 ? '=CLIENT-ID' : 'IN-' + (index + 1),
  reconciliation_id: index.toString(16).padStart(64, '0'),
}));

test('G01–G04 H08 browser scoping, pagination, hash history, dialog, clipboard and real exports', { timeout: 60000 }, async t => {
  const app = express();
  const requests = [];
  let oldRequestClosed = false;
  let reconciliationOutage = false;
  const downloads = await fs.mkdtemp(path.join(os.tmpdir(), 'df-browser-downloads-'));
  app.get('/api/session', (req, res) => req.get('Authorization') === 'Bearer browser-test-token'
    ? res.json({ tenant: 'browser-test', imports_enabled: true, clients: [client, empty] }) : res.status(401).json({ error: 'Access denied.' }));
  app.get('/api/health', (_, res) => res.json({ status: 'ok' }));
  app.get('/api/clients', (_, res) => res.json([client, empty].map(client_gstin => ({ client_gstin }))));
  app.get('/api/benchmark', (_, res) => res.json([]));
  app.get('/api/data-quality', (req, res) => req.query.client_gstin === empty
    ? res.status(503).json({ error: 'Fixture quality unavailable' }) : res.json([]));
  app.get('/api/analytics/risk-by-client', (_, res) => res.json([]));
  app.get('/api/analytics/trend', (req, res) => res.json(req.query.client_gstin === empty ? [] : [{ filing_period: '2025-01' }]));
  app.get('/api/reconciliation', (req, res) => {
    if (reconciliationOutage) return res.status(503).json({ error: 'Fixture reconciliation outage' });
    const { search, client_gstin, exclude_clean } = req.query;
    if (req.query.source === 'local') return res.json({ ...pageAt([invoice]), total: 1, source: 'imported_locally' });
    const limit = Number(req.query.limit);
    const offset = Number(req.query.offset);
    requests.push({ search, client_gstin, limit, offset });
    if (search === 'old') {
      res.on('close', () => { oldRequestClosed = !res.writableEnded; });
      setTimeout(() => { if (!res.destroyed) res.json(pageAt([{ ...invoice, invoice_number: 'STALE-OLD' }], offset, limit)); }, 700);
      return;
    }
    if (client_gstin === empty) return res.json(pageAt([], offset, limit));
    if (search === 'new') return res.json({ ...pageAt([{ ...invoice, invoice_number: 'FRESH-NEW' }], offset, limit), total: 1 });
    if (exclude_clean) return res.json({ ...pageAt([invoice], offset, limit), total: 1 });
    res.json(pageAt(rowList.slice(offset, offset + limit), offset, limit));
  });
  app.get('/api/exports', (req, res) => {
    if (req.query.source === 'local' && req.query.type === 'summary') {
      return res.json({ snapshot_at: '2026-11-28T08:00:00.000Z', total: 1, source: 'imported_locally',
        data: { clients: [{ client_gstin: client, total_invoices: 1, total_itc_at_risk: 100 }], trend: [], distribution: [] } });
    }
    const rows = req.query.type === 'detailed' ? [invoice] : rowList;
    res.json({ snapshot_at: '2026-11-28T08:00:00.000Z', total: rows.length, source: 'bigquery', data: { rows } });
  });
  app.get('/api/reconciliation/review', (_, res) => res.json({ status: 'open', note: '', updated_at: null }));
  app.get('/api/reconciliation/detail', (_, res) => res.json(invoice));
  app.get('/api/communication/draft', (_, res) => res.json({ draft: 'दस्तावेज़ जाँचें', source: 'template' }));
  app.use(express.static('dist'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || (process.platform === 'win32'
      ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'),
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    headless: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 1440, height: 1000 });
  await page.setRequestInterception(true);
  page.on('request', request => request.url().startsWith('http://127.0.0.1:') ? request.continue() : request.abort());
  t.after(() => page.close().catch(() => {}));
  const cdp = await page.createCDPSession();
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  page.setDefaultTimeout(7000);
  const visible = async text => {
    try { await page.waitForFunction(value => document.body.innerText.toLowerCase().includes(value.toLowerCase()), {}, text); }
    catch (error) { throw new Error('Waiting for ' + text + ': ' + await page.evaluate(() => document.body.innerText.slice(-1500)), { cause: error }); }
  };
  async function button(text) {
    const handle = await page.waitForFunction(value => [...document.querySelectorAll('button')]
      .find(button => button.textContent.includes(value) && button.offsetWidth && !button.disabled), {}, text);
    await handle.asElement().click();
  }
  async function download(extension) {
    for (let step = 0; step < 100; step++) {
      const names = await fs.readdir(downloads);
      const chosen = names.find(name => name.endsWith(extension));
      if (chosen) return fs.readFile(path.join(downloads, chosen));
      await delay(100);
    }
    throw new Error('No ' + extension + ' download. ' + await page.evaluate(() => document.body.innerText.slice(-1600)));
  }

  await page.goto(url + '#/ledger');
  await visible('Sign in to DecisionForge');
  await page.type('[type=password]', 'browser-test-token');
  await page.click('button[type=submit], form button');
  await visible('IN-25');
  assert.equal(await page.evaluate(() => document.body.innerText.includes('IN-26')), false);
  await button('NEXT');
  await visible('IN-26');
  assert.deepEqual(requests.slice(0, 2).map(x => [x.limit, x.offset]), [[25, 0], [25, 25]]);
  await button('Export filtered CSV');
  const csv = await download('.csv');
  assert.ok(csv.toString().includes("\"'=CLIENT-ID\""));
  assert.ok(csv.toString().includes('हिन्दी कंपनी'));

  await page.$eval('#ledger-search', el => { el.focus(); });
  await page.type('#ledger-search', 'old');
  for (let step = 0; step < 100 && !requests.some(x => x.search === 'old'); step++) await delay(10);
  assert.ok(requests.some(x => x.search === 'old'));
  await page.focus('#ledger-search');
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  await page.type('#ledger-search', 'new');
  await visible('FRESH-NEW');
  await delay(750);
  assert.ok(oldRequestClosed);
  assert.equal(await page.evaluate(() => document.body.innerText.includes('STALE-OLD')), false);
  console.log('Browser ledger pages', JSON.stringify(requests.slice(0, 2).map(x => [x.limit, x.offset])), 'stale fetch canceled', oldRequestClosed);

  await page.evaluate(() => { location.hash = '#/mismatch'; });
  await visible('Case 1 of 1');
  await page.select('select', empty);
  await visible('Queue Clear');
  assert.equal(await page.$eval('select', select => select.value), empty);
  await page.select('select', '');
  await visible('Case 1 of 1');
  console.log('Browser review empty scope retains the client picker and resets to case 1');

  await page.evaluate(() => { location.hash = '#/invoice/' + 'e'.repeat(64); });
  await visible('IN-1');
  await page.reload();
  await visible('IN-1');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: () => new Promise((resolve, reject) => { window.releaseCopy = resolve; window.rejectCopy = reject; }),
    }, configurable: true });
  });
  await button('Draft Vendor Follow-Up');
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'दस्तावेज़ जाँचें');
  await button('Copy to Clipboard');
  assert.equal(await page.evaluate(() => document.body.innerText.toLowerCase().includes('copied!')), false);
  await page.waitForFunction(() => typeof window.rejectCopy === 'function');
  await page.evaluate(() => { window.rejectCopy(); window.rejectCopy = null; window.releaseCopy = null; });
  await visible('Could not copy the draft');
  await button('Copy to Clipboard');
  await page.waitForFunction(() => typeof window.releaseCopy === 'function');
  await page.evaluate(() => window.releaseCopy());
  await visible('Copied!');
  await page.goBack();
  await visible('Mismatch Detection & Review');
  console.log('Browser invoice hash survived reload and Back. Clipboard reported rejection, then success after resolution.');

  assert.equal(await page.$('dialog'), null);
  const settings = await page.waitForSelector('nav button[title="Settings"]');
  await settings.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog[open]');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Close settings');
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement.closest('dialog') !== null));
  const buttonContrast = () => page.$eval('dialog button.bg-brass', button => {
    function luminance(color) {
      const values = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => value / 255)
        .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
      return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
    }
    const style = getComputedStyle(button);
    return (luminance(style.backgroundColor) + 0.05) / (luminance(style.color) + 0.05);
  });
  const contrast = await buttonContrast();
  await page.hover('dialog button.bg-brass');
  const hoverContrast = await buttonContrast();
  assert.ok(contrast >= 4.5 && hoverContrast >= 4.5);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog', { hidden: true });
  assert.equal(await page.evaluate(() => document.activeElement.title), 'Settings');
  console.log('Browser dialog closed on Escape, restored focus, and used contrast', contrast.toFixed(2), 'hover', hoverContrast.toFixed(2));

  await page.evaluate(() => { location.hash = '#/reports'; });
  await visible('Audit Report Builder');
  await page.select('#report-type', 'quality');
  await page.select('#report-client', empty);
  await visible('Data quality unavailable. PDF export is disabled.');
  assert.ok(await page.$eval('form button[type=submit]', button => button.disabled));
  await page.select('#report-client', client);
  await page.select('#report-type', 'detailed');
  await button('Generate PDF');
  const pdf = await download('.pdf');
  assert.ok(pdf.toString('binary').startsWith('%PDF-'));
  assert.ok(pdf.toString('binary').includes('/FontFile2'));
  if (process.env.DF_PDF_EVIDENCE_PATH) await fs.writeFile(process.env.DF_PDF_EVIDENCE_PATH, pdf);
  await page.select('main select', 'local');
  await visible('Reports & Analytics · Imported locally');
  await visible('1 classified invoices');
  console.log('Local reports source appeared with one classified invoice.');
  await page.evaluate(() => { location.hash = '#/dashboard'; });
  await visible('GST Reconciliation Console');
  const clientLabel = await page.$eval('main select', element => [...element.labels].map(label => label.textContent.trim()).join(' '));
  console.log('Dashboard Client accessible label:', JSON.stringify(clientLabel));
  assert.equal(clientLabel.replace(/:$/, ''), 'Client');
  await page.evaluate(() => { location.hash = '#/risk'; });
  await visible('with exposure in 50 loaded records');
  const drilldown = await page.waitForSelector('button[data-invoice-drilldown]');
  await drilldown.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.hash.startsWith('#/invoice/'));
  console.log('Risk drilldown handled keyboard Enter.');
  reconciliationOutage = true;
  await page.evaluate(() => { location.hash = '#/dashboard'; });
  await visible('Fixture reconciliation outage');
  const falseEmpty = await page.evaluate(() => document.body.innerText.includes('No critical mismatches found.'));
  console.log('N06 on reconciliation 503, false critical empty:', falseEmpty);
  assert.equal(falseEmpty, false);
  await visible('Critical mismatches unavailable.');
  await page.evaluate(() => { location.hash = '#/risk'; });
  await visible('Invoice exposures unavailable.');
  assert.equal(await page.evaluate(() => document.body.innerText.includes('No high-exposure invoices found.')), false);
  assert.deepEqual(errors, []);
  console.log('Browser Chrome downloads:', csv.length, 'CSV bytes,', pdf.length, 'PDF bytes and embedded font');
});
