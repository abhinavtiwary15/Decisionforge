const { createHash, randomBytes, randomUUID } = require('node:crypto');

const KINDS = ['pr', 'gstr2b'];
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const LINK_AGE = 7 * 24 * 60 * 60 * 1000;
const hash = value => createHash('sha256').update(value).digest('hex');

function clientIntakeOrigin() {
  if (process.env.VERCEL || process.env.DEMO_MODE === 'true' || !process.env.DECISIONFORGE_INTAKE_ORIGIN) return null;
  const url = new URL(process.env.DECISIONFORGE_INTAKE_ORIGIN);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('DECISIONFORGE_INTAKE_ORIGIN must be an HTTPS origin or an HTTP loopback origin.');
  }
  return url.origin;
}

function installClientIntake(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS client_intake_requests (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, period_id TEXT NOT NULL REFERENCES close_periods(id),
      kinds TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      revoked_at INTEGER, revoked_by TEXT
    );
    CREATE INDEX IF NOT EXISTS intake_by_period ON client_intake_requests(period_id, created_at);
  `);
}

function registerIntakeRoutes(routes, { publicIntake, handler, transaction, store, openPeriod, imports, origin, tenant, now }) {
  const unavailable = res => res.status(503).json({ error: 'Client upload links are unavailable in this deployment.' });
  const invalid = res => res.status(404).json({ error: 'This upload link is invalid, expired, or revoked.' });
  const missing = res => res.status(404).json({ error: 'Close period or request not found.' });
  const allowed = req => origin && req.auth.tenant === tenant;

  function rowToRequest(row) {
    return {
      id: row.id, client: row.client_gstin, period: row.filing_period,
      kinds: JSON.parse(row.kinds), expires_at: row.expires_at,
    };
  }

  function authorize(req, res, kind) {
    if (!origin) { unavailable(res); return null; }
    if (req.get('Origin') && req.get('Origin') !== origin) { invalid(res); return null; }
    const secret = /^Intake ([a-zA-Z0-9_-]{43})$/.exec(req.get('Authorization') || '')?.[1];
    if (!secret) { invalid(res); return null; }
    const row = store().prepare(`SELECT r.*, p.client_gstin, p.filing_period FROM client_intake_requests r
      JOIN close_periods p ON p.id = r.period_id
      WHERE r.token_hash = ? AND p.tenant = ? AND r.expires_at > ? AND r.revoked_at IS NULL`)
      .get(hash(secret), tenant, now());
    if (!row) { invalid(res); return null; }
    const request = rowToRequest(row);
    if (kind && !request.kinds.includes(kind)) { invalid(res); return null; }
    return request;
  }

  let windowStart = 0;
  const counters = new Map();
  publicIntake.use((req, res, next) => {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
    const time = now();
    if (time - windowStart >= 60_000) { windowStart = time; counters.clear(); }
    const key = req.socket.remoteAddress || 'unknown';
    const count = (counters.get(key) || 0) + 1;
    if (count > 60 || (!counters.has(key) && counters.size >= 4096)) {
      return res.set('Retry-After', '60').status(429).json({ error: 'Too many upload requests. Try again shortly.' });
    }
    counters.set(key, count);
    return next();
  });
  publicIntake.get('/', (req, res) => {
    try {
      const request = authorize(req, res);
      if (!request) return;
      const { client, period, kinds, expires_at } = request;
      return res.json({ client, period, kinds, expires_at, receipts: imports.intakeReceipts(request) });
    } catch {
      return unavailable(res);
    }
  });
  publicIntake.post('/:kind', imports.receiveIntake(authorize));
  publicIntake.use((_req, res) => invalid(res));

  routes.get('/close-periods/:id/intake-requests', handler((req, res) => {
    if (!allowed(req)) return unavailable(res);
    const period = openPeriod(store(), req, req.params.id);
    if (!period) return missing(res);
    const data = store().prepare(`SELECT id, kinds, created_by, created_at, expires_at, revoked_at, revoked_by
      FROM client_intake_requests WHERE period_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20`).all(period.id)
      .map(row => ({
        ...row, kinds: JSON.parse(row.kinds), receipts: imports.intakeReceipts(rowToRequest({ ...row, ...period, id: row.id })),
      }));
    return res.json({ data, can_manage: req.auth.case_role === 'ca' });
  }));

  routes.post('/close-periods/:id/intake-requests', handler((req, res) => {
    if (!allowed(req)) return unavailable(res);
    if (req.auth.case_role !== 'ca') return res.status(403).json({ error: 'A CA must create the upload link.' });
    const { kinds } = req.body || {};
    if (!Array.isArray(kinds) || !kinds.length || kinds.length > KINDS.length ||
        new Set(kinds).size !== kinds.length || kinds.some(kind => !KINDS.includes(kind))) {
      return res.status(400).json({ error: 'Select the documents to request.' });
    }
    const period = openPeriod(store(), req, req.params.id);
    if (!period) return missing(res);
    const secret = randomBytes(32).toString('base64url');
    const id = randomUUID();
    const created = now();
    const expires = created + LINK_AGE;
    transaction(db => {
      db.prepare(`INSERT INTO client_intake_requests (id, token_hash, period_id, kinds, created_by, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, hash(secret), period.id, JSON.stringify(kinds), req.auth.user_id, created, expires);
    });
    return res.status(201).json({ id, expires_at: expires, url: origin + '/#/intake/' + secret });
  }));

  routes.post('/close-periods/:id/intake-requests/:requestId/revoke', handler((req, res) => {
    if (!allowed(req)) return unavailable(res);
    if (req.auth.case_role !== 'ca') return res.status(403).json({ error: 'A CA must revoke the upload link.' });
    const period = openPeriod(store(), req, req.params.id);
    if (!period || !UUID.test(req.params.requestId)) return missing(res);
    const result = store().prepare(`UPDATE client_intake_requests SET revoked_at = COALESCE(revoked_at, ?),
      revoked_by = COALESCE(revoked_by, ?) WHERE id = ? AND period_id = ?`).run(now(), req.auth.user_id, req.params.requestId, period.id);
    if (!result.changes) return missing(res);
    return res.json({ id: req.params.requestId, revoked: true });
  }));
}

module.exports = { clientIntakeOrigin, installClientIntake, registerIntakeRoutes };
