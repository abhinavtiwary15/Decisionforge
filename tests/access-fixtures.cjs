const { createHash } = require('node:crypto');
const token = 'decisionforge-test-token-alpha';
const demoClients = ['07FTCJJ3204D7Z5', '09LVEJR7606R4ZA', '09TLPJZ1478E3ZR', '09VQWPS0220H2ZO', '19LMSRZ0438H4ZC'];
function user(key, tenant, clients, admin = false) {
  return {token_sha256: createHash('sha256').update(key).digest('hex'), tenant, clients, admin};
}
function authenticated(options, key = token) {
  return { ...options, headers: { ...options?.headers, Authorization: 'Bearer ' + key } };
}
module.exports = { token, user, authenticated, demoClients };
