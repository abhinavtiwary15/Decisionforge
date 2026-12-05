const { token, user, authenticated, demoClients } = require('./access-fixtures.cjs');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const client = '29BBBBB1111B2Z6';
const otherClient = '27AAAAA0000A1Z5';
const vendor = '07AAAAA0000A1Z5';
const csv = 'Invoice,Vendor,Taxable,Date,ITC\nINV-1,' + vendor + ',1000,2026-03-10,180';
const mapping = { invoice_number: 'Invoice', vendor_gstin: 'Vendor', taxable_value: 'Taxable',
  invoice_date: 'Date', total_itc_claimed: 'ITC' };
const b2b = { gstin: client, fp: '032026', b2b: [{ ctin: vendor, inv: [
  { inum: 'INV-1', idt: '2026-03-10', txval: 1000, itc_available: 180 },
] }] };

async function start(directory, { hosted = false, tenant = 'test-tenant', intake = false } = {}) {
  const child = spawn(process.execPath, ['-e', `
    const app = require('./api/index.js');
    const server = app.listen(0, '127.0.0.1', () => console.log('LISTEN ' + server.address().port));
  `], { env: { ...process.env, VERCEL: hosted ? '1' : '', DEMO_MODE: 'false',
    ACCESS_USERS_JSON: JSON.stringify([intake ? { ...user(token, tenant, [client, otherClient]), user_id: 'partner', case_role: 'ca' }
      : user(token, tenant, [client, otherClient])]),
    DECISIONFORGE_IMPORT_DIR: directory, DECISIONFORGE_CASE_DIR: directory,
    DECISIONFORGE_INTAKE_ORIGIN: intake ? 'http://localhost:3000' : '',
    DECISIONFORGE_TENANT: tenant, BIGQUERY_CREDENTIALS: 'disabled-for-test' },
  windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let errors = '';
  child.stderr.on('data', data => { errors += data; });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('Fixture startup timed out: ' + errors)); }, 8000);
    child.on('exit', () => { clearTimeout(timer); reject(new Error('Fixture exited: ' + errors)); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    let stdout = '';
    child.stdout.on('data', data => {
      stdout += data;
      const matched = /LISTEN (\d+)/.exec(stdout);
      if (matched) { clearTimeout(timer); resolve(matched[1]); }
    });
  });
  return {
    async intake(url, key, options = {}) {
      const response = await fetch('http://127.0.0.1:' + port + '/api' + url, {
        ...options, headers: { ...options.headers, Authorization: 'Intake ' + key },
      });
      return { status: response.status, body: await response.json() };
    },
    async request(url, options) {
      const response = await fetch('http://127.0.0.1:' + port + '/api' + url, authenticated(options));
      return { status: response.status, body: await response.json() };
    },
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    },
  };
}

