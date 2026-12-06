const { createHash } = require('node:crypto');
const { GSTIN } = require('./read-contract');
const { OPEN_DEMO_USER, isOpenAuthMode } = require('./open-demo');

const digest = value => createHash('sha256').update(value).digest('hex');
const WINDOW = 60_000;

function createAccess(config = process.env.ACCESS_USERS_JSON, mode = process.env.AUTH_MODE) {
  const openMode = isOpenAuthMode(mode);
  if (openMode && String(config || '').trim()) {
    throw new Error('Cannot start with both AUTH_MODE=open and ACCESS_USERS_JSON configured.');
  }
  const users = new Map();
  const owners = new Map();
  const namedFirms = new Set();
  if (!openMode && config) {
    try {
      const entries = JSON.parse(config);
      if (!Array.isArray(entries) || entries.length > 1000) throw new Error();
      for (const { token_sha256, tenant, clients, admin, user_id, case_role = 'associate' } of entries) {
        if (!/^[a-f0-9]{64}$/.test(token_sha256) || users.has(token_sha256) ||
            typeof tenant !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(tenant) ||
            (user_id !== undefined && (typeof user_id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(user_id))) ||
            !['associate', 'ca'].includes(case_role) || (case_role === 'ca' && !user_id) ||
            !Array.isArray(clients) || !clients.length || clients.length > 1000 ||
            clients.some(client => typeof client !== 'string' || !GSTIN.test(client))) throw new Error();
        for (const client of clients) {
          if (owners.has(client) && owners.get(client) !== tenant) throw new Error();
          owners.set(client, tenant);
        }
        users.set(token_sha256, { tenant, clients: [...new Set(clients)].sort(), admin: admin === true, user_id, case_role });
        if (user_id) namedFirms.add(tenant);
      }
    } catch {
      throw new Error('Invalid ACCESS_USERS_JSON configuration.');
    }
  }

  let windowStart = 0;
  const counters = new Map();
  function limited(key, limit, res, now) {
    if (now - windowStart >= WINDOW) {
      counters.clear();
      windowStart = now;
    }
    const count = (counters.get(key) || 0) + 1;
    if (count > limit || (!counters.has(key) && counters.size >= 4096)) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((windowStart + WINDOW - now) / 1000))));
      res.status(429).json({ error: 'Too many requests. Try again shortly.', code: 'RATE_LIMITED' });
      return true;
    }
    counters.set(key, count);
    return false;
  }

  return (req, res, next) => {
    const route = req.path.toLowerCase().replace(/\/$/, '');
    if (route === '/health' && ['GET', 'HEAD'].includes(req.method)) return next();
    res.set('Cache-Control', 'no-store');
    const now = Date.now();
    if (openMode) {
      if (limited('open:' + (req.socket?.remoteAddress || 'unknown'), 240, res, now)) return;
      if (route === '/cache-stats' && !OPEN_DEMO_USER.admin) return forbidden(res);
      req.auth = OPEN_DEMO_USER;
      req.namedFirm = true;
      req.caseMembers = client => OPEN_DEMO_USER.clients.includes(client)
        ? [{ user_id: OPEN_DEMO_USER.user_id, role: OPEN_DEMO_USER.case_role }]
        : [];
      return next();
    }
    const match = /^Bearer ([!-~]{16,256})$/i.exec(req.get('authorization') || '');
    const key = match && digest(match[1]);
    const user = key && users.get(key);
    if (!user) {
      if (limited('ip:' + req.socket.remoteAddress, 30, res, now)) return;
      res.set('WWW-Authenticate', 'Bearer');
      return res.status(401).json({ error: 'A valid access token is required.', code: 'AUTH_REQUIRED' });
    }
    if (limited('token:' + key, 240, res, now)) return;
    if (route === '/cache-stats' && !user.admin) return forbidden(res);
    req.auth = user;
    req.namedFirm = namedFirms.has(user.tenant);
    req.caseMembers = client => {
      if (!user.clients.includes(client)) return [];
      const members = [...users.values()].filter(member =>
        member.tenant === user.tenant && member.user_id && member.clients.includes(client));
      return [...new Map(members.map(member => [member.user_id,
        { user_id: member.user_id, role: member.case_role }])).values()]
        .sort((left, right) => left.user_id.localeCompare(right.user_id));
    };
    next();
  };
}

function forbidden(res) {
  return res.status(403).json({ error: 'Access to this resource is forbidden.', code: 'FORBIDDEN' });
}

module.exports = { createAccess, forbidden };
