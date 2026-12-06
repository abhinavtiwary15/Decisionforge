const { createHash, randomUUID } = require('node:crypto');
const { existsSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const { reconciliation_risk_ranked } = require('./view-contract.json');
const { installOutreach, parseApproval, readOutreach, cancelPending, saveApproval, createOutreachWorker } = require('./case-outreach');
const { runCaseAgent, outreachObservation } = require('./case-agent');
const { installFirmClose, registerFirmCloseRoutes } = require('./firm-close');
const { currentInputPair, matchesCurrentInputs } = require('./close-pack');
const { installFirmMemory, readMemory, registerFirmMemoryRoute } = require('./firm-memory');
const { installCaseEvents, recordCaseEvent, recentCaseEvents } = require('./case-events');

const reconciliationId = /^[a-f0-9]{64}$/;
const caseId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const verified = record => record.mismatch_type === 'CLEAN_MATCH' && Boolean(record.invoice_id && record.gstr2b_id);
const filingPeriod = record => record.local_filing_period || record.filing_period || record.pr_invoice_date?.slice(0, 7) || null;
const optionalEvidence = ['flag_type', 'duplicate_anchor', 'case_resolution', 'canonical_reconciliation_id'];
const fields = [...reconciliation_risk_ranked, 'local_filing_period', 'statement_import_id', 'purchase_import_id', 'data_source',
  ...optionalEvidence];
const snapshot = record => JSON.stringify(fields.filter(field =>
  field !== 'scored_at' && (!optionalEvidence.includes(field) || record[field] != null)).map(field => record[field] ?? null));
const outreachTypes = new Set(['MISSING_IN_2B', 'AMOUNT_MISMATCH', 'TIMING_DIFFERENCE']);
const EVIDENCE_POLL_MS = 300_000;

function registerCaseRoutes(routes, { findInvoice, localRows, hasStatement, periodInputs, vendorHistory, dataDir, demoMode, mailbox, intake,
  chooseCaseTool, fixturePlanner, now = Date.now }) {
  let db;
  const directory = process.env.DECISIONFORGE_CASE_DIR || path.join(dataDir, 'local-cases');
  const database = path.join(directory, 'cases.sqlite');
  const investigations = new Set();
  const clientScope = 'tenant = ? AND client_gstin IN (SELECT value FROM json_each(?))';
  const scope = req => [req.auth.tenant, JSON.stringify(req.auth.clients)];
  const missing = res => res.status(404).json({ error: 'Case or reconciliation record not found.', code: 'CASE_NOT_FOUND' });
  const stale = res => res.status(409).json({ error: 'Case evidence changed. Reload the case.', code: 'CASE_EVIDENCE_CHANGED' });
  const localPending = res => res.status(409).json({
    error: 'Current local evidence is unavailable for this invoice. Check the latest imports before continuing.',
    code: 'CASE_LOCAL_EVIDENCE_UNAVAILABLE',
  });

  function store() {
    if (db) return db;
    const { DatabaseSync } = require('node:sqlite');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const connection = new DatabaseSync(database);
    try {
      connection.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 500;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS close_periods (
          id TEXT PRIMARY KEY, tenant TEXT NOT NULL, client_gstin TEXT NOT NULL,
          filing_period TEXT NOT NULL, created_at TEXT NOT NULL,
          UNIQUE (tenant, client_gstin, filing_period)
        );
        CREATE TABLE IF NOT EXISTS cases (
          id TEXT PRIMARY KEY, tenant TEXT NOT NULL, client_gstin TEXT NOT NULL,
          reconciliation_id TEXT NOT NULL, filing_period TEXT, owner_user_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE (tenant, client_gstin, reconciliation_id)
        );
        CREATE TABLE IF NOT EXISTS case_evidence (
          case_id TEXT NOT NULL REFERENCES cases(id), version INTEGER NOT NULL,
          fingerprint TEXT NOT NULL, event TEXT NOT NULL, actor_user_id TEXT NOT NULL,
          captured_at TEXT NOT NULL, record TEXT NOT NULL,
          PRIMARY KEY (case_id, version)
        );
        CREATE TABLE IF NOT EXISTS case_signoffs (
          case_id TEXT NOT NULL, evidence_version INTEGER NOT NULL,
          actor_user_id TEXT NOT NULL, signed_at TEXT NOT NULL,
          PRIMARY KEY (case_id, evidence_version),
          FOREIGN KEY (case_id, evidence_version) REFERENCES case_evidence(case_id, version)
        );
        CREATE INDEX IF NOT EXISTS case_evidence_reconciliation
          ON case_evidence(json_extract(record, '$.reconciliation_id'));
        CREATE TABLE IF NOT EXISTS case_agent_runs (
          id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id),
          evidence_version INTEGER NOT NULL, observed_hash TEXT NOT NULL,
          started_at INTEGER NOT NULL, result TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS case_agent_latest ON case_agent_runs (case_id, started_at DESC);
        CREATE TABLE IF NOT EXISTS case_agent_waits (
          case_id TEXT PRIMARY KEY REFERENCES cases(id), due_at INTEGER NOT NULL, wake_reply_id TEXT
        );
      `);
      installOutreach(connection);
      installFirmClose(connection);
      installFirmMemory(connection);
      installCaseEvents(connection);
    } catch (err) {
      connection.close();
      throw err;
    }
    db = connection;
    return db;
  }

  function transaction(run) {
    const connection = store();
    connection.exec('BEGIN IMMEDIATE');
    try {
      const result = run(connection);
      connection.exec('COMMIT');
      return result;
    } catch (err) {
      connection.exec('ROLLBACK');
      throw err;
    }
  }

  function readCase(connection, req, id) {
    return connection.prepare(`SELECT id, client_gstin, reconciliation_id, filing_period, owner_user_id, created_at,
      (SELECT id FROM close_periods WHERE tenant = cases.tenant AND client_gstin = cases.client_gstin
        AND filing_period = cases.filing_period) AS close_period_id
      FROM cases WHERE id = ? AND ${clientScope}`).get(id, ...scope(req));
  }

  function withEvidence(connection, req, row) {
    const evidence = connection.prepare(`SELECT version, event, actor_user_id, captured_at, record
      FROM case_evidence WHERE case_id = ? ORDER BY version`).all(row.id)
      .map(entry => ({ ...entry, record: JSON.parse(entry.record) }));
    const signoffs = connection.prepare(`SELECT evidence_version, actor_user_id, signed_at
      FROM case_signoffs WHERE case_id = ? ORDER BY evidence_version`).all(row.id);
    const latest = evidence.at(-1);
    let status = 'open';
    if (verified(latest.record)) status = signoffs.at(-1)?.evidence_version === latest.version
      ? 'closed' : 'awaiting_ca_signoff';
    const duplicateEvidenceStale = latest.record.case_resolution === 'duplicate_removed' &&
      !matchesCurrentInputs(latest.record, currentInputPair(periodInputs(req, [row.client_gstin + ':' + row.filing_period])));
    if (duplicateEvidenceStale) status = 'open';
    const run = latestRun(connection, row.id);
    return { ...row, status, evidence_version: latest.version, evidence, signoffs, handoffs: firmClose.caseHandoffs(connection, row.id),
      timeline: recentCaseEvents(connection, row.id), duplicate_evidence_stale: duplicateEvidenceStale,
      investigation: run && { ...JSON.parse(run.result), id: run.id, evidence_version: run.evidence_version },
      ...(mailbox && { outreach: readOutreach(connection, row.id) }) };
  }

  function appendEvidence(connection, req, id, version, invoice) {
    const record = JSON.stringify(Object.fromEntries(fields.map(field => [field, invoice[field] ?? null])));
    // A fresh scoring timestamp alone does not change the underlying evidence.
    const fingerprint = createHash('sha256').update(snapshot(invoice)).digest('hex');
    const previous = connection.prepare(`SELECT fingerprint, json_extract(record, '$.reconciliation_id') AS reconciliation_id
      FROM case_evidence WHERE case_id = ? AND version = ?`)
      .get(id, version - 1);
    if (previous?.fingerprint === fingerprint) return;
    const replaced = previous?.reconciliation_id && previous.reconciliation_id !== invoice.reconciliation_id;
    if (replaced) {
      const existing = findCase(req, invoice.reconciliation_id);
      if (existing && existing.id !== id) return false;
      connection.prepare('UPDATE cases SET reconciliation_id = ? WHERE id = ?').run(invoice.reconciliation_id, id);
    }
    connection.prepare(`INSERT INTO case_evidence
      (case_id, version, fingerprint, event, actor_user_id, captured_at, record) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, version, fingerprint, replaced ? 'replacement_evidence_linked' : version === 1 ? 'case_opened' :
        invoice.case_resolution === 'duplicate_removed' ? 'duplicate_removal_verified' : 'evidence_refreshed',
        req.auth.user_id, new Date().toISOString(), record);
    if (version > 1) cancelPending(connection, id, now(), 'evidence_changed');
  }

  function currentVersion(connection, id) {
    return connection.prepare('SELECT MAX(version) AS version FROM case_evidence WHERE case_id = ?').get(id).version;
  }

  function recordedEvidence(connection, id, version) {
    return JSON.parse(connection.prepare('SELECT record FROM case_evidence WHERE case_id = ? AND version = ?')
      .get(id, version).record);
  }

  function localInvoiceGroup(req, client, period, invoice) {
    if (!invoice.invoice_number || !invoice.vendor_gstin) return [];
    return (localRows(req) ?? []).filter(candidate => candidate.client_gstin === client &&
      candidate.local_filing_period === period && candidate.vendor_gstin === invoice.vendor_gstin &&
      candidate.invoice_number === invoice.invoice_number);
  }

  function identifyDuplicate(req, invoice, anchor) {
    if (invoice.mismatch_type !== 'DUPLICATE_CLAIM' || invoice.data_source !== 'imported_locally') return invoice;
    if (!anchor) {
      const group = localInvoiceGroup(req, invoice.client_gstin, filingPeriod(invoice), invoice);
      const statementRows = group.filter(candidate => candidate.gstr2b_id);
      const original = statementRows[0];
      if (statementRows.length !== 1 || !original.invoice_id || original.occurrence_index !== 1 ||
          !original.statement_import_id || !invoice.purchase_import_id) return invoice;
      anchor = { source_register: invoice.purchase_import_id, statement_receipt: original.statement_import_id,
        statement_row: original.gstr2b_id };
    }
    return { ...invoice, duplicate_anchor: anchor };
  }

  function correctedDuplicate(req, row, previous) {
    const anchor = previous.duplicate_anchor;
    if (!anchor) return null;
    const group = localInvoiceGroup(req, row.client_gstin, row.filing_period, previous);
    const candidate = group[0];
    if (group.length !== 1 || !verified(candidate) || candidate.occurrence_index !== 1 ||
        candidate.purchase_import_id === anchor.source_register || candidate.gstr2b_id !== anchor.statement_row ||
        (candidate.statement_import_id !== anchor.statement_receipt && previous.case_resolution !== 'duplicate_removed')) return null;
    return { ...candidate, reconciliation_id: row.reconciliation_id, case_resolution: 'duplicate_removed', duplicate_anchor: anchor,
      canonical_reconciliation_id: candidate.reconciliation_id };
  }

  function replacementInvoice(req, row, previous) {
    if (previous.data_source !== 'imported_locally' || previous.flag_type !== 'UNKNOWN_AMOUNT' ||
        !previous.invoice_id || !previous.gstr2b_id || !previous.invoice_number || !previous.vendor_gstin) return null;
    const prMissing = previous.pr_taxable_value == null || previous.pr_total_itc_claimed == null;
    const statementMissing = previous.b_taxable_value == null || previous.b_itc_available == null;
    if (prMissing === statementMissing) return null;
    const candidates = localInvoiceGroup(req, row.client_gstin, row.filing_period, previous);
    if (candidates.length !== 1 || !verified(candidates[0])) return null;
    const candidate = candidates[0];
    const correctRegister = candidate.gstr2b_id === previous.gstr2b_id &&
      candidate.statement_import_id === previous.statement_import_id && candidate.purchase_import_id !== previous.purchase_import_id;
    const correctStatement = candidate.invoice_id === previous.invoice_id &&
      candidate.purchase_import_id === previous.purchase_import_id && candidate.statement_import_id !== previous.statement_import_id;
    return (prMissing ? correctRegister : correctStatement) ? candidate : null;
  }

  async function caseInvoice(req, row, previous) {
    const current = await findInvoice(req, previous.reconciliation_id || row.reconciliation_id, {
      localOnly: previous.data_source === 'imported_locally', includeQuality: true,
    });
    if (current) return identifyDuplicate(req, current, previous.duplicate_anchor);
    return correctedDuplicate(req, row, previous) || replacementInvoice(req, row, previous);
  }

  function latestRun(connection, id) {
    return connection.prepare(`SELECT * FROM case_agent_runs WHERE case_id = ?
      ORDER BY started_at DESC, rowid DESC LIMIT 1`).get(id) || null;
  }

  function findCase(req, id) {
    const connection = store();
    const match = connection.prepare(`SELECT id FROM cases WHERE reconciliation_id = ? AND ${clientScope}`)
      .get(id, ...scope(req)) ?? connection.prepare(`SELECT DISTINCT c.id FROM case_evidence e JOIN cases c ON e.case_id = c.id
        WHERE json_extract(e.record, '$.reconciliation_id') = ? AND c.tenant = ?
        AND c.client_gstin IN (SELECT value FROM json_each(?)) LIMIT 1`).get(id, ...scope(req));
    return match ? readCase(connection, req, match.id) : null;
  }

  function findReplacementCase(connection, req, invoice) {
    if (invoice.data_source !== 'imported_locally' || !verified(invoice)) return null;
    const rows = connection.prepare(`SELECT c.id, c.client_gstin, c.filing_period, e.record
      FROM cases c JOIN case_evidence e ON e.case_id = c.id
      AND e.version = (SELECT MAX(version) FROM case_evidence WHERE case_id = c.id)
      WHERE c.tenant = ? AND c.client_gstin = ? AND c.filing_period = ?
      AND json_extract(e.record, '$.flag_type') = 'UNKNOWN_AMOUNT'
      AND json_extract(e.record, '$.vendor_gstin') = ? AND json_extract(e.record, '$.invoice_number') = ?`)
      .all(req.auth.tenant, invoice.client_gstin, filingPeriod(invoice), invoice.vendor_gstin, invoice.invoice_number);
    const matches = rows.filter(row =>
      replacementInvoice(req, row, JSON.parse(row.record))?.reconciliation_id === invoice.reconciliation_id);
    return matches.length === 1 ? readCase(connection, req, matches[0].id) : null;
  }

  function responseBody(req, row) {
    const connection = store();
    const result = withEvidence(connection, req, row);
    return { ...result, can_sign_off: req.auth.case_role === 'ca',
      memory: readMemory(connection, req.auth.tenant, row.client_gstin, result.evidence.at(-1).record) };
  }

  function handler(run) {
    return async (req, res) => {
      if (!req.auth.user_id) return res.status(403).json({
        error: 'Case access requires a named user.', code: 'CASE_USER_REQUIRED',
      });
      if (demoMode() || process.env.VERCEL) return res.status(503).json({
        error: 'Durable case storage is unavailable in this deployment.', code: 'CASE_STORAGE_UNAVAILABLE',
      });
      if (req.params.id && !caseId.test(req.params.id)) return missing(res);
      try {
        await run(req, res);
      } catch {
        return res.status(503).json({ error: 'Could not access the case or its evidence.', code: 'CASE_UNAVAILABLE' });
      }
    };
  }

  const firmClose = registerFirmCloseRoutes(routes, { handler, store, transaction, readCase, periodInputs, responseBody, intake, now });
  registerFirmMemoryRoute(routes, { handler, transaction, readCase, responseBody, now });

  routes.post('/cases', handler(async (req, res) => {
    const id = req.body?.reconciliation_id;
    if (typeof id !== 'string' || !reconciliationId.test(id)) return res.status(400).json({
      error: 'A valid reconciliation_id is required.', code: 'INVALID_RECONCILIATION_ID',
    });
    const existing = findCase(req, id);
    if (existing) return res.json(responseBody(req, existing));
    const invoice = await findInvoice(req, id, { includeQuality: true });
    if (!invoice || !req.auth.clients.includes(invoice.client_gstin)) return missing(res);
    const result = transaction(connection => {
      const linked = findCase(req, id) || findReplacementCase(connection, req, invoice);
      if (linked) return { created: false, body: responseBody(req, linked) };
      const proposed = randomUUID();
      const key = [req.auth.tenant, invoice.client_gstin, id];
      const period = filingPeriod(invoice);
      const now = new Date().toISOString();
      if (/^\d{4}-(0[1-9]|1[0-2])$/.test(period ?? '')) {
        const periodId = randomUUID();
        const createdPeriod = connection.prepare(`INSERT INTO close_periods (id, tenant, client_gstin, filing_period, created_at)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant, client_gstin, filing_period) DO NOTHING`)
          .run(periodId, req.auth.tenant, invoice.client_gstin, period, now);
        if (createdPeriod.changes === 1 && req.auth.case_role === 'ca') {
          const [year, mon] = period.split('-').map(Number);
          const due = mon === 12 ? `${year + 1}-01-20` : `${year}-${String(mon + 1).padStart(2, '0')}-20`;
          connection.prepare(`INSERT INTO close_assignments (period_id, owner_user_id, reviewer_user_id, due_date, revision)
            VALUES (?, ?, ?, ?, 1) ON CONFLICT(period_id) DO NOTHING`)
            .run(periodId, req.auth.user_id, req.auth.user_id, due);
        }
      }
      const insert = connection.prepare(`INSERT INTO cases
        (id, tenant, client_gstin, reconciliation_id, filing_period, owner_user_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant, client_gstin, reconciliation_id) DO NOTHING`)
        .run(proposed, ...key, period, req.auth.user_id, now);
      const created = insert.changes === 1;
      if (created) appendEvidence(connection, req, proposed, 1, identifyDuplicate(req, invoice));
      const row = connection.prepare('SELECT id FROM cases WHERE tenant = ? AND client_gstin = ? AND reconciliation_id = ?')
        .get(...key);
      return { created, body: responseBody(req, readCase(connection, req, row.id)) };
    });
    return res.status(result.created ? 201 : 200).json(result.body);
  }));

  routes.get('/cases', handler((req, res) => {
    const id = req.query.reconciliation_id;
    if (typeof id !== 'string' || !reconciliationId.test(id)) return res.status(400).json({
      error: 'A valid reconciliation_id is required.', code: 'INVALID_RECONCILIATION_ID',
    });
    const row = findCase(req, id);
    return row ? res.json(responseBody(req, row)) : missing(res);
  }));

  routes.get('/cases/:id', handler((req, res) => {
    const row = readCase(store(), req, req.params.id);
    return row ? res.json(responseBody(req, row)) : missing(res);
  }));

  async function updateEvidence(req, res, sign = false) {
    const expected = req.body?.expected_version;
    if (!Number.isSafeInteger(expected) || expected < 1) return res.status(400).json({
      error: 'A valid expected_version is required.', code: 'INVALID_EVIDENCE_VERSION',
    });
    const row = readCase(store(), req, req.params.id);
    if (!row) return missing(res);
    if (sign && req.auth.case_role !== 'ca') return res.status(403).json({
      error: 'Case sign-off requires a CA.', code: 'CASE_SIGNOFF_FORBIDDEN',
    });
    if (currentVersion(store(), row.id) !== expected) return stale(res);
    const previous = recordedEvidence(store(), row.id, expected);
    const invoice = await caseInvoice(req, row, previous);
    if (!invoice && previous.data_source === 'imported_locally') return localPending(res);
    if (!invoice || invoice.client_gstin !== row.client_gstin ||
        filingPeriod(invoice) !== row.filing_period) return missing(res);
    const result = transaction(connection => {
      if (currentVersion(connection, row.id) !== expected) return null;
      if (appendEvidence(connection, req, row.id, expected + 1, invoice) === false) return null;
      if (sign) {
        if (currentVersion(connection, row.id) !== expected) return null;
        if (!verified(invoice)) return { unverified: true };
        connection.prepare(`INSERT INTO case_signoffs (case_id, evidence_version, actor_user_id, signed_at)
          VALUES (?, ?, ?, ?) ON CONFLICT (case_id, evidence_version) DO NOTHING`)
          .run(row.id, expected, req.auth.user_id, new Date().toISOString());
        connection.prepare('UPDATE case_outreach SET next_poll_at = NULL WHERE case_id = ?').run(row.id);
      }
      return responseBody(req, readCase(connection, req, row.id));
    });
    if (result?.unverified) return res.status(422).json({
      error: 'The invoice needs a verified clean match before it can be signed off.', code: 'CASE_NOT_VERIFIED',
    });
    return result ? res.json(result) : stale(res);
  }

  routes.post('/cases/:id/evidence', handler((req, res) => updateEvidence(req, res)));
  routes.post('/cases/:id/sign-off', handler((req, res) => updateEvidence(req, res, true)));

  async function currentOutreachEvidence(req, row, expected) {
    const latest = store().prepare('SELECT record FROM case_evidence WHERE case_id = ? AND version = ?').get(row.id, expected);
    if (!latest) return false;
    const previous = JSON.parse(latest.record);
    if (!outreachTypes.has(previous.mismatch_type)) return false;
    const invoice = await caseInvoice(req, row, previous);
    return invoice && invoice.client_gstin === row.client_gstin && filingPeriod(invoice) === row.filing_period &&
      snapshot(invoice) === snapshot(previous) && await hasStatement(req, invoice, row.filing_period);
  }

  routes.post('/cases/:id/outreach', handler(async (req, res) => {
    const row = readCase(store(), req, req.params.id);
    if (!row) return missing(res);
    if (req.auth.case_role !== 'ca') return res.status(403).json({ error: 'Outreach approval requires a CA.' });
    if (!mailbox) return res.status(503).json({ error: 'The firm mailbox is unavailable.' });
    const approval = parseApproval(req.body, now());
    if (!approval || !mailbox.allows(req.auth.tenant, approval.recipient)) {
      return res.status(400).json({ error: 'A permitted test recipient, two messages, and a future reminder time are required.' });
    }
    if (currentVersion(store(), row.id) !== approval.expected_version) return stale(res);
    if (!await currentOutreachEvidence(req, row, approval.expected_version)) {
      return res.status(422).json({ error: 'Review current evidence and confirm coverage for this filing period before approving outreach.' });
    }
    const result = transaction(connection => {
      if (currentVersion(connection, row.id) !== approval.expected_version) return null;
      const { contact } = responseBody(req, row).memory;
      if (contact && (!contact.active || contact.value !== approval.recipient)) return { contactChanged: true };
      if (!saveApproval(connection, row.id, approval, req.auth.user_id, now())) return false;
      connection.prepare('INSERT INTO outreach_contact_versions VALUES (?, ?)').run(row.id, contact?.revision ?? 0);
      return responseBody(req, row);
    });
    if (result?.contactChanged) return res.status(422).json({ error: 'Use the currently approved supplier contact.' });
    if (result === false) return res.status(409).json({ error: 'This case already has an outreach approval.' });
    return result ? res.status(201).json(result) : stale(res);
  }));

  function queueEvidenceCheck(connection, id, deadline) {
    connection.prepare(`INSERT INTO case_agent_waits (case_id, due_at) VALUES (?, ?)
      ON CONFLICT (case_id) DO UPDATE SET due_at = MIN(case_agent_waits.due_at, excluded.due_at)`).run(id, deadline);
  }

  routes.post('/cases/:id/outreach/withdraw', handler((req, res) => {
    const row = readCase(store(), req, req.params.id);
    if (!row) return missing(res);
    if (req.auth.case_role !== 'ca') return res.status(403).json({ error: 'Withdrawing outreach requires a CA.' });
    const result = transaction(connection => {
      const withdrawn = connection.prepare('UPDATE case_outreach SET withdrawn_at = ?, next_poll_at = NULL WHERE case_id = ? AND withdrawn_at IS NULL')
        .run(now(), row.id);
      if (withdrawn.changes) recordCaseEvent(connection, row.id, 'outreach_withdrawn', req.auth.user_id);
      cancelPending(connection, row.id, now(), 'approval_withdrawn');
      return responseBody(req, row);
    });
    return res.json(result);
  }));

  function readPriorPeriodStatus(connection, req, row, invoice) {
    const invNum = String(invoice?.invoice_number || '').trim().toUpperCase();
    const vendorGstin = String(invoice?.vendor_gstin || '').trim().toUpperCase();
    if (!row.filing_period || !invNum || !vendorGstin) {
      return { prior_cases: 0, open_in_prior_period: false, latest_prior_period: null, latest_status: null };
    }
    const prior = connection.prepare(`
      SELECT c.id, c.filing_period, e.version, e.record,
        (SELECT MAX(s.evidence_version) FROM case_signoffs s WHERE s.case_id = c.id) AS signed_version
      FROM cases c
      JOIN case_evidence e ON e.case_id = c.id AND e.version = (SELECT MAX(version) FROM case_evidence WHERE case_id = c.id)
      WHERE c.tenant = ? AND c.client_gstin = ? AND c.id != ?
        AND c.filing_period IS NOT NULL AND c.filing_period < ?
        AND UPPER(COALESCE(json_extract(e.record, '$.invoice_number'), '')) = ?
        AND UPPER(COALESCE(json_extract(e.record, '$.vendor_gstin'), '')) = ?
      ORDER BY c.filing_period DESC, c.created_at DESC
    `).all(req.auth.tenant, row.client_gstin, row.id, row.filing_period, invNum, vendorGstin);
    if (!prior.length) {
      return { prior_cases: 0, open_in_prior_period: false, latest_prior_period: null, latest_status: null };
    }
    const statusOf = entry => {
      const rec = JSON.parse(entry.record);
      if (!verified(rec)) return 'open';
      return entry.signed_version === entry.version ? 'closed' : 'awaiting_ca_signoff';
    };
    const statuses = prior.map(statusOf);
    return {
      prior_cases: prior.length,
      open_in_prior_period: statuses.some(s => s !== 'closed'),
      latest_prior_period: prior[0].filing_period,
      latest_status: statuses[0],
    };
  }

  async function investigate(req, row, automatic = false) {
    const dbConn = store();
    const version = currentVersion(dbConn, row.id);
    const previous = recordedEvidence(dbConn, row.id, version);
    const record = await caseInvoice(req, row, previous);
    if (!record && previous.data_source === 'imported_locally') return { localPending: true };
    const invoice = record?.client_gstin === row.client_gstin && filingPeriod(record) === row.filing_period ? record : null;
    const covered = Boolean(invoice && await hasStatement(req, invoice, row.filing_period));
    const outreach = readOutreach(dbConn, row.id);
    const memory = readMemory(dbConn, req.auth.tenant, row.client_gstin, invoice);
    const observation = createHash('sha256').update(JSON.stringify([
      invoice && snapshot(invoice), covered, outreachObservation(outreach), memory.playbook?.revision,
    ])).digest('hex');
    if (latestRun(dbConn, row.id)?.observed_hash === observation) return responseBody(req, row);
    const caseSummary = {
      evidence_version: version,
      case_status: verified(previous)
        ? (dbConn.prepare('SELECT 1 FROM case_signoffs WHERE case_id = ? AND evidence_version = ?').get(row.id, version) ? 'closed' : 'awaiting_ca_signoff')
        : 'open',
    };
    const scopedVendorHistory = vendorHistory && invoice?.vendor_gstin
      ? (vendorHistory(req, row.client_gstin, row.filing_period, invoice.vendor_gstin) ?? {
        total_invoices: 0, clean_matches: 0, mismatches: 0,
        missing_in_2b: 0, amount_mismatches: 0, timing_differences: 0, duplicate_claims: 0,
      })
      : { total_invoices: 0, clean_matches: 0, mismatches: 0, missing_in_2b: 0, amount_mismatches: 0, timing_differences: 0, duplicate_claims: 0 };
    const priorStatus = readPriorPeriodStatus(dbConn, req, row, invoice || previous);
    const step = await runCaseAgent({
      invoice, covered, period: row.filing_period, outreach, memory,
      caseSummary, vendorHistory: scopedVendorHistory, priorPeriodStatus: priorStatus,
      choose: chooseCaseTool,
    });
    if (fixturePlanner) {
      if (step.source === 'gemini') step.source = 'fixture';
      step.steps = (step.steps || []).map(entry => ({
        ...entry,
        source: entry.source === 'gemini' ? 'scripted' : entry.source,
      }));
    }
    if (invoice?.data_source === 'imported_locally') {
      const fresh = await caseInvoice(req, row, invoice);
      if (!fresh || snapshot(fresh) !== snapshot(invoice)) return null;
    }
    return transaction(connection => {
      if (currentVersion(connection, row.id) !== version) return null;
      if (readMemory(connection, req.auth.tenant, row.client_gstin, invoice).playbook?.revision !== memory.playbook?.revision) return null;
      if (covered && invoice && appendEvidence(connection, req, row.id, version + 1, invoice) === false) return null;
      const current = currentVersion(connection, row.id);
      if (latestRun(connection, row.id)?.observed_hash !== observation) {
        connection.prepare(`INSERT INTO case_agent_runs (id, case_id, evidence_version, observed_hash, started_at, result)
          VALUES (?, ?, ?, ?, ?, ?)`).run(randomUUID(), row.id, current, observation, now(), JSON.stringify(step));
        const compactSteps = (step.steps || []).map(({ step: n, tool, args, summary, source: src }) => ({
          step: n, tool, args, summary, source: src,
        }));
        recordCaseEvent(connection, row.id, 'investigation_recorded', req.auth.user_id,
          { action: step.action, source: step.source, evidence_version: current, steps: compactSteps });
      }
      if (['request_statement', 'wait_for_statement', 'request_corrected_source'].includes(step.action)) {
        queueEvidenceCheck(connection, row.id, now() + EVIDENCE_POLL_MS);
      } else if (automatic) {
        connection.prepare('DELETE FROM case_agent_waits WHERE case_id = ?').run(row.id);
      }
      return responseBody(req, readCase(connection, req, row.id));
    });
  }

  routes.post('/cases/:id/investigate', handler(async (req, res) => {
    const row = readCase(store(), req, req.params.id);
    if (!row) return missing(res);
    if (investigations.has(row.id) || investigations.size >= 4) {
      return res.status(409).json({ error: 'An investigation is already running. Reload the case shortly.' });
    }
    investigations.add(row.id);
    try {
      const result = await investigate(req, row);
      if (result?.localPending) return localPending(res);
      return result ? res.json(result) : stale(res);
    } finally {
      investigations.delete(row.id);
    }
  }));

  const worker = createOutreachWorker({
    store, transaction, mailbox, now,
    onFirstDelivery: (connection, id) => queueEvidenceCheck(connection, id, now() + EVIDENCE_POLL_MS),
    checkEvidence: async job => {
      if (!await currentOutreachEvidence({ auth: { tenant: job.tenant, clients: [job.client_gstin] } },
        { ...job, id: job.case_id }, job.evidence_version)) return false;
      const db = store();
      const { record } = db.prepare('SELECT record FROM case_evidence WHERE case_id = ? AND version = ?')
        .get(job.case_id, job.evidence_version);
      const { contact } = readMemory(db, job.tenant, job.client_gstin, JSON.parse(record));
      const approved = db.prepare('SELECT contact_revision FROM outreach_contact_versions WHERE case_id = ?').get(job.case_id);
      return (contact?.revision ?? 0) === (approved?.contact_revision ?? 0) && (!contact || (contact.active && contact.value === job.recipient));
    },
  });
  let ticking = false;
  return { checkStorage: store, queueLocalEvidence(tenant, client, period) {
    if (!db && !existsSync(database)) return;
    store().prepare(`INSERT INTO case_agent_waits (case_id, due_at)
      SELECT c.id, ? FROM cases c JOIN case_evidence e ON e.case_id = c.id
        AND e.version = (SELECT MAX(version) FROM case_evidence WHERE case_id = c.id)
      WHERE c.tenant = ? AND c.client_gstin = ? AND c.filing_period = ?
        AND json_extract(e.record, '$.data_source') = 'imported_locally'
      ON CONFLICT (case_id) DO UPDATE SET due_at = MIN(case_agent_waits.due_at, excluded.due_at)`)
      .run(now(), tenant, client, period);
  }, archivedEvidence(req, id) {
    if (!req.auth.user_id || demoMode() || process.env.VERCEL || (!db && !existsSync(database))) return null;
    const row = findCase(req, id);
    if (!row) return null;
    const found = store().prepare(`SELECT record FROM case_evidence WHERE case_id = ?
      AND json_extract(record, '$.reconciliation_id') = ?
      AND (json_extract(record, '$.flag_type') = 'UNKNOWN_AMOUNT' OR json_extract(record, '$.mismatch_type') = 'DUPLICATE_CLAIM')
      ORDER BY version DESC LIMIT 1`).get(row.id, id);
    return found ? { ...JSON.parse(found.record), case_evidence_archived: true } : null;
  }, async tick() {
    if (ticking || demoMode() || process.env.VERCEL) return;
    ticking = true;
    try {
      await worker.tick();
      const row = transaction(connection => {
        connection.exec(`INSERT INTO case_agent_waits (case_id, due_at, wake_reply_id)
          SELECT case_id, replied_at, reply_id FROM case_outreach WHERE reply_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM case_agent_runs r WHERE r.case_id = case_outreach.case_id
            AND r.started_at >= case_outreach.replied_at)
          ON CONFLICT (case_id) DO UPDATE SET due_at = MIN(case_agent_waits.due_at, excluded.due_at),
            wake_reply_id = excluded.wake_reply_id WHERE case_agent_waits.wake_reply_id IS NOT excluded.wake_reply_id`);
        const pending = connection.prepare(`SELECT cases.* FROM cases JOIN case_agent_waits w ON w.case_id = cases.id
          WHERE w.due_at <= ? ORDER BY w.due_at LIMIT 1`).get(now());
        if (pending) connection.prepare('UPDATE case_agent_waits SET due_at = ? WHERE case_id = ?').run(now() + EVIDENCE_POLL_MS, pending.id);
        return pending;
      });
      if (!row || investigations.has(row.id) || investigations.size >= 4) return;
      investigations.add(row.id);
      try {
        await investigate({ auth: { tenant: row.tenant, clients: [row.client_gstin], user_id: 'system:case-agent' } }, row, true);
      } finally {
        investigations.delete(row.id);
      }
    } finally {
      ticking = false;
    }
  }, reset() {
    if (!db && !existsSync(database)) return;
    transaction(connection => {
      for (const table of [
        'case_events', 'case_outbox', 'outreach_contact_versions', 'case_outreach',
        'case_agent_runs', 'case_agent_waits', 'case_signoffs', 'case_evidence',
        'close_handoffs', 'close_packs', 'client_intake_requests', 'close_assignments',
        'firm_memory_versions', 'cases', 'close_periods',
      ]) {
        connection.exec(`DELETE FROM ${table}`);
      }
    });
    investigations.clear();
  }, close() {
    if (db) {
      db.close();
      db = null;
    }
  } };
}

module.exports = { registerCaseRoutes };