test('client upload link isolates document kinds, verifies a GSTR-2B, deduplicates and hands files to staff', { timeout: 30000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'df-intake-test-'));
  const server = await start(directory, { intake: true });
  try {
    const period = await server.request('/close-periods', json({ client_gstin: client, filing_period: '2026-03',
      owner_user_id: 'partner', reviewer_user_id: 'partner', due_date: '2026-04-17', expected_revision: 0 }));
    assert.equal(period.status, 201, JSON.stringify(period.body));
    const requests = '/close-periods/' + period.body.id + '/intake-requests';
    async function issue(kinds) {
      const response = await server.request(requests, json({ kinds }));
      assert.equal(response.status, 201);
      return { ...response.body, key: new URL(response.body.url).hash.split('/').at(-1) };
    }
    async function submit(link, kind, content) {
      const body = new FormData();
      const register = kind === 'pr';
      body.append('file', new Blob([register ? content : JSON.stringify(content)],
        { type: register ? 'text/csv' : 'application/json' }), register ? 'fixture.csv' : 'fixture.json');
      return server.intake('/client-intake/' + kind + '?client_gstin=' + otherClient, link.key, { method: 'POST', body });
    }
    const statementLink = await issue(['gstr2b']);
    assert.equal((await server.intake('/clients', statementLink.key)).status, 401);
    assert.equal((await submit(statementLink, 'pr', csv)).status, 404);
    assert.equal((await submit(statementLink, 'gstr2b', { ...b2b, gstin: otherClient })).status, 422);
    assert.equal((await submit(statementLink, 'gstr2b', { ...b2b, fp: '042026' })).status, 422);
    const statement = await submit(statementLink, 'gstr2b', b2b);
    assert.equal(statement.status, 202, JSON.stringify(statement.body));
    const secondLink = await issue(['gstr2b']);
    assert.equal((await submit(secondLink, 'gstr2b', b2b)).body.import_id, statement.body.import_id);
    const registerLink = await issue(['pr']);
    const register = await submit(registerLink, 'pr', csv);
    assert.equal(register.status, 202);
    assert.equal((await submit(registerLink, 'pr', csv)).body.import_id, register.body.import_id);
    assert.equal((await submit(registerLink, 'pr', csv.replace('INV-1', 'INV-2'))).status, 409);
    assert.equal((await status(server, register.body.import_id)).body.filing_period, '2026-03');
    const mappingRequest = { client_gstin: client, import_id: register.body.import_id, mapping, expected_revision: 0 };
    assert.equal((await server.request('/purchase-register/save-mapping', json(mappingRequest))).body.revision, 1);
    assert.equal((await server.request('/purchase-register/save-mapping', json(mappingRequest))).status, 409);
    const similar = await upload(server, 'other-register.csv', 'text/csv', csv.replace('INV-1', 'INV-9'));
    assert.deepEqual(similar.body.mappingApproval, { revision: 1, approved_by: 'partner' });
    assert.equal((await status(server, register.body.import_id, otherClient)).status, 404);
    const periods = await server.request(requests);
    assert.equal(periods.body.data[0].receipts[0].import_id, register.body.import_id);
    assert.equal(JSON.stringify(periods.body).includes(registerLink.key), false);
    assert.equal((await server.request(requests + '/' + registerLink.id + '/revoke', json({}))).status, 200);
    assert.equal((await server.intake('/client-intake', registerLink.key)).status, 404);
    assert.equal((await server.request('/purchase-register/ingest', json({ client_gstin: client, import_id: register.body.import_id,
      mapping, filing_period: '2026-04' }))).status, 422);
    const pr = await server.request('/purchase-register/ingest', json({ client_gstin: client, import_id: register.body.import_id, mapping }));
    assert.equal(pr.body.status, 'awaiting_counterpart');
    assert.deepEqual(pr.body.mapping_approval, { revision: 1, approved_by: 'partner', source_import_id: register.body.import_id });
    await server.request('/purchase-register/ingest', json({ client_gstin: client, import_id: statement.body.import_id }));
    const result = await waitForResult(server, statement.body.import_id);
    assert.equal(result.status, 'completed');
    assert.equal(result.reconciliation.clean_matches, 1);
    console.log('Scoped uploads: wrong recipient and month rejected | duplicate receipt reused | revoked link denied | real reconciliation clean matches:', result.reconciliation.clean_matches);
  } finally {
    await server.stop();
  }
});

function json(body) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function upload(server, filename, type, content, kind = 'purchase-register', scope = client) {
  const body = new FormData();
  body.append('file', new Blob([content], { type }), filename);
  return server.request(`/${kind}/upload?client_gstin=${scope}`, { method: 'POST', body });
}

function status(server, id, scope = client) {
  return server.request(`/imports/${id}?client_gstin=${scope}`);
}

async function waitForResult(server, id) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const { body } = await status(server, id);
    if (['completed', 'failed'].includes(body.status)) return body;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Reconciliation did not complete.');
}

