const { randomUUID } = require('node:crypto');
const { GSTIN } = require('./read-contract');
const { installClosePacks, registerClosePackRoutes, packVersions, carriedInto, currentInputPair, matchesCurrentInputs } = require('./close-pack');
const { installClientIntake, registerIntakeRoutes } = require('./client-intake');

const month = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/;
const date = /^\d{4}-\d{2}-\d{2}$/;
const isoDate = value => typeof value === 'string' && date.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

function installFirmClose(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS close_assignments (
      period_id TEXT PRIMARY KEY REFERENCES close_periods(id), owner_user_id TEXT NOT NULL,
      reviewer_user_id TEXT NOT NULL, due_date TEXT NOT NULL, revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS close_handoffs (
      id TEXT PRIMARY KEY, period_id TEXT REFERENCES close_periods(id),
      case_id TEXT REFERENCES cases(id), previous_owner TEXT, next_owner TEXT NOT NULL,
      actor_user_id TEXT NOT NULL, note TEXT NOT NULL, changed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS close_period_scope ON close_periods(tenant, client_gstin, filing_period);
    CREATE INDEX IF NOT EXISTS case_period_scope ON cases(tenant, client_gstin, filing_period);
    CREATE INDEX IF NOT EXISTS close_period_handoffs ON close_handoffs(period_id, changed_at);
    CREATE INDEX IF NOT EXISTS close_case_handoffs ON close_handoffs(case_id, changed_at);
  `);
  installClosePacks(db);
  installClientIntake(db);
}

function caseBlocker(row) {
  if (row.status === 'closed') return null;
  if (row.status === 'awaiting_ca_signoff') return 'Awaiting CA sign-off';
  if (row.expired_outreach) return 'Outreach approval expired';
  if (row.escalated || row.delivery_review) return 'Outreach needs manual review';
  return ({
    request_statement: 'Missing filing-period statement',
    request_corrected_source: 'Corrected intake document needed',
    wait_for_statement: 'Awaiting fresh statement evidence',
    assign_internal_review: 'Internal preparer review',
    prepare_outreach: 'Vendor follow-up needs approval',
    escalate: 'Investigation needs manual review',
  })[row.action] || 'Investigation open';
}

function summarizeInputs(inputs) {
  if (inputs === null) return { coverage: 'unavailable', summary: null, blocker: 'Local source coverage unavailable' };
  const pr = inputs.find(row => row.kind === 'pr');
  const statement = inputs.find(row => row.kind === 'gstr2b');
  if (!pr || !statement) return { coverage: 'missing', summary: null, blocker: !pr && !statement
    ? 'Missing purchase register and GSTR-2B' : !pr ? 'Missing purchase register' : 'Missing GSTR-2B statement' };
  if ([pr, statement].some(row => ['failed', 'quarantined'].includes(row.status))) {
    return { coverage: 'blocked', summary: null, blocker: 'Latest file needs import review' };
  }
  const paired = currentInputPair(inputs)?.run;
  if (!paired?.summary) return { coverage: 'processing', summary: null, blocker: 'Latest inputs are awaiting reconciliation' };
  return { coverage: 'reconciled', summary: JSON.parse(paired.summary), blocker: null };
}

function registerFirmCloseRoutes(routes, { handler, store, transaction, readCase, periodInputs, responseBody, intake, now }) {
  const scope = req => [req.auth.tenant, JSON.stringify(req.auth.clients)];
  const openPeriod = (db, req, id) => db.prepare(`SELECT p.*, a.owner_user_id, a.reviewer_user_id, a.due_date,
    COALESCE(a.revision, 0) AS revision FROM close_periods p LEFT JOIN close_assignments a ON a.period_id = p.id
    WHERE p.id = ? AND p.tenant = ? AND p.client_gstin IN (SELECT value FROM json_each(?))`).get(id, ...scope(req));
  const forbidden = res => res.status(403).json({ error: 'Only a CA may assign close periods or hand off cases.' });
  const notFound = res => res.status(404).json({ error: 'Close period or case not found.' });
  const conflict = res => res.status(409).json({ error: 'Ownership changed. Reload before trying again.' });

  function handoffs(db, column, id) {
    return db.prepare(`SELECT previous_owner, next_owner, actor_user_id, note, changed_at
      FROM close_handoffs WHERE ${column} = ? ORDER BY changed_at DESC, rowid DESC LIMIT 20`).all(id);
  }

  routes.get('/close-periods', handler((req, res) => {
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000 || Array.isArray(req.query.offset)) {
      return res.status(400).json({ error: 'Invalid close board offset.' });
    }
    const snapshot = transaction(db => {
      const periods = db.prepare(`SELECT p.id FROM close_periods p LEFT JOIN close_assignments a ON a.period_id = p.id
        WHERE p.tenant = ? AND p.client_gstin IN (SELECT value FROM json_each(?))
        ORDER BY a.due_date IS NULL, a.due_date, p.filing_period DESC, p.id LIMIT 26 OFFSET ?`).all(...scope(req), offset);
      const rows = periods.slice(0, 25).map(({ id }) => openPeriod(db, req, id));
      const keys = rows.map(row => row.client_gstin + ':' + row.filing_period);
      const imports = keys.length ? periodInputs(req, keys) : [];
      const data = rows.map(({ tenant: _tenant, ...row }) => {
        const source = imports?.filter(input => input.client === row.client_gstin && input.filing_period === row.filing_period) ?? null;
        const inputs = summarizeInputs(source);
        const pair = currentInputPair(source);
        const cases = db.prepare(`
          WITH current AS (
            SELECT c.*, e.version, e.captured_at,
              json_extract(e.record, '$.mismatch_type') AS mismatch,
              json_extract(e.record, '$.invoice_number') AS invoice_number,
              json_extract(e.record, '$.vendor_gstin') AS vendor_gstin,
              json_extract(e.record, '$.flag_type') AS flag_type,
              json_extract(e.record, '$.itc_at_risk') AS itc_at_risk,
              json_extract(e.record, '$.data_source') AS data_source,
              json_extract(e.record, '$.purchase_import_id') AS purchase_import_id,
              json_extract(e.record, '$.statement_import_id') AS statement_import_id,
              CASE WHEN s.evidence_version IS NOT NULL THEN 'closed'
              WHEN json_extract(e.record, '$.mismatch_type') = 'CLEAN_MATCH'
               AND json_extract(e.record, '$.invoice_id') IS NOT NULL
               AND json_extract(e.record, '$.gstr2b_id') IS NOT NULL THEN 'awaiting_ca_signoff' ELSE 'open' END AS status
            FROM cases c
            JOIN case_evidence e ON e.case_id = c.id AND e.version = (SELECT MAX(version) FROM case_evidence WHERE case_id = c.id)
            LEFT JOIN case_signoffs s ON s.case_id = c.id AND s.evidence_version = e.version
            WHERE c.tenant = ? AND c.client_gstin = ? AND c.filing_period = ?
          )
          SELECT id, reconciliation_id, invoice_number, vendor_gstin, flag_type, mismatch, itc_at_risk, status, owner_user_id, captured_at, created_at,
            data_source, purchase_import_id, statement_import_id,
            (SELECT json_extract(result, '$.action') FROM case_agent_runs WHERE case_id = current.id AND evidence_version = version
              ORDER BY started_at DESC, rowid DESC LIMIT 1) AS action,
            EXISTS(SELECT 1 FROM case_outreach WHERE case_id = current.id AND escalated_at IS NOT NULL) AS escalated,
            EXISTS(SELECT 1 FROM case_outbox WHERE case_id = current.id AND state = 'needs_review') AS delivery_review,
            EXISTS(SELECT 1 FROM case_outbox WHERE case_id = current.id AND reason = 'approval_window_expired') AS expired_outreach,
            COUNT(*) OVER() AS total_cases, MAX(captured_at) OVER() AS last_evidence_at
          FROM current ORDER BY status = 'closed', itc_at_risk DESC NULLS LAST, created_at, id LIMIT 20
        `).all(req.auth.tenant, row.client_gstin, row.filing_period);
        return { ...row, inputs, source_files: source, case_count: cases[0]?.total_cases ?? 0,
          latest_pack: packVersions(db, row.id)[0] ?? null,
          carried: carriedInto(db, { ...row, tenant: req.auth.tenant }, keys => periodInputs(req, keys)),
          last_evidence_at: cases[0]?.last_evidence_at ?? null, handoffs: handoffs(db, 'period_id', row.id),
          cases: cases.map(({ total_cases: _count, last_evidence_at: _time, ...entry }) => {
            if (entry.data_source === 'imported_locally' && !matchesCurrentInputs(entry, pair)) {
              return { ...entry, status: 'open', blocker: 'Review latest import evidence' };
            }
            return { ...entry, blocker: caseBlocker(entry) };
          }) };
      });
      return { data, next_offset: periods.length > 25 ? offset + 25 : null };
    });
    return res.json({ ...snapshot, can_manage: req.auth.case_role === 'ca', clients: req.auth.clients });
  }));

  routes.get('/close-members/:client', handler((req, res) => {
    if (!req.auth.clients.includes(req.params.client)) return notFound(res);
    return res.json(req.caseMembers(req.params.client));
  }));

  registerClosePackRoutes(routes, { handler, transaction, openPeriod, periodInputs, summarizeInputs, now });
  registerIntakeRoutes(routes, { ...intake, handler, transaction, store, openPeriod, now });

  routes.post('/close-periods', handler((req, res) => {
    if (req.auth.case_role !== 'ca') return forbidden(res);
    const { client_gstin, filing_period, owner_user_id, reviewer_user_id, due_date, expected_revision, note = '' } = req.body || {};
    if (typeof client_gstin !== 'string' || !GSTIN.test(client_gstin) || typeof filing_period !== 'string' ||
        !month.test(filing_period) || !isoDate(due_date) || !Number.isSafeInteger(expected_revision) || expected_revision < 0 ||
        typeof note !== 'string' || note.length > 1000) return res.status(400).json({ error: 'A client, filing period, due date and revision are required.' });
    if (!req.auth.clients.includes(client_gstin)) return notFound(res);
    const members = req.caseMembers(client_gstin);
    if (!members.some(member => member.user_id === owner_user_id) ||
        !members.some(member => member.user_id === reviewer_user_id && member.role === 'ca')) {
      return res.status(400).json({ error: 'Choose an authorized owner and CA reviewer for this client.' });
    }
    const result = transaction(db => {
      const existing = db.prepare('SELECT id FROM close_periods WHERE tenant = ? AND client_gstin = ? AND filing_period = ?')
        .get(req.auth.tenant, client_gstin, filing_period);
      const previous = existing && openPeriod(db, req, existing.id);
      if ((previous?.revision ?? 0) !== expected_revision) return null;
      const id = existing?.id || randomUUID();
      const at = new Date(now()).toISOString();
      if (!existing) db.prepare('INSERT INTO close_periods (id, tenant, client_gstin, filing_period, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, req.auth.tenant, client_gstin, filing_period, at);
      db.prepare(`INSERT INTO close_assignments VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(period_id) DO UPDATE SET owner_user_id = excluded.owner_user_id, reviewer_user_id = excluded.reviewer_user_id,
          due_date = excluded.due_date, revision = excluded.revision`)
        .run(id, owner_user_id, reviewer_user_id, due_date, expected_revision + 1);
      db.prepare(`INSERT INTO close_handoffs (id, period_id, previous_owner, next_owner, actor_user_id, note, changed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), id, previous?.owner_user_id ?? null, owner_user_id, req.auth.user_id, note, at);
      return { id, revision: expected_revision + 1 };
    });
    return result ? res.status(expected_revision ? 200 : 201).json(result) : conflict(res);
  }));

  routes.post('/cases/:id/handoff', handler((req, res) => {
    if (req.auth.case_role !== 'ca') return forbidden(res);
    const { owner_user_id, expected_owner, note } = req.body || {};
    if (typeof note !== 'string' || !note.trim() || note.length > 1000) {
      return res.status(400).json({ error: 'Enter a handoff note of up to 1,000 characters.' });
    }
    const result = transaction(db => {
      const row = readCase(db, req, req.params.id);
      if (!row) return { code: 'missing' };
      if (row.owner_user_id !== expected_owner) return { code: 'conflict' };
      if (!req.caseMembers(row.client_gstin).some(member => member.user_id === owner_user_id) || owner_user_id === expected_owner) {
        return { code: 'invalid' };
      }
      db.prepare('UPDATE cases SET owner_user_id = ? WHERE id = ?').run(owner_user_id, row.id);
      db.prepare(`INSERT INTO close_handoffs (id, case_id, previous_owner, next_owner, actor_user_id, note, changed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), row.id, expected_owner, owner_user_id, req.auth.user_id, note.trim(), new Date(now()).toISOString());
      return responseBody(req, { ...row, owner_user_id });
    });
    if (result.code === 'missing') return notFound(res);
    if (result.code === 'conflict') return conflict(res);
    if (result.code === 'invalid') return res.status(400).json({ error: 'Choose a different authorized case owner.' });
    return res.json(result);
  }));

  return { caseHandoffs: (db, id) => handoffs(db, 'case_id', id) };
}

module.exports = { installFirmClose, registerFirmCloseRoutes };
