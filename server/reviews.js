const { mkdirSync } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');

const statuses = new Set(['open', 'accepted', 'escalated']);
const idPattern = /^[a-f0-9]{64}$/;

function registerReviewRoutes(routes, { findInvoice, dataDir, demoMode }) {
  let database;
  const remoteUrl = process.env.REVIEW_REDIS_REST_URL ? new URL(process.env.REVIEW_REDIS_REST_URL) : null;
  const remoteToken = process.env.REVIEW_REDIS_REST_TOKEN;
  if (remoteUrl && (remoteUrl.protocol !== 'https:' || remoteUrl.username || remoteUrl.password ||
      remoteUrl.search || remoteUrl.hash || remoteUrl.pathname !== '/')) {
    throw new Error('REVIEW_REDIS_REST_URL must be an HTTPS service origin.');
  }

  async function remote(command) {
    const response = await fetch(remoteUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + remoteToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('Review storage request failed.');
    const payload = await response.json();
    if (payload.error || !Object.hasOwn(payload, 'result')) throw new Error('Review storage response failed.');
    return payload.result;
  }
  function store() {
    if (database) return database;
    const { DatabaseSync } = require('node:sqlite');
    const directory = process.env.DECISIONFORGE_REVIEW_DIR || path.join(dataDir, 'local-reviews');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    database = new DatabaseSync(path.join(directory, 'reviews.sqlite'));
    database.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 250;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS reviews (
        tenant TEXT NOT NULL, client_gstin TEXT NOT NULL, reconciliation_id TEXT NOT NULL,
        status TEXT NOT NULL, note TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant, client_gstin, reconciliation_id)
      )
    `);
    return database;
  }

  async function review(req, res) {
    const writing = req.method === 'POST';
    const { reconciliation_id, status, note } = (writing ? req.body : req.query) || {};
    if (typeof reconciliation_id !== 'string' || !idPattern.test(reconciliation_id) ||
        (writing && (!statuses.has(status) || typeof note !== 'string' || note.length > 2000))) {
      return res.status(400).json({ error: 'Invalid reconciliation ID, review status, or note.' });
    }
    try {
      const invoice = await findInvoice(req, reconciliation_id);
      if (!invoice) return res.status(404).json({ error: 'Reconciliation record not found.' });
      if (demoMode() || (process.env.VERCEL && !(remoteUrl && remoteToken))) return res.status(503).json({
        error: 'Durable review storage is unavailable in this deployment.', code: 'REVIEW_STORAGE_UNAVAILABLE',
      });
      const scope = [req.auth.tenant, invoice.client_gstin, reconciliation_id];
      const initial = { status: 'open', note: '', updated_at: null };
      if (process.env.VERCEL) {
        const key = 'decisionforge:review:' + createHash('sha256').update(JSON.stringify(scope)).digest('hex');
        if (writing) {
          const result = { status, note, updated_at: new Date().toISOString() };
          if (await remote(['SET', key, JSON.stringify(result)]) !== 'OK') throw new Error('Review write failed.');
          return res.json(result);
        }
        const result = await remote(['GET', key]);
        return res.json(result === null ? initial : JSON.parse(result));
      }
      if (writing) {
        const updated_at = new Date().toISOString();
        store().prepare(`INSERT INTO reviews VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (tenant, client_gstin, reconciliation_id)
          DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = excluded.updated_at`)
          .run(...scope, status, note, updated_at);
      }
      const result = store().prepare(`SELECT status, note, updated_at FROM reviews
        WHERE tenant = ? AND client_gstin = ? AND reconciliation_id = ?`).get(...scope);
      return res.json(result || initial);
    } catch {
      return res.status(503).json({ error: 'Could not access durable review storage.', code: 'REVIEW_STORAGE_UNAVAILABLE' });
    }
  }

  routes.get('/reconciliation/review', review);
  routes.post('/reconciliation/review', review);
  return {
    reset() {
      if (database || require('node:fs').existsSync(path.join(process.env.DECISIONFORGE_REVIEW_DIR || path.join(dataDir, 'local-reviews'), 'reviews.sqlite'))) {
        store().prepare('DELETE FROM reviews').run();
      }
    },
    close() {
      if (database) {
        database.close();
        database = null;
      }
    },
  };
}

module.exports = { registerReviewRoutes };
