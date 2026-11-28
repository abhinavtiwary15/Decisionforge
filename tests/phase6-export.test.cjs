const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { BigQuery } = require('@google-cloud/bigquery');
const { token, user, authenticated, demoClients } = require('./access-fixtures.cjs');

test('N05 export uses one query snapshot with time and a verified total', async t => {
  process.env.ACCESS_USERS_JSON = JSON.stringify([user(token, 'snapshot', [demoClients[0]])]);
  process.env.BIGQUERY_CREDENTIALS = '{}';
  process.env.DEMO_MODE = 'false';
  process.env.VERCEL = '1';
  const at = '2026-11-28T07:03:04.000Z';
  const query = t.mock.method(BigQuery.prototype, 'query', async ({ params }) => {
    assert.deepEqual(params.authorized_clients, [demoClients[0]]);
    assert.equal(params.search, 'inv');
    return [[{ snapshot_at: { value: at }, rows: [{ reconciliation_id: 'source-1' }, { reconciliation_id: 'source-2' }] }]];
  });
  const server = require('../server/app').createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const result = await fetch('http://127.0.0.1:' + server.address().port + '/api/exports?type=ledger&search=inv', authenticated());
  const body = await result.json();
  console.log('Snapshot:', result.status, '| queries:', query.mock.callCount(), '| time:', body.snapshot_at, '| total:', body.total);
  assert.equal(result.status, 200);
  assert.equal(query.mock.callCount(), 1);
  assert.equal(body.snapshot_at, at);
  assert.equal(body.total, 2);
});
