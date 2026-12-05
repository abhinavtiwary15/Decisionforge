const { address } = require('./case-outreach');

function createCaseMailbox(env = process.env, request = fetch, now = Date.now) {
  const { CASE_GMAIL_ACCESS_TOKEN: temporaryToken, CASE_GMAIL_REFRESH_TOKEN: refreshToken,
    CASE_GMAIL_OAUTH_CLIENT_ID: clientId, CASE_GMAIL_OAUTH_CLIENT_SECRET: clientSecret,
    CASE_GMAIL_SENDER: sender, CASE_GMAIL_TENANT: tenant } = env;
  if (!temporaryToken && !refreshToken) return null;
  if (refreshToken && (!clientId || !clientSecret)) throw new Error('Case Gmail refresh requires an OAuth client ID and secret.');
  const recipients = new Set((env.CASE_GMAIL_RECIPIENTS || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
  if (!sender || !address.test(sender) || !tenant || !recipients.size || [...recipients].some(value => !address.test(value))) {
    throw new Error('Case Gmail requires a sender, firm, and approved test recipients.');
  }

  let cached;
  let refresh;
  let verified;

  async function refreshAccess() {
    const response = await request('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken,
        client_id: clientId, client_secret: clientSecret }),
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Gmail OAuth refresh failed.');
    const result = await response.json();
    if (typeof result.access_token !== 'string' || !/^[!-~]{10,4096}$/.test(result.access_token) ||
        !Number.isFinite(result.expires_in) || result.expires_in < 1 || result.expires_in > 86400) {
      throw new Error('Gmail OAuth returned an invalid token.');
    }
    cached = { token: result.access_token, renewAt: now() + result.expires_in * 1000 - Math.min(60000, result.expires_in * 500) };
    return cached.token;
  }

  async function accessToken() {
    if (!refreshToken) return temporaryToken;
    if (cached?.renewAt > now()) return cached.token;
    refresh ??= refreshAccess().finally(() => { refresh = null; });
    return refresh;
  }

  async function gmail(endpoint, body, authorization) {
    const token = authorization ?? await accessToken();
    const response = await request('https://gmail.googleapis.com/gmail/v1/users/me/' + endpoint, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      if (response.status === 401 && cached?.token === token) cached = null;
      throw new Error('Gmail request failed.');
    }
    return response.json();
  }

  async function verifySender() {
    const token = await accessToken();
    if (verified === token) return token;
    const profile = await gmail('profile', undefined, token);
    if (profile.emailAddress?.toLowerCase() !== sender.toLowerCase()) {
      throw new Error('Gmail credentials do not belong to the configured sender.');
    }
    verified = token;
    return token;
  }

  const header = (message, name) => message.payload?.headers?.find(item => item.name?.toLowerCase() === name)?.value;
  const allows = (firm, recipient) => firm === tenant && recipients.has(recipient);

  return {
    allows,
    async check() { await verifySender(); },
    async prepare(job) {
      if (!allows(job.tenant, job.recipient)) throw new Error('Mailbox scope changed.');
      const token = await verifySender();
      let references = [];
      if (job.kind === 'reminder') {
        const initial = await gmail('messages/' + encodeURIComponent(job.first_message) + '?format=metadata&metadataHeaders=Message-ID', undefined, token);
        const replyTo = header(initial, 'message-id');
        if (!/^<[^<>\s]+>$/.test(replyTo || '')) throw new Error('Original message ID is unavailable.');
        references = ['In-Reply-To: ' + replyTo, 'References: ' + replyTo];
      }
      const message = [
        'From: ' + sender, 'To: ' + job.recipient, 'Subject: ' + job.subject,
        'Message-ID: <' + job.id + '@decisionforge.local>', ...references,
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64', '',
        Buffer.from(job.body).toString('base64').match(/.{1,76}/g).join('\r\n'),
      ].join('\r\n');
      const body = {
        raw: Buffer.from(message).toString('base64url'),
        ...(job.first_thread && { threadId: job.first_thread }),
      };
      return async () => {
        const receipt = await gmail('messages/send', body, token);
        if (!receipt.id || !receipt.threadId) throw new Error('Gmail did not return a delivery receipt.');
        return receipt;
      };
    },
    async send(job) {
      const deliver = await this.prepare(job);
      return deliver();
    },
    async findReply(job) {
      if (!allows(job.tenant, job.recipient)) throw new Error('Mailbox scope changed.');
      const token = await verifySender();
      const thread = await gmail('threads/' + encodeURIComponent(job.first_thread) + '?format=metadata&metadataHeaders=From', undefined, token);
      if (!Array.isArray(thread.messages)) throw new Error('Gmail did not return thread metadata.');
      const reply = thread.messages.find(message => {
        if (message.labelIds?.includes('SENT') || message.labelIds?.includes('DRAFT')) return false;
        const from = header(message, 'from')?.trim().toLowerCase();
        return from === job.recipient || from?.match(/<([^<>]+)>$/)?.[1] === job.recipient;
      });
      return reply?.id || null;
    },
  };
}

module.exports = { createCaseMailbox };
