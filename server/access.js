const { createHash } = require('node:crypto');
const { GSTIN } = require('./read-contract');

const digest = value => createHash('sha256').update(value).digest('hex');
const WINDOW = 60_000;

function createAccess(config = process.env.ACCESS_USERS_JSON) {
  const users = new Map();
  const owners = new Map();
  if (config) {
    try {
      const entries = JSON.parse(config);
      if (!Array.isArray(entries) || entries.length > 1000) throw new Error();
      for (const { token_sha256, tenant, clients, admin } of entries) {
        if (!/^[a-f0-9]{64}$/.test(token_sha256) || users.has(token_sha256) ||
            typeof tenant !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(tenant) ||
            !Array.isArray(clients) || !clients.length || clients.length > 1000 ||
            clients.some(client => typeof client !== 'string' || !GSTIN.test(client))) throw new Error();
        for (const client of clients) {
          if (owners.has(client) && owners.get(client) !== tenant) throw new Error();
          owners.set(client, tenant);
        }
        users.set(token_sha256, { tenant, clients: [...new Set(clients)].sort(), admin: admin === true });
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
    const match = /^Bearer ([!-~]{16,256})$/i.exec(req.get('authorization') || '');
    const key = match && digest(match[1]);
    const user = key && users.get(key);
    const now = Date.now();
    if (!user) {
      if (limited('ip:' + req.socket.remoteAddress, 30, res, now)) return;
      res.set('WWW-Authenticate', 'Bearer');
      return res.status(401).json({ error: 'A valid access token is required.', code: 'AUTH_REQUIRED' });
    }
    if (limited('token:' + key, 240, res, now)) return;
    if (route === '/cache-stats' && !user.admin) return forbidden(res);
    req.auth = user;
    next();
  };
}

function forbidden(res) {
  return res.status(403).json({ error: 'Access to this resource is forbidden.', code: 'FORBIDDEN' });
}

module.exports = { createAccess, forbidden };
