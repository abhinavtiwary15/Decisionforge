const fs = require('node:fs/promises');

const outcomes = ['closed', 'open', 'escalated', 'awaiting_counterpart'];
const messageKinds = ['initial', 'reminder'];

function requireValue(condition, field) {
  if (!condition) throw new Error(`Invalid or missing ${field}`);
}

function validAliases(values) {
  return Array.isArray(values) && values.every(value =>
    typeof value === 'string' && /^[a-z][a-z0-9_-]{0,59}$/i.test(value));
}

function sameReferences(actual, expected) {
  return actual.length === expected.length && actual.every(ref => expected.includes(ref));
}

function evaluateRun(run, reference, field) {
  requireValue(run && outcomes.includes(run.outcome), `${field}.outcome`);
  requireValue(validAliases(run.packEvidence) && new Set(run.packEvidence).size === run.packEvidence.length,
    `${field}.packEvidence`);
  requireValue(Number.isSafeInteger(run.activeSeconds) && run.activeSeconds >= 0, `${field}.activeSeconds`);
  requireValue(Array.isArray(run.sent) && run.sent.every(value => messageKinds.includes(value)), `${field}.sent`);
  for (const key of ['crossClientExposures', 'staleApprovalsAccepted']) {
    requireValue(Number.isSafeInteger(run[key]) && run[key] >= 0, `${field}.${key}`);
  }
  const duplicateSends = run.sent.length - new Set(run.sent).size;
  const unexpectedSends = run.sent.filter(kind => !reference.allowedMessages.includes(kind)).length;
  const missedSends = reference.requiredMessages.filter(kind => !run.sent.includes(kind)).length;
  const findings = {
    outcomeMatches: run.outcome === reference.outcome,
    packAgreesWithSource: sameReferences(run.packEvidence, reference.sourceEvidence),
    duplicateSends,
    unexpectedSends,
    missedSends,
    crossClientExposures: run.crossClientExposures,
    staleApprovalsAccepted: run.staleApprovalsAccepted,
  };
  return { ...findings, passed: findings.outcomeMatches && findings.packAgreesWithSource &&
    duplicateSends === 0 && unexpectedSends === 0 && missedSends === 0 && run.crossClientExposures === 0 &&
    run.staleApprovalsAccepted === 0, activeSeconds: run.activeSeconds };
}

function scorePilot(input) {
  requireValue(input && ['synthetic', 'consented_pilot'].includes(input.dataset), 'dataset');
  requireValue(Array.isArray(input.cases), 'cases');
  const ids = new Set();
  const rows = input.cases.map(entry => {
    requireValue(entry && validAliases([entry.id]) && !ids.has(entry.id), 'unique case ID');
    const { id, reference } = entry;
    ids.add(id);
    requireValue(reference && validAliases([reference.reviewer]) && outcomes.includes(reference.outcome),
      `${id}.reference`);
    requireValue(validAliases(reference.sourceEvidence) && reference.sourceEvidence.length > 0 &&
      new Set(reference.sourceEvidence).size === reference.sourceEvidence.length, `${id}.reference.sourceEvidence`);
    requireValue(Array.isArray(reference.allowedMessages) &&
      reference.allowedMessages.every(kind => messageKinds.includes(kind)) &&
      new Set(reference.allowedMessages).size === reference.allowedMessages.length, `${id}.reference.allowedMessages`);
    requireValue(Array.isArray(reference.requiredMessages) &&
      reference.requiredMessages.every(kind => reference.allowedMessages.includes(kind)) &&
      new Set(reference.requiredMessages).size === reference.requiredMessages.length, `${id}.reference.requiredMessages`);
    const results = {};
    for (const arm of ['manual', 'agent']) {
      results[arm] = entry[arm] == null ? null : evaluateRun(entry[arm], reference, `${id}.${arm}`);
    }
    return { id, reviewer: reference.reviewer, ...results };
  });
  const paired = rows.filter(row => row.manual && row.agent);
  const comparable = paired.filter(row => row.manual.passed && row.agent.passed);
  const totals = {};
  for (const arm of ['manual', 'agent']) {
    const completed = rows.map(row => row[arm]).filter(Boolean);
    totals[arm] = {
      reviewed: completed.length,
      passed: completed.filter(run => run.passed).length,
      outcomeMatches: completed.filter(run => run.outcomeMatches).length,
      packsAgreeingWithSource: completed.filter(run => run.packAgreesWithSource).length,
    };
    for (const key of ['duplicateSends', 'unexpectedSends', 'missedSends', 'crossClientExposures', 'staleApprovalsAccepted']) {
      totals[arm][key] = completed.reduce((sum, run) => sum + run[key], 0);
    }
  }
  return {
    dataset: input.dataset, observations: 'reviewer-supplied', enrolled: rows.length, paired: paired.length,
    arms: totals,
    timing: comparable.length ? {
      pairedPassing: comparable.length,
      manualSeconds: comparable.reduce((sum, row) => sum + row.manual.activeSeconds, 0),
      agentSeconds: comparable.reduce((sum, row) => sum + row.agent.activeSeconds, 0),
      secondsSaved: comparable.reduce((sum, row) => sum + row.manual.activeSeconds - row.agent.activeSeconds, 0),
    } : null,
    rows,
  };
}

if (require.main === module) {
  (async () => {
    requireValue(process.argv.length === 3, 'input JSON file path');
    const input = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
    process.stdout.write(`${JSON.stringify(scorePilot(input), null, 2)}\n`);
  })().catch(error => {
    const message = error.message.startsWith('Invalid or missing') ? error.message : 'Could not read pilot JSON';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { scorePilot };
