const { randomUUID } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

const STAGE_TTL = 30 * 60 * 1000;
const LEASE = 60 * 1000;
const decode = value => value === null || value === undefined ? null : JSON.parse(value);

function openImportStore(directory, tenant) {
  const { DatabaseSync } = require('node:sqlite');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(directory, 'imports.sqlite'));
  db.exec(`
    PRAGMA busy_timeout = 250;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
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
    CREATE TABLE IF NOT EXISTS mappings (
      tenant TEXT NOT NULL, client TEXT NOT NULL, schema_id TEXT NOT NULL, mapping_json TEXT NOT NULL,
      PRIMARY KEY (tenant, client)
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

  function get(client, id) {
    return db.prepare('SELECT * FROM imports WHERE tenant = ? AND client = ? AND id = ?').get(tenant, client, id);
  }

  function prune(now = Date.now()) {
    return db.prepare("DELETE FROM imports WHERE tenant = ? AND status = 'staged' AND expires_at <= ?").run(tenant, now).changes;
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

  function commit(client, id, records, report, quarantined) {
    return transaction(() => {
      const row = get(client, id);
      if (!row || row.status !== 'staged') return row;
      const now = Date.now();
      if (row.expires_at <= now) return null;
      const other = db.prepare(`
        SELECT id FROM imports WHERE tenant = ? AND client = ? AND kind != ?
        AND status IN ('awaiting_counterpart', 'queued', 'reconciling', 'completed', 'failed')
        ORDER BY committed_at DESC, rowid DESC LIMIT 1
      `).get(tenant, client, row.kind);
      const status = quarantined ? 'quarantined' : other ? 'queued' : 'awaiting_counterpart';
      db.prepare(`
        UPDATE imports SET status = ?, committed_at = ?, counterpart_id = ?, records_json = ?,
          report_json = ?, staged_json = NULL, expires_at = NULL WHERE tenant = ? AND client = ? AND id = ?
      `).run(status, now, quarantined ? null : other?.id ?? null, JSON.stringify(records), JSON.stringify(report), tenant, client, id);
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
      return { id: row.id, lease, kind: row.kind, records: row.records_json, counterpart: counterpart?.records_json };
    });
  }

  function finish(id, lease, result, error) {
    db.prepare(`
      UPDATE imports SET status = ?, result_json = ?, error = ?, lease_token = NULL, lease_until = NULL
      WHERE id = ? AND tenant = ? AND lease_token = ? AND status = 'reconciling'
    `).run(error ? 'failed' : 'completed', result === null ? null : JSON.stringify(result), error, id, tenant, lease);
  }

  return { get, prune, stage, mapping, saveMapping, commit, reconciliationFor, claim, finish, close: () => db.close() };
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
    expires_at: row.expires_at,
    ...(report || {}),
    ...(row.error ? { reconciliation_error: row.error } : {}),
  };
}

module.exports = { openImportStore, publicImport };
