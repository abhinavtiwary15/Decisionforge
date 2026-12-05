const assert = require('node:assert/strict');
const test = require('node:test');
const { runCaseAgent } = require('../server/case-agent');

test('case agent rejects out-of-scope calls and uses an evidence-based fallback', async () => {
  const input = {
    invoice: { mismatch_type: 'DUPLICATE_CLAIM', invoice_id: 'fixture' },
    covered: true, period: '2026-03', outreach: null,
  };
  const result = await runCaseAgent({
    ...input,
    choose: async () => ({ parts: [{ functionCall: { name: 'send_mail', args: { invoice_id: 'another-case' } } }] }),
  });
  assert.equal(result.source, 'rules');
  assert.equal(result.action, 'assign_internal_review');
  assert.deepEqual(result.trace.map(step => step.tool), ['inspect_statement', 'compare_invoice', 'assign_internal_review']);
  assert.equal(result.draft, null);
});

test('Gemini tool requests include verified tool results and exclude invoice identifiers', async t => {
  const prior = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'fixture-key';
  t.after(() => {
    if (prior === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prior;
  });
  const names = ['compare_invoice', 'inspect_statement', 'prepare_outreach'];
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    const name = names[requests.length];
    assert.ok(body.toolConfig.functionCallingConfig.allowedFunctionNames.includes(name));
    requests.push(body);
    return Response.json({ candidates: [{ finishReason: 'STOP',
      content: { role: 'model', parts: [{ functionCall: { name, args: {} } }] } }] });
  });
  const result = await runCaseAgent({
    invoice: { mismatch_type: 'MISSING_IN_2B', invoice_number: 'private-fixture-invoice', invoice_id: 'private-row' },
    covered: true, period: '2026-03', outreach: null,
  });
  assert.equal(result.source, 'gemini');
  assert.equal(result.action, 'prepare_outreach');
  assert.equal(requests.length, 3);
  assert.doesNotMatch(JSON.stringify(requests), /private-fixture-invoice|private-row/);
  const parts = requests[2].contents.flatMap(message => message.parts);
  assert.deepEqual(parts.filter(part => part.functionResponse).map(part => part.functionResponse.name),
    ['compare_invoice', 'inspect_statement']);
});

test('mailbox state is available as a verified tool result without mail identifiers or content', async () => {
  const calls = [];
  const names = ['inspect_outreach', 'compare_invoice', 'inspect_statement', 'wait_for_statement'];
  const result = await runCaseAgent({
    invoice: { mismatch_type: 'MISSING_IN_2B', invoice_number: 'PRIVATE-INVOICE', invoice_id: 'PRIVATE-ROW' },
    covered: true, period: '2026-03',
    outreach: {
      recipient: 'private@example.test', subject: 'PRIVATE-SUBJECT', reply_id: 'PRIVATE-MESSAGE',
      messages: [{ kind: 'first', state: 'sent', body: 'PRIVATE-BODY', thread_id: 'PRIVATE-THREAD' },
        { kind: 'reminder', state: 'canceled', reason: 'reply_received' }],
    },
    choose: async (allowed, contents, timeout) => {
      const name = names[calls.length];
      assert.ok(allowed.includes(name));
      assert.ok(timeout > 0 && timeout <= 4000);
      calls.push(structuredClone(contents));
      return { role: 'model', parts: [{ functionCall: { name, args: {} } }] };
    },
  });
  assert.equal(result.source, 'gemini');
  assert.equal(result.action, 'wait_for_statement');
  assert.deepEqual(result.trace[0], { tool: 'inspect_outreach', result: {
    first_email: 'sent', reminder: 'canceled', supplier_replied: true, approval_withdrawn: false,
    response_window_closed: false, delivery_needs_review: false, approval_expired: false,
  } });
  assert.deepEqual(calls.at(-1)[2].parts[0].functionResponse.response, result.trace[0].result);
  assert.doesNotMatch(JSON.stringify(calls), /PRIVATE-|private@example/);
  console.log('Planner mailbox evidence: first sent | reminder canceled | supplier replied | no mail contents or identifiers');
});

test('a tool call with array arguments falls back to rules', async () => {
  let calls = 0;
  const result = await runCaseAgent({
    invoice: { mismatch_type: 'DUPLICATE_CLAIM' }, covered: true, period: '2026-03',
    choose: async allowed => {
      calls++;
      return { role: 'model', parts: [{ functionCall: { name: allowed[0], args: [] } }] };
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.source, 'rules');
  assert.equal(result.action, 'assign_internal_review');
});

test('the outreach tool shares the investigation deadline with the other tools', async t => {
  const times = [0, 100, 4300, 8400, 12001];
  t.mock.method(performance, 'now', () => times.shift());
  const timeouts = [];
  const result = await runCaseAgent({
    invoice: { mismatch_type: 'MISSING_IN_2B' }, covered: true, period: '2026-03',
    outreach: { messages: [{ kind: 'first', state: 'sent' }] },
    choose: async (allowed, _contents, timeout) => {
      timeouts.push(timeout);
      return { role: 'model', parts: [{ functionCall: { name: allowed[0], args: {} } }] };
    },
  });
  assert.deepEqual(timeouts, [4000, 4000, 3600]);
  assert.equal(result.source, 'rules');
  assert.equal(result.action, 'wait_for_statement');
});
