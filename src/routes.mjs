const screens = new Set(['dashboard', 'risk', 'ledger', 'mismatch', 'vendor', 'reports', 'upload']);

/** @param {string} hash */
export function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/');
  if (parts.length === 2 && parts[0] === 'invoice' && /^[a-f0-9]{64}$/.test(parts[1])) {
    return { page: 'invoice', id: parts[1] };
  }
  return { page: parts.length === 1 && screens.has(parts[0]) ? parts[0] : 'dashboard' };
}

/** @param {string} page @param {string} [id] */
export function pageHash(page, id) {
  if (page === 'invoice' && /^[a-f0-9]{64}$/.test(id || '')) return '#/invoice/' + id;
  return '#/' + (screens.has(page) ? page : 'dashboard');
}
