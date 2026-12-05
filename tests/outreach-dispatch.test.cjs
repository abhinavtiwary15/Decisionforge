const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const { createCaseMailbox } = require('../server/case-gmail');
const { installOutreach, saveApproval, readOutreach, cancelPending, createOutreachWorker } = require('../server/case-outreach');

function queuedCase(t, start) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE cases (id TEXT PRIMARY KEY, tenant TEXT, client_gstin TEXT, reconciliation_id TEXT, filing_period TEXT);
    CREATE TABLE case_evidence (case_id TEXT, version INTEGER);
    CREATE TABLE outreach_contact_versions (case_id TEXT, contact_revision INTEGER);
    INSERT INTO cases VALUES ('case-a', 'firm', 'client', 'invoice', '2026-03');
    INSERT INTO case_evidence VALUES ('case-a', 1);
  `);
  installOutreach(db);
  saveApproval(db, 'case-a', {
    expected_version: 1, recipient: 'supplier@example.test', subject: 'Synthetic invoice',
    first_body: 'Approved first message', reminder_body: 'Approved reminder', due: start + 60000,
  }, 'partner', start);
  return db;
}

test('a CA withdrawal during Gmail preflight prevents the provider send', async t => {
  const start = Date.parse('2026-04-12T09:00:00.000Z');
  const db = queuedCase(t, start);
  let clock = start;
  const profileStarted = Promise.withResolvers();
  const profile = Promise.withResolvers();
  let sendCalls = 0;
  const mailbox = createCaseMailbox({
    CASE_GMAIL_ACCESS_TOKEN: 'fixture-token', CASE_GMAIL_SENDER: 'firm@example.test',
    CASE_GMAIL_TENANT: 'firm', CASE_GMAIL_RECIPIENTS: 'supplier@example.test',
  }, async url => {
    if (url.endsWith('/profile')) {
      profileStarted.resolve();
      return profile.promise;
    }
    if (url.endsWith('/messages/send')) {
      sendCalls++;
      return Response.json({ id: 'unexpected', threadId: 'thread-a' });
    }
    return Response.json({ messages: [] });
  }, () => clock);
  const worker = createOutreachWorker({
    store: () => db, transaction: fn => fn(db), mailbox, now: () => clock, checkEvidence: async () => true,
  });

  const processing = worker.tick();
  await profileStarted.promise;
  db.prepare('UPDATE case_outreach SET withdrawn_at = ? WHERE case_id = ?').run(clock, 'case-a');
  cancelPending(db, 'case-a', clock, 'approval_withdrawn');
  profile.resolve(Response.json({ emailAddress: 'firm@example.test' }));
  await processing;
  clock = start + 60000;
  await worker.tick();
  assert.equal(sendCalls, 0);
  assert.deepEqual(readOutreach(db, 'case-a').messages.map(({ state, reason }) => [state, reason]),
    [['canceled', 'approval_withdrawn'], ['canceled', 'approval_withdrawn']]);
  console.log('Gmail withdrawal race: canceled first and reminder | provider sends:', sendCalls);
});

test('an expired first email cancels both messages when no delivery was attempted', async t => {
  const start = Date.parse('2026-04-12T09:00:00.000Z');
  const db = queuedCase(t, start);
  let sendCalls = 0;
  const worker = createOutreachWorker({
    store: () => db, transaction: fn => fn(db), now: () => start + 60000, checkEvidence: async () => true,
    mailbox: { allows: () => true, async send() { sendCalls++; } },
  });
  await worker.tick();
  assert.deepEqual(readOutreach(db, 'case-a').messages.map(({ state, reason }) => [state, reason]),
    [['canceled', 'approval_window_expired'], ['canceled', 'approval_window_expired']]);
  assert.equal(sendCalls, 0);
  console.log('Expired approval: both messages canceled | provider sends:', sendCalls);
});