test('C01 C04 staged import, scoped atomic mapping, committed rows and results survive process restart', { timeout: 30000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'df-import-e2e-'));
  let server = await start(directory);
  try {
    const staged = await upload(server, 'register.csv', 'text/csv', csv);
    const id = staged.body.import_id;
    assert.equal(staged.status, 201);
    assert.equal(staged.body.status, 'staged');
    assert.equal(staged.body.committed_at, null);
    assert.equal(staged.body.mappingValid, false);
    assert.equal((await status(server, id, otherClient)).status, 404);
    const scope = { client_gstin: client, import_id: id, mapping };
    assert.equal((await server.request('/purchase-register/save-mapping', json(scope))).status, 200);
    console.log('Stage:', staged.status, staged.body.status, 'wrong client:', (await status(server, id, otherClient)).status);
    await server.stop();
    server = await start(directory, { tenant: 'another-tenant' });
    assert.equal((await status(server, id)).status, 404);
    await server.stop();
    server = await start(directory);

    const resumed = await status(server, id);
    assert.equal(resumed.body.status, 'staged');
    assert.equal(resumed.body.mappingValid, true);
    assert.deepEqual(resumed.body.savedMapping, mapping);
    const stale = await upload(server, 'new.csv', 'text/csv', csv.replace('Taxable', 'Taxable Amount'));
    assert.equal(stale.body.mappingValid, false);
    const invalid = await server.request('/purchase-register/save-mapping', json({ ...scope, import_id: stale.body.import_id }));
    assert.equal(invalid.status, 400);
    assert.equal((await status(server, id)).body.mappingValid, true);
    console.log('Mapping after restart:', resumed.body.mappingValid, 'renamed header:', stale.body.mappingValid, 'invalid upsert:', invalid.status);
    const committed = await server.request('/purchase-register/ingest', json(scope));
    assert.equal(committed.status, 202);
    assert.equal(committed.body.status, 'awaiting_counterpart');
    assert.equal(committed.body.summary.clean, 1);
    assert.ok(committed.body.committed_at);
    assert.equal((await server.request('/purchase-register/ingest', json(scope))).status, 200);

    await server.stop();
    server = await start(directory);
    assert.equal((await status(server, id)).body.summary.clean, 1);
    const wrong = await upload(server, 'wrong.json', 'application/json', JSON.stringify({ ...b2b, gstin: otherClient }), 'gstr2b');
    assert.equal(wrong.status, 422);
    const statement = await upload(server, 'statement.json', 'application/json', JSON.stringify(b2b), 'gstr2b');
    assert.equal(statement.status, 201);
    const statementId = statement.body.import_id;
    const queued = await server.request('/purchase-register/ingest', json({ client_gstin: client, import_id: statementId }));
    assert.equal(queued.body.status, 'queued');
    const completed = await waitForResult(server, statementId);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.counterpart_id, id);
    assert.equal(completed.reconciliation.clean_matches, 1);
    await server.stop();
    server = await start(directory);
    const results = await server.request(`/imports/${statementId}/results?client_gstin=${client}`);
    assert.equal(results.status, 200);
    assert.equal(results.body.total, 1);
    assert.equal((await status(server, id)).body.reconciliation_import_id, statementId);
    assert.equal((await status(server, id)).body.status, 'completed');
    assert.equal(results.body.data[0].mismatch_type, 'CLEAN_MATCH');
    console.log('Committed PR:', committed.status, committed.body.status,
      '| 2B:', queued.body.status, '→', completed.status, '| restarted results:', results.status, results.body.data[0].mismatch_type);

    const ledger = await server.request('/reconciliation?source=local&client_gstin=' + client);
    const report = await server.request('/exports?type=summary&source=local&client_gstin=' + client);
    const snapshot = await server.request('/exports?type=ledger&source=local&client_gstin=' + client);
    console.log('Imported locally ledger/report/export:', ledger.status, report.status, snapshot.status);
    assert.equal(ledger.status, 200);
    assert.equal(ledger.body.source, 'imported_locally');
    assert.equal(ledger.body.data[0].invoice_number, 'INV-1');
    assert.equal(report.status, 200);
    assert.equal(report.body.total, 1);
    assert.equal(snapshot.status, 200);
    assert.equal(snapshot.body.source, 'imported_locally');
    assert.equal(snapshot.body.data.rows[0].reconciliation_id, ledger.body.data[0].reconciliation_id);
    assert.equal((await server.request('/reconciliation?source=local&client_gstin=' + otherClient)).body.total, 0);

    const detail = await server.request('/reconciliation/detail?reconciliation_id=' + ledger.body.data[0].reconciliation_id);
    console.log('Local detail scored_at:', detail.body.scored_at);
    assert.equal(detail.status, 200);
    assert.ok(Number.isFinite(Date.parse(detail.body.scored_at)));
    assert.equal((await server.request('/reconciliation/detail?reconciliation_id=' + ledger.body.data[0].reconciliation_id)).body.scored_at,
      detail.body.scored_at);

    const declaredMismatch = { ...b2b, totals: { b2b: { itc_available: 181 } } };
    const mismatch = await upload(server, 'mismatch.json', 'application/json', JSON.stringify(declaredMismatch), 'gstr2b');
    assert.equal(mismatch.body.section_summary.sections.B2B.status, 'mismatch');
    const quarantined = await server.request('/purchase-register/ingest', json({ client_gstin: client, import_id: mismatch.body.import_id }));
    assert.equal(quarantined.body.status, 'quarantined');
    const exceptions = await server.request('/import-exceptions');
    assert.equal(exceptions.status, 200);
    assert.deepEqual(exceptions.body.data.map(row => row.import_id), [mismatch.body.import_id]);
    assert.match(exceptions.body.data[0].first_issue, /totals differ/);
    assert.equal((await server.request('/import-exceptions?offset=-1')).status, 400);
    for (const endpoint of ['/reconciliation', '/exports?type=ledger']) {
      const blocked = await server.request(endpoint + (endpoint.includes('?') ? '&' : '?') + 'source=local&client_gstin=' + client);
      assert.equal(blocked.status, 409);
      assert.equal(blocked.body.code, 'LOCAL_IMPORT_BLOCKED');
    }
    assert.equal((await server.request('/reconciliation/detail?reconciliation_id=' + ledger.body.data[0].reconciliation_id)).status, 503);
    const replacement = await upload(server, 'replacement.json', 'application/json', JSON.stringify(b2b), 'gstr2b');
    await server.request('/purchase-register/ingest', json({ client_gstin: client, import_id: replacement.body.import_id }));
    assert.equal((await waitForResult(server, replacement.body.import_id)).status, 'completed');
    assert.equal((await server.request('/reconciliation?source=local&client_gstin=' + client)).body.total, 1);
    console.log('Quarantine queue retained the receipt, blocked stale financial data, and cleared the financial block on replacement.');
  } finally {
    await server.stop();
  }
});

