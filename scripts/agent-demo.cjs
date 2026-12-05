const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server/app');

const clients = [
  { client_gstin: '29AAAAA0000A1Z5', client_name: 'Fixture · Awaiting statement' },
  { client_gstin: '27BBBBB1111B1Z4', client_name: 'Fixture · Duplicate review' },
  { client_gstin: '09CCCCC2222C1Z3', client_name: 'Fixture · Supplier investigation' },
];
const vendor = '07DDDDD3333D1Z2';
const period = '2026-03';
const recipient = 'vendor@example.test';
const names = ['AWAIT-1', 'DUP-1', 'TARGET-1'];
const mapping = { invoice_number: 'Invoice', vendor_gstin: 'Vendor', taxable_value: 'Taxable',
  invoice_date: 'Date', total_itc_claimed: 'ITC' };

function statement(client, invoices, note) {
  return JSON.stringify({ gstin: client, fp: '032026', fixture_revision: note,
    b2b: [{ ctin: vendor, inv: invoices.map(inum => ({ inum, idt: '2026-03-10', txval: 1000, itc_available: 180 })) }] });
}

async function runWorker({ directory, token, generation }) {
  const firm = 'agent-fixture';
  Object.assign(process.env, {
    VERCEL: '', DEMO_MODE: 'false', DECISIONFORGE_SERVE_WEB: 'true', DECISIONFORGE_TENANT: firm,
    DECISIONFORGE_DATA_DIR: directory, DECISIONFORGE_CASE_DIR: '', DECISIONFORGE_IMPORT_DIR: '', DECISIONFORGE_REVIEW_DIR: '',
    DECISIONFORGE_INTAKE_ORIGIN: '', CASE_GMAIL_ACCESS_TOKEN: '', CASE_GMAIL_REFRESH_TOKEN: '',
    CORS_ORIGIN: '', GEMINI_API_KEY: '', BIGQUERY_CREDENTIALS: 'disabled-for-synthetic-demo',
    ACCESS_USERS_JSON: JSON.stringify([{ token_sha256: createHash('sha256').update(token).digest('hex'),
      user_id: 'fixture-ca', case_role: 'ca', tenant: firm, clients: clients.map(item => item.client_gstin) }]),
  });
  let clock = Date.now();
  let replied = false;
  let stage = 'initial';
  let busy = false;
  let targetId;
  let sent = [];
  const checkpoint = path.join(directory, 'fixture-state.json');
  if (generation > 1) {
    const saved = JSON.parse(await fs.readFile(checkpoint, 'utf8'));
    ({ clock, replied, stage, sent } = saved);
    targetId = saved.target_reconciliation_id;
  }
  const mailbox = {
    allows: (tenant, address) => tenant === firm && address === recipient,
    async send(job) {
      sent.push({ kind: job.kind, sent_at: clock });
      return { id: 'fixture-' + job.kind + '-' + sent.length, threadId: 'fixture-thread' };
    },
    async findReply(job) {
      return replied && job.first_thread === 'fixture-thread' ? 'fixture-supplier-reply' : null;
    },
  };
  const state = () => ({ clock, replied, stage, sent: [...sent], target_reconciliation_id: targetId, recipient,
    worker_generation: generation });
  async function saveState() {
    const next = path.join(directory, 'fixture-state.next.json');
    await fs.writeFile(next, JSON.stringify(state()), { mode: 0o600 });
    await fs.rename(next, checkpoint);
  }
  const sandbox = {
    clients, state,
    async act(action) {
      if (busy) throw new Error('A fixture action is already running.');
      if (!targetId) throw new Error('The synthetic data is still loading.');
      busy = true;
      try {
        if (action === 'tick') clock += 1000;
        else if (action === 'reply') {
          if (!sent.some(message => message.kind === 'first')) throw new Error('Approve and process the first email before recording a reply.');
          replied = true;
          clock += 60_000;
        } else if (action === 'unchanged' || action === 'corrected') {
          if (!replied) throw new Error('Record the fixture supplier reply before loading replacement statements.');
          if (stage === 'corrected' || (action === 'corrected' && stage !== 'unchanged')) {
            throw new Error('Load the unchanged statement first, followed by the corrected statement.');
          }
          const scope = clients[2].client_gstin;
          const invoices = action === 'corrected' ? ['OTHER-1', names[2]] : ['OTHER-1'];
          await ingest(scope, 'gstr2b', statement(scope, invoices, action), true);
          stage = action;
          clock += 300_100;
        } else if (action === 'advance') clock += 600_000;
        else throw new Error('Unknown fixture action.');
        await app.locals.caseOutreach.tick();
        await saveState();
      } finally {
        busy = false;
      }
    },
  };
  const app = createApp({ agentSandbox: sandbox, caseMailbox: mailbox, caseNow: () => clock,
    chooseCaseTool: async allowed => ({ role: 'model', parts: [{ functionCall: { name: allowed[0], args: {} } }] }) });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;

  async function request(route, payload, form) {
    const headers = { Authorization: 'Bearer ' + token };
    if (payload) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + '/api' + route, {
      method: payload || form ? 'POST' : 'GET', headers, body: form || (payload ? JSON.stringify(payload) : undefined),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(`Fixture request failed (${response.status}): ${result.error || route}`);
    return result;
  }

  async function ingest(client, kind, text, wait = false) {
    const form = new FormData();
    const pr = kind === 'pr';
    form.append('file', new Blob([text], { type: pr ? 'text/csv' : 'application/json' }), pr ? 'fixture.csv' : 'fixture.json');
    const staged = await request(`/${pr ? 'purchase-register' : 'gstr2b'}/upload?client_gstin=${client}`, null, form);
    const import_id = staged.import_id;
    await request('/purchase-register/ingest', { client_gstin: client, filing_period: period, import_id, ...(pr && { mapping }) });
    if (!wait) return null;
    for (let i = 0; i < 100; i++) {
      const job = await request(`/imports/${import_id}?client_gstin=${client}`);
      if (job.status === 'completed') return request(`/imports/${import_id}/results?client_gstin=${client}`);
      if (['failed', 'quarantined'].includes(job.status)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Synthetic import did not reconcile.');
  }

  try {
    for (const [index, client] of (generation === 1 ? clients : []).entries()) {
      const gstin = client.client_gstin;
      await request('/close-periods', { client_gstin: gstin, filing_period: period, owner_user_id: 'fixture-ca',
        reviewer_user_id: 'fixture-ca', due_date: `2026-04-1${index}`, expected_revision: 0 });
      const invoice = `${names[index]},${vendor},1000,2026-03-10,180`;
      await ingest(gstin, 'pr', ['Invoice,Vendor,Taxable,Date,ITC', invoice, ...(index === 1 ? [invoice] : [])].join('\n'));
      if (!index) continue;
      const data = await ingest(gstin, 'gstr2b', statement(gstin, [index === 1 ? names[index] : 'OTHER-1'], 'initial'), true);
      const target = data.data.find(row => row.mismatch_type === (index === 1 ? 'DUPLICATE_CLAIM' : 'MISSING_IN_2B'));
      assert.ok(target);
      const opened = await request('/cases', { reconciliation_id: target.reconciliation_id });
      await request(`/cases/${opened.id}/investigate`, {});
      if (index === 2) targetId = target.reconciliation_id;
    }
    if (generation === 1) {
      const board = await request('/close-periods');
      assert.equal(board.data.length, 3);
      assert.equal(board.data[0].inputs.blocker, 'Missing GSTR-2B statement');
      assert.equal(board.data[1].cases[0].blocker, 'Internal preparer review');
      assert.equal(board.data[2].cases[0].blocker, 'Vendor follow-up needs approval');
      await saveState();
      console.log('Synthetic demo data verified: missing statement | duplicate review | supplier investigation');
    }
    process.send({ port: server.address().port });
  } catch (error) {
    await new Promise(resolve => server.close(resolve));
    throw error;
  }
}

async function run() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'decisionforge-agent-demo-'));
  const token = randomBytes(24).toString('base64url');
  let generation = 0;
  let worker;
  let port;
  let restarting = false;

  async function startWorker() {
    worker = fork(__filename, ['--worker'], { windowsHide: true });
    const ready = Promise.race([
      once(worker, 'message', { signal: AbortSignal.timeout(12000) }),
      once(worker, 'exit').then(([code]) => { throw new Error('Synthetic worker exited during startup: ' + code); }),
    ]);
    worker.send({ directory, token, generation: ++generation });
    [{ port }] = await ready;
  }

  async function stopWorker() {
    if (!worker || worker.exitCode !== null || worker.signalCode !== null) return;
    const exited = once(worker, 'exit');
    worker.kill();
    await exited;
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/api/agent-sandbox/restart') {
      const origin = 'http://127.0.0.1:' + server.address().port;
      const respond = (status, body) => res.writeHead(status, {
        'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      }).end(JSON.stringify(body));
      if (req.headers.authorization !== 'Bearer ' + token || (req.headers.origin && req.headers.origin !== origin)) {
        return respond(401, { error: 'The demo token is required.' });
      }
      if (restarting) return respond(409, { error: 'The demo worker is already restarting.' });
      restarting = true;
      try {
        await stopWorker();
        await startWorker();
        const response = await fetch('http://127.0.0.1:' + port + '/api/agent-sandbox/tick', {
          method: 'POST', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(10000),
        });
        return respond(response.status, await response.json());
      } catch {
        return respond(503, { error: 'Could not resume the demo worker.' });
      } finally {
        restarting = false;
      }
    }
    const upstream = http.request({
      hostname: '127.0.0.1', port, method: req.method, path: req.url, headers: req.headers,
    }, reply => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.pipe(res);
    });
    upstream.on('error', () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(503).end();
    });
    req.on('aborted', () => upstream.destroy());
    req.pipe(upstream);
  });

  try {
    await startWorker();
    if (process.argv.includes('--smoke')) {
      await stopWorker();
      return;
    }
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    console.log(`Open http://127.0.0.1:${server.address().port}/#/close`);
    console.log(`Temporary demo token: ${token}`);
    console.log(`Synthetic state directory: ${directory}`);
  } catch (error) {
    await stopWorker();
    throw error;
  }
}

function fail(error) {
  console.error(error.message);
  process.exitCode = 1;
  if (process.connected) process.disconnect();
}

if (process.argv.includes('--worker') && process.connected) {
  process.once('disconnect', () => process.exit());
  process.once('message', config => runWorker(config).catch(fail));
} else run().catch(fail);
