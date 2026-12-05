const { randomUUID } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

const STAGE_TTL = 30 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const LEASE = 60 * 1000;
const PERIOD = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/;
const decode = value => value === null || value === undefined ? null : JSON.parse(value);

function openImportStore(directory, tenant, pendingIntakeDays = Number(process.env.DECISIONFORGE_PENDING_INTAKE_DAYS || 30)) {
  if (!Number.isSafeInteger(pendingIntakeDays) || pendingIntakeDays < 1 || pendingIntakeDays > 365) {
    throw new Error('DECISIONFORGE_PENDING_INTAKE_DAYS must be an integer from 1 to 365.');
  }
  const { DatabaseSync } = require('node:sqlite');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(directory, 'imports.sqlite'));
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 250;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS imports (
      id TEXT PRIMARY KEY, tenant TEXT NOT NULL, client TEXT NOT NULL, kind TEXT NOT NULL,
      status TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER,
      schema_id TEXT, staged_json TEXT, records_json TEXT, report_json TEXT,
      committed_at INTEGER, counterpart_id TEXT, result_json TEXT, error TEXT,
      lease_token TEXT, lease_until INTEGER
    );
    CREATE INDEX IF NOT EXISTS import_scope ON imports(tenant, client, kind, committed_at);
    CREATE INDEX IF NOT EXISTS import_counterparts ON imports(tenant, client, counterpart_id, committed_at);
    CREATE INDEX IF NOT EXISTS import_jobs ON imports(tenant, status, lease_until);
    CREATE INDEX IF NOT EXISTS import_retention ON imports(tenant, status, created_at);
    CREATE TABLE IF NOT EXISTS mappings (
      tenant TEXT NOT NULL, client TEXT NOT NULL, schema_id TEXT NOT NULL, mapping_json TEXT NOT NULL,
      PRIMARY KEY (tenant, client)
    );
    CREATE TABLE IF NOT EXISTS mapping_approvals (
      tenant TEXT NOT NULL, client TEXT NOT NULL, schema_id TEXT NOT NULL, revision INTEGER NOT NULL,
      mapping_json TEXT NOT NULL, approved_by TEXT NOT NULL, approved_at TEXT NOT NULL, import_id TEXT NOT NULL,
      PRIMARY KEY (tenant, client, schema_id, revision)
    );
    CREATE TABLE IF NOT EXISTS intake_documents (
      tenant TEXT NOT NULL, client TEXT NOT NULL, period TEXT NOT NULL, kind TEXT NOT NULL,
      document_hash TEXT NOT NULL, import_id TEXT NOT NULL REFERENCES imports(id),
      PRIMARY KEY (tenant, client, period, kind, document_hash)
    );
    CREATE TABLE IF NOT EXISTS intake_receipts (
      request_id TEXT NOT NULL, kind TEXT NOT NULL, import_id TEXT NOT NULL REFERENCES imports(id),
      document_hash TEXT NOT NULL,
      PRIMARY KEY (request_id, kind)
    );
  `);

  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  transaction(() => {
    const columns = db.prepare('PRAGMA table_info(imports)').all();
    if (!columns.some(column => column.name === 'filing_period')) {
      db.exec('ALTER TABLE imports ADD COLUMN filing_period TEXT');
      db.exec(`UPDATE imports SET status = 'awaiting_counterpart', counterpart_id = NULL,
        lease_token = NULL, lease_until = NULL WHERE status IN ('queued', 'reconciling')`);
    }
    db.exec('CREATE INDEX IF NOT EXISTS import_period ON imports(tenant, client, filing_period, kind, committed_at)');
  });

  function get(client, id) {
    return db.prepare('SELECT * FROM imports WHERE tenant = ? AND client = ? AND id = ?').get(tenant, client, id);
  }

  function prune(now = Date.now()) {
    return transaction(() => {
      const temporary = db.prepare("DELETE FROM imports WHERE tenant = ? AND status = 'staged' AND expires_at <= ?")
        .run(tenant, now).changes;
      const aged = db.prepare(`UPDATE imports SET status = 'expired', staged_json = NULL
        WHERE tenant = ? AND status = 'staged' AND expires_at IS NULL AND created_at <= ?
        AND id IN (SELECT import_id FROM intake_documents WHERE tenant = ?)`)
        .run(tenant, now - pendingIntakeDays * DAY, tenant).changes;
      if (aged) db.prepare(`DELETE FROM intake_documents WHERE tenant = ?
        AND import_id IN (SELECT id FROM imports WHERE tenant = ? AND status = 'expired')`).run(tenant, tenant);
      return temporary + aged;
    });
  }

  function stage(client, kind, data, schemaId) {
    const id = randomUUID();
    const now = Date.now();
    db.prepare(`
      INSERT INTO imports(id, tenant, client, kind, status, created_at, expires_at, schema_id, staged_json)
      VALUES (?, ?, ?, ?, 'staged', ?, ?, ?, ?)
    `).run(id, tenant, client, kind, now, now + STAGE_TTL, schemaId, JSON.stringify(data));
    return get(client, id);
  }

  function receiveIntake({ id, client, period }, kind, data, schemaId) {
    return transaction(() => {
      const hash = data.source_document_hash;
      const receipt = db.prepare('SELECT * FROM intake_receipts WHERE request_id = ? AND kind = ?').get(id, kind);
      if (receipt) return receipt.document_hash === hash ? get(client, receipt.import_id) : null;
      let record = db.prepare(`SELECT import_id FROM intake_documents
        WHERE tenant = ? AND client = ? AND period = ? AND kind = ? AND document_hash = ?`).get(tenant, client, period, kind, hash);
      if (!record) {
        const newId = randomUUID();
        db.prepare(`INSERT INTO imports (id, tenant, client, kind, status, created_at, schema_id, staged_json, filing_period)
          VALUES (?, ?, ?, ?, 'staged', ?, ?, ?, ?)`).run(newId, tenant, client, kind, Date.now(), schemaId, JSON.stringify(data), period);
        db.prepare('INSERT INTO intake_documents VALUES (?, ?, ?, ?, ?, ?)').run(tenant, client, period, kind, hash, newId);
        record = { import_id: newId };
      }
      db.prepare('INSERT INTO intake_receipts VALUES (?, ?, ?, ?)').run(id, kind, record.import_id, hash);
      return get(client, record.import_id);
    });
  }

  function intakeReceipts({ id, client }) {
    return db.prepare(`SELECT r.kind, i.id AS import_id, i.status
      FROM intake_receipts r JOIN imports i ON i.id = r.import_id
      WHERE r.request_id = ? AND i.tenant = ? AND i.client = ? ORDER BY r.kind`).all(id, tenant, client);
  }

  function mapping(client) {
    const row = db.prepare('SELECT * FROM mappings WHERE tenant = ? AND client = ?').get(tenant, client);
    return row ? { schema_id: row.schema_id, mapping: decode(row.mapping_json) } : null;
  }

  function saveMapping(client, schemaId, value) {
    db.prepare(`
      INSERT INTO mappings (tenant, client, schema_id, mapping_json) VALUES (?, ?, ?, ?)
      ON CONFLICT(tenant, client) DO UPDATE SET schema_id = excluded.schema_id, mapping_json = excluded.mapping_json
    `).run(tenant, client, schemaId, JSON.stringify(value));
  }

  function mappingApproval(client, schemaId) {
    const row = db.prepare(`SELECT revision, mapping_json, approved_by, approved_at, import_id
      FROM mapping_approvals WHERE tenant = ? AND client = ? AND schema_id = ? ORDER BY revision DESC LIMIT 1`)
      .get(tenant, client, schemaId);
    if (!row) return null;
    const { mapping_json, ...approval } = row;
    return { ...approval, mapping: decode(mapping_json) };
  }

  function approveMapping(client, schemaId, value, actor, importId, expectedRevision) {
    return transaction(() => {
      const previous = mappingApproval(client, schemaId);
      if ((previous?.revision ?? 0) !== expectedRevision) return null;
      db.prepare('INSERT INTO mapping_approvals VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(tenant, client, schemaId, expectedRevision + 1, JSON.stringify(value), actor, new Date().toISOString(), importId);
      return mappingApproval(client, schemaId);
    });
  }

  function commit(client, id, records, report, quarantined) {
    return transaction(() => {
      const row = get(client, id);
      if (!row || row.status !== 'staged') return row;
      const now = Date.now();
      if (row.expires_at !== null && row.expires_at <= now) return null;
      const period = typeof report.filing_period === 'string' && PERIOD.test(report.filing_period) ? report.filing_period : null;
      const latest = period && db.prepare(`
        SELECT id, status FROM imports WHERE tenant = ? AND client = ? AND kind != ? AND filing_period = ?
        AND committed_at IS NOT NULL
        ORDER BY committed_at DESC, rowid DESC LIMIT 1
      `).get(tenant, client, row.kind, period);
      const other = ['quarantined', 'failed'].includes(latest?.status) ? null : latest;
      const status = quarantined ? 'quarantined' : other ? 'queued' : 'awaiting_counterpart';
      db.prepare(`
        UPDATE imports SET status = ?, committed_at = ?, counterpart_id = ?, filing_period = ?, records_json = ?,
          report_json = ?, staged_json = NULL, expires_at = NULL WHERE tenant = ? AND client = ? AND id = ?
      `).run(status, now, quarantined ? null : other?.id ?? null, period, JSON.stringify(records), JSON.stringify(report), tenant, client, id);
      return get(client, id);
    });
  }

  function reconciliationFor(row) {
    if (row.status !== 'awaiting_counterpart') return row;
    return db.prepare(`
      SELECT * FROM imports WHERE tenant = ? AND client = ? AND counterpart_id = ?
      ORDER BY committed_at DESC, rowid DESC LIMIT 1
    `).get(tenant, row.client, row.id) || row;
  }

  function claim(now = Date.now()) {
    return transaction(() => {
      const row = db.prepare(`
        SELECT * FROM imports WHERE tenant = ? AND
        (status = 'queued' OR (status = 'reconciling' AND lease_until <= ?))
        ORDER BY committed_at, rowid LIMIT 1
      `).get(tenant, now);
      if (!row) return null;
      const lease = randomUUID();
      db.prepare("UPDATE imports SET status = 'reconciling', lease_until = ?, lease_token = ? WHERE id = ? AND tenant = ?")
        .run(now + LEASE, lease, row.id, tenant);
      const counterpart = get(row.client, row.counterpart_id);
      return { id: row.id, lease, client: row.client, filing_period: row.filing_period,
        kind: row.kind, records: row.records_json, counterpart: counterpart?.records_json };
    });
  }

  function finish(id, lease, result, error) {
    return db.prepare(`
      UPDATE imports SET status = ?, result_json = ?, error = ?, lease_token = NULL, lease_until = NULL
      WHERE id = ? AND tenant = ? AND lease_token = ? AND status = 'reconciling'
    `).run(error ? 'failed' : 'completed', result === null ? null : JSON.stringify({ ...result, scored_at: new Date().toISOString() }),
      error, id, tenant, lease).changes === 1;
  }

  function completedRows(clients) {
    return db.prepare(`WITH ranked AS (
      SELECT id, client, kind, status, filing_period, result_json, counterpart_id,
        ROW_NUMBER() OVER (PARTITION BY client, filing_period, kind ORDER BY committed_at DESC, rowid DESC) AS version
      FROM imports
      WHERE tenant = ? AND client IN (SELECT value FROM json_each(?))
        AND filing_period IS NOT NULL AND committed_at IS NOT NULL
    )
    SELECT run.result_json, run.filing_period,
      CASE WHEN run.kind = 'gstr2b' THEN run.id ELSE source.id END AS statement_import_id,
      CASE WHEN run.kind = 'pr' THEN run.id ELSE source.id END AS purchase_import_id
    FROM ranked run JOIN ranked source ON source.id = run.counterpart_id AND source.client = run.client
      AND source.filing_period = run.filing_period AND source.kind <> run.kind
    WHERE run.version = 1 AND source.version = 1 AND run.status = 'completed'
      AND source.status NOT IN ('quarantined', 'failed')
    ORDER BY run.filing_period, run.client`)
      .all(tenant, JSON.stringify(clients)).flatMap(run => {
        const result = decode(run.result_json);
        return result.rows.map(row => ({
          ...row, scored_at: result.scored_at ?? null, local_filing_period: run.filing_period,
          statement_import_id: run.statement_import_id, purchase_import_id: run.purchase_import_id,
          data_source: 'imported_locally',
        }));
      });
  }

  function importExceptions(clients, offset) {
    return db.prepare(`
      SELECT id AS import_id, client AS client_gstin, filing_period, kind, status, committed_at, error,
        json_extract(report_json, '$.summary') AS summary,
        COALESCE(json_extract(report_json, '$.quarantine_reason'), json_extract(report_json, '$.issues[0].problem')) AS first_issue
      FROM imports
      WHERE tenant = ? AND client IN (SELECT value FROM json_each(?)) AND status IN ('quarantined', 'failed')
      ORDER BY committed_at DESC, rowid DESC LIMIT 26 OFFSET ?
    `).all(tenant, JSON.stringify(clients), offset)
      .map(row => ({ ...row, summary: decode(row.summary) }));
  }

  function reconciliationSnapshot(clients) {
    return transaction(() => {
      const blocked = db.prepare(`SELECT 1 FROM (
        SELECT status, ROW_NUMBER() OVER (
          PARTITION BY client, filing_period, kind ORDER BY committed_at DESC, rowid DESC
        ) AS version FROM imports
        WHERE tenant = ? AND client IN (SELECT value FROM json_each(?))
          AND filing_period IS NOT NULL AND committed_at IS NOT NULL
      ) WHERE version = 1 AND status IN ('quarantined', 'failed') LIMIT 1`).get(tenant, JSON.stringify(clients));
      return { blocked: Boolean(blocked), rows: blocked ? [] : completedRows(clients) };
    });
  }

  function qualityFlags(clients) {
    return db.prepare(`SELECT flag.value AS item FROM imports
      JOIN json_each(imports.report_json, '$.quality_flags') AS flag
      WHERE tenant = ? AND client IN (SELECT value FROM json_each(?))
      ORDER BY imports.committed_at DESC, CAST(flag.key AS INTEGER)`)
      .all(tenant, JSON.stringify(clients)).map(row => decode(row.item));
  }

  function periodInputs(clients, keys, includeResults = false) {
    const details = includeResults ? ', result_json, report_json' : '';
    return db.prepare(`SELECT id, client, filing_period, kind, status, committed_at, counterpart_id, summary${details} FROM (
      SELECT id, client, filing_period, kind, status, committed_at, counterpart_id,
      json_extract(result_json, '$.summary') AS summary${details}, ROW_NUMBER() OVER (
        PARTITION BY client, filing_period, kind ORDER BY committed_at DESC, rowid DESC
      ) AS version FROM imports
      WHERE tenant = ? AND client IN (SELECT value FROM json_each(?))
      AND (client || ':' || filing_period) IN (SELECT value FROM json_each(?))
      AND committed_at IS NOT NULL
    ) WHERE version = 1 ORDER BY client, filing_period, kind`).all(tenant, JSON.stringify(clients), JSON.stringify(keys));
  }

  return { get, prune, stage, receiveIntake, intakeReceipts, mapping, saveMapping, commit, reconciliationFor, claim, finish,
    mappingApproval, approveMapping, qualityFlags, completedRows, periodInputs, importExceptions, reconciliationSnapshot,
    qualitySnapshot: clients => transaction(() => [...qualityFlags(clients), ...completedRows(clients)
      .filter(row => row.flag_type).map(row => ({ ...row, source: row.gstin_source }))]),
    close: () => db.close() };
}

function publicImport(row) {
  const report = decode(row.report_json);
  return {
    import_id: row.id,
    client_gstin: row.client,
    kind: row.kind,
    status: row.status,
    committed_at: row.committed_at,
    counterpart_id: row.counterpart_id,
    filing_period: row.filing_period,
    expires_at: row.expires_at,
    ...(report || {}),
    ...(row.error ? { reconciliation_error: row.error } : {}),
  };
}

module.exports = { openImportStore, publicImport };