test('E02 upload rejects oversized, invalid extension, MIME, magic and row count and disables hosted imports', { timeout: 20000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'df-upload-e2e-'));
  let server = await start(directory);
  try {
    const outside = await server.request('/imports/00000000-0000-0000-0000-000000000000?client_gstin=' + client,
      { headers: { Origin: 'https://outside.invalid' } });
    assert.equal(outside.status, 403);
    assert.equal(outside.body.code, 'IMPORTS_LOCAL_ONLY');
    const oversized = await upload(server, 'large.csv', 'text/csv', Buffer.alloc(4 * 1024 * 1024 + 1, 65));
    const wrongExtension = await upload(server, 'wrong.txt', 'text/plain', csv);
    const wrongMime = await upload(server, 'wrong.csv', 'image/png', csv);
    const wrongMagic = await upload(server, 'fake.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv);
    const rowCap = await upload(server, 'rows.csv', 'text/csv', 'A\n' + 'x\n'.repeat(10001));
    assert.deepEqual([oversized.status, wrongExtension.status, wrongMime.status, wrongMagic.status, rowCap.status], [413, 415, 415, 415, 400]);
    console.log('Upload limits:', [oversized.status, wrongExtension.status, wrongMime.status, wrongMagic.status, rowCap.status]);
    await server.stop();
    server = await start(directory, { hosted: true });
    const responses = await Promise.all([
      upload(server, 'register.csv', 'text/csv', csv),
      upload(server, 'statement.json', 'application/json', JSON.stringify(b2b), 'gstr2b'),
      server.request('/purchase-register/ingest', json({})),
      server.request('/purchase-register/save-mapping', json({})),
      status(server, '00000000-0000-0000-0000-000000000000'),
    ]);
    assert.ok(responses.every(({ status, body }) => status === 403 && body.code === 'IMPORTS_DISABLED'));
    console.log('Hosted import gate:', responses.map(({ status, body }) => [status, body.code]));
  } finally {
    await server.stop();
  }
});

test('E02 staged row TTL removes the payload and preserves committed data', async () => {
  const { openImportStore } = require('../server/import-store');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'df-import-ttl-'));
  const store = openImportStore(directory, 'ttl');
  try {
    const staged = store.stage(client, 'pr', { headers: ['Invoice'], rows: [['one']] }, 'schema');
    const another = store.stage(client, 'pr', { headers: ['Invoice'], rows: [['two']] }, 'schema');
    store.commit(client, another.id, [{ invoice_number: 'TWO' }], {}, false);
    assert.equal(store.prune(staged.expires_at + 10000), 1);
    assert.equal(store.get(client, staged.id), undefined);
    assert.equal(JSON.parse(store.get(client, another.id).records_json)[0].invoice_number, 'TWO');
    console.log('TTL: 1 staged upload deleted, committed row retained');
  } finally {
    store.close();
  }
});

