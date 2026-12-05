const screens = new Set(['dashboard', 'close', 'risk', 'ledger', 'mismatch', 'vendor', 'reports', 'upload', 'quarantine']);

/** @param {string} hash */
export function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/');
  if (parts.length === 3 && parts[0] === 'upload' &&
      /^[0-9A-Z]{15}$/.test(parts[1]) && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(parts[2])) {
    return { page: 'upload', intakeClient: parts[1], intakeId: parts[2] };
  }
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