test('C01 expired job leases resume committed work without stale worker overwrites', async () => {
  const { openImportStore } = require('../server/import-store');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'df-job-lease-'));
  const store = openImportStore(directory, 'lease');
  try {
    const register = store.stage(client, 'pr', {}, null);
    store.commit(client, register.id, [{ invoice_number: 'ONE' }], { filing_period: '2026-03' }, false);
    const statement = store.stage(client, 'gstr2b', {}, null);
    store.commit(client, statement.id, [{ invoice_number: 'ONE' }], { filing_period: '2026-03' }, false);
    const now = Date.now();
    const previous = store.claim(now);
    assert.equal(previous.id, statement.id);
    assert.equal(store.claim(now + 1000), null);
    const resumed = store.claim(now + 61000);
    assert.equal(resumed.id, statement.id);
    assert.notEqual(resumed.lease, previous.lease);
    store.finish(previous.id, previous.lease, null, 'stale worker');
    assert.equal(store.get(client, statement.id).status, 'reconciling');
    store.finish(resumed.id, resumed.lease, { rows: [], summary: {} }, null);
    assert.equal(store.get(client, statement.id).status, 'completed');
    console.log('Expired job lease: claimed again, stale worker update ignored');
  } finally {
    store.close();
  }
});

test('E02 abandoned workbook worker files are removed after TTL', async () => {
  const { pruneWorkerFiles } = require('../server/import-processing');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'df-worker-ttl-'));
  const stale = await fs.mkdtemp(path.join(root, 'decisionforge-import-'));
  const active = await fs.mkdtemp(path.join(root, 'decisionforge-import-'));
  const now = Date.now();
  await fs.writeFile(path.join(stale, 'input.xlsx'), 'stale fixture');
  await fs.writeFile(path.join(active, 'input.xlsx'), 'active fixture');
  await fs.utimes(stale, new Date(now - 1801000), new Date(now - 1801000));
  await pruneWorkerFiles(root, now);
  await assert.rejects(fs.stat(stale), { code: 'ENOENT' });
  await fs.stat(path.join(active, 'input.xlsx'));
  console.log('Worker TTL: abandoned workbook removed, active workbook retained');
});

test('C01 frontend sends multipart staging and JSON commit bodies', async t => {
  const source = await fs.readFile(path.join(__dirname, '../src/api.js'), 'utf8');
  const { api } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const posted = t.mock.method(global, 'fetch', async () => new Response(JSON.stringify({ import_id: 'abc' })));
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), 'register.csv');
  const staged = await api.stageImport('pr', client, form);
  assert.equal(staged.error, null);
  assert.equal(posted.mock.calls[0].arguments[1].body, form);
  const committed = await api.commitImport(client, 'abc', mapping);
  assert.equal(committed.error, null);
  assert.deepEqual(JSON.parse(posted.mock.calls[1].arguments[1].body), { client_gstin: client, import_id: 'abc', mapping });
});

test('N03 missing recipient is quarantined and visible only to the uploading firm', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'df-recipient-'));
  const server = await start(directory);
  let isolated;
  try {
    const missing = { ...b2b };
    delete missing.gstin;
    const response = await upload(server, 'missing.json', 'application/json', JSON.stringify(missing), 'gstr2b');
    console.log('Unknown recipient stage:', response.status);
    assert.equal(response.status, 201);
    const saved = await server.request('/purchase-register/ingest', json({ client_gstin: client, import_id: response.body.import_id }));
    assert.equal(saved.status, 202);
    assert.equal(saved.body.status, 'quarantined');
    const flags = await server.request('/data-quality?client_gstin=' + client);
    assert.equal(flags.status, 200);
    assert.equal(flags.body.coverage, 'local_only');
    assert.deepEqual(flags.body.data.map(flag => flag.flag_type), ['UNKNOWN_RECIPIENT']);
    assert.equal(flags.body.data[0].client_gstin, client);
    console.log('Quality scope:', flags.body.coverage, flags.body.data.map(flag => flag.flag_type).join());
    isolated = await start(directory, { tenant: 'other-tenant' });
    const unrelated = await isolated.request('/data-quality?client_gstin=' + client);
    assert.equal(unrelated.status, 503);
  } finally {
    await Promise.all([server.stop(), isolated?.stop()]);
  }
});
