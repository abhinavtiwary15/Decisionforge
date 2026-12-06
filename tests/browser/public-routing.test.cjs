const assert = require('node:assert/strict');
const { once } = require('node:events');
const { resolve } = require('node:path');
const test = require('node:test');
const express = require('express');
const puppeteer = require('puppeteer-core');
const { token, demoClients } = require('../access-fixtures.cjs');

test('entry routing gives intake precedence and preserves staff hashes and landing anchors', async () => {
  const { parseEntryRoute } = await import('../../src/routes.mjs');
  const intakeToken = 'x'.repeat(43);
  for (const pathname of ['/', '/sign-in']) {
    assert.deepEqual(parseEntryRoute(pathname, '#/intake/' + intakeToken), { surface: 'intake', token: intakeToken });
    for (const hash of ['#/intake', '#/intake/invalid', '#/INTAKE/' + intakeToken, '#/intake%2Finvalid']) {
      assert.equal(parseEntryRoute(pathname, hash).surface, 'invalid-intake');
    }
  }
  for (const hash of ['#/dashboard', '#ledger', '#invoice/' + 'a'.repeat(64), '#/upload/receipt', '#/unknown']) {
    assert.equal(parseEntryRoute('/', hash).surface, 'staff');
  }
  assert.equal(parseEntryRoute('/sign-in', '').surface, 'staff');
  assert.equal(parseEntryRoute('/', '#overview').surface, 'landing');
  assert.equal(parseEntryRoute('/', '').surface, 'landing');
  assert.deepEqual(parseEntryRoute('/docs', ''), { surface: 'documentation', guide: '' });
  assert.deepEqual(parseEntryRoute('/docs/agent-investigation', '#sign-off'),
    { surface: 'documentation', guide: 'agent-investigation' });
});

test('public, staff and intake surfaces stay isolated across sign-in and history navigation', { timeout: 60000 }, async t => {
  const intakeToken = 'x'.repeat(43);
  const client = demoClients[0];
  const app = express();
  let allowStaff = true;
  const intakeReceipts = [];
  const badIntakeHeaders = [];
  app.use('/api/client-intake', (req, res, next) => {
    if (req.get('Authorization') === 'Intake ' + intakeToken) return next();
    badIntakeHeaders.push(req.path);
    return res.sendStatus(404);
  });
  app.get('/api/client-intake', (_, res) => res.json({ client, period: '2026-03', kinds: ['pr'], receipts: intakeReceipts }));
  app.post('/api/client-intake/pr', express.raw({ type: 'multipart/form-data', limit: '4mb' }), (req, res) => {
    if (!req.body?.includes(Buffer.from('name="file"'))) return res.sendStatus(400);
    const receipt = { kind: 'pr', status: 'staged', import_id: 'routing-fixture-receipt' };
    intakeReceipts.push(receipt);
    return res.status(201).json(receipt);
  });
  app.use('/api', (req, res, next) => {
    if (allowStaff && req.get('Authorization') === 'Bearer ' + token) return next();
    return res.status(401).json({ error: 'A valid access token is required.' });
  });
  app.get('/api/session', (_, res) => res.json({ tenant: 'routing-fixture', clients: [client], imports_enabled: false }));
  app.get('/api/health', (_, res) => res.json({ status: 'ok', auth_mode: 'token', source: 'demo' }));
  for (const path of ['/clients', '/benchmark', '/analytics/trend', '/data-quality']) {
    app.get('/api' + path, (_, res) => res.json({ source: 'demo', data: [] }));
  }
  app.get('/api/reconciliation', (_, res) => res.json({ source: 'demo', data: [], total: 0, limit: 25, offset: 0 }));
  app.use('/api', (_, res) => res.sendStatus(404));
  app.use(express.static(resolve('dist')));
  app.get('/sign-in', (_, res) => res.sendFile(resolve('dist/index.html')));
  app.get(/^\/docs(?:\/[^/]+)?$/, (_, res) => res.sendFile(resolve('dist/index.html')));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((done, reject) => {
    server.close(error => error ? reject(error) : done());
    server.closeAllConnections();
  }));

  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || (process.platform === 'win32'
      ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'),
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    headless: true,
  });
  t.after(() => browser.close());
  // Check bundle isolation from fresh documents, where no landing render is
  // still completing while the next document is being activated.
  const isolated = await browser.newPage();
  try {
    for (const [path, selector] of [
      ['/sign-in', 'input[type=password]'],
      ['/#/intake/' + intakeToken, 'main input[type=file]'],
    ]) {
      const requests = [];
      const collect = request => requests.push(new URL(request.url()).pathname);
      isolated.on('request', collect);
      await isolated.goto('http://127.0.0.1:' + server.address().port + path);
      await isolated.waitForSelector(selector);
      await isolated.waitForNetworkIdle();
      isolated.off('request', collect);
      assert(!requests.some(path => /\/(LandingPage|ReconciliationScene)-/.test(path)));
    }
  } finally {
    await isolated.close();
  }
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  page.setDefaultTimeout(10000);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const apiRequests = [];
  const intakeApiRequests = [];
  const bundles = [];
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === origin) {
      if (url.pathname.startsWith('/api/')) {
        apiRequests.push(url.pathname);
        if (new URL(page.url()).hash.startsWith('#/intake/')) intakeApiRequests.push(url.pathname);
      }
      if (url.pathname.startsWith('/assets/')) bundles.push(url.pathname);
      return request.continue();
    }
    if (url.hostname === 'fonts.googleapis.com') {
      return request.respond({ status: 200, contentType: 'text/css', body: '' });
    }
    return request.abort();
  });

  const visit = pathname => page.goto(origin + pathname, { waitUntil: 'domcontentloaded' });
  const heading = text => page.waitForFunction(expected =>
    document.querySelector('main h1')?.innerText.replace(/\s+/g, ' ').trim() === expected, {}, text);
  const traverse = async (direction, expected) => {
    await page.evaluate(method => history[method](), direction);
    await heading(expected);
  };
  const landingHeading = 'Where complexity becomes clarity.';
  const alert = text => page.waitForFunction(expected => document.querySelector('[role=alert]')?.textContent.includes(expected), {}, text);
  const signIn = async (value, status) => {
    await page.waitForSelector('input[type=password]:enabled');
    const response = page.waitForResponse(result => result.url() === origin + '/api/session')
      .catch(error => { throw new Error('Awaiting staff sign-in response on ' + new URL(page.url()).pathname, { cause: error }); });
    await page.type('input[type=password]', value);
    await page.keyboard.press('Enter');
    assert.equal((await response).status(), status);
  };

  await visit('/');
  await heading(landingHeading);
  await page.waitForNetworkIdle();
  const { brand } = await import('../../src/brand.mjs');
  assert.equal(await page.$eval('.landing-header .landing-wordmark', node => node.innerText.trim()), brand.name);
  assert.equal(await page.$eval('.landing-champagne-trail', node => getComputedStyle(node).display), 'none',
    'reduced motion should disable the sparkle trail');
  assert.deepEqual(apiRequests, []);
  assert(bundles.some(path => /\/LandingPage-/.test(path)));
  assert(bundles.every(path => !/\/(StaffWorkspace|ClientIntake|ReconciliationScene)-/.test(path)));
  assert.equal(await page.$('.landing-art canvas'), null, 'reduced motion should not create a WebGL canvas');
  await page.waitForFunction(() => document.querySelector('.landing-art-fallback')?.naturalWidth > 0);
  const metadata = await page.evaluate(() => ({
    title: document.title,
    description: document.querySelector('meta[name=description]')?.content,
    canonical: document.querySelector('link[rel=canonical]')?.href,
    social: Object.fromEntries([...document.querySelectorAll('meta[property^="og:"]')].map(tag => [tag.getAttribute('property'), tag.content])),
    icon: document.querySelector('link[rel=icon]')?.getAttribute('href'),
  }));
  assert.deepEqual(metadata, {
    title: brand.browserTitle,
    description: brand.description,
    canonical: brand.publicUrl,
    social: {
      'og:type': 'website',
      'og:site_name': brand.name,
      'og:title': brand.browserTitle,
      'og:description': brand.description,
      'og:url': brand.publicUrl,
      'og:image': new URL(brand.logo.socialImage, brand.publicUrl).href,
      'og:image:alt': brand.logo.socialImageAlt,
      'og:image:width': '1200',
      'og:image:height': '630',
    },
    icon: brand.logo.favicon,
  });
  for (const section of ['product', 'workflow', 'capabilities', 'guide']) {
    await page.click(`#landing-navigation a[href="#${section}"]`);
    await page.waitForFunction(id => location.hash === '#' + id && document.getElementById(id), {}, section);
  }
  await page.click('#guide a[href="/docs"]');
  await heading('Documentation Centre.');
  assert.equal(await page.title(), 'Documentation Centre | FinAgent');
  await page.click('.docs-complete');
  await heading('Complete Documentation');
  assert.match(await page.$eval('.docs-reading header p', node => node.textContent), /FinAgent/);
  await page.goBack();
  await heading('Documentation Centre.');
  assert.deepEqual(apiRequests, []);
  await page.click('.docs-catalogue a[href="/docs/agent-investigation"]');
  await heading('Agent Investigation');
  await page.click('.docs-toc a[href="#human-approval"]');
  await page.waitForFunction(() => document.activeElement.id === 'human-approval');
  await page.reload();
  await heading('Agent Investigation');
  await page.waitForFunction(() => document.activeElement.id === 'human-approval');
  await traverse('back', 'Agent Investigation');
  await traverse('back', 'Documentation Centre.');
  await traverse('back', landingHeading);
  await page.click('.landing-header .landing-wordmark');
  await page.waitForFunction(() => location.pathname === '/' && !location.hash);
  const launch = await page.waitForSelector('a[href="/sign-in"]');
  assert.equal(await launch?.evaluate(link => link.textContent.trim()), 'Launch Workspace');
  await launch.click();
  await heading('Sign in to FinAgent');
  assert.equal(new URL(page.url()).pathname, '/sign-in');
  assert.deepEqual(apiRequests, ['/api/health']);
  const backToLanding = await page.$('main a[href="/"]');
  await backToLanding.click();
  await heading(landingHeading);
  await traverse('back', 'Sign in to FinAgent');
  t.diagnostic('Public navigation, metadata and return to the sign-in form verified.');

  await signIn('invalid-routing-fixture-token', 401);
  await alert('expired or was rejected');
  await signIn(token, 200);
  await heading('GST Reconciliation Console');
  assert.equal(await page.$eval('.df-topbar .df-brand', node => node.innerText.trim()), brand.name);
  await page.waitForFunction(() => location.hash === '#/dashboard');
  await traverse('back', landingHeading);
  // A restored page can retain intercepted request IDs in Chrome. Wait for the
  // rendered preview instead of DevTools' aggregate request counter.
  await page.waitForFunction(() => document.querySelector('.landing-art-fallback')?.naturalWidth > 0);
  assert.equal(apiRequests.filter(path => path === '/api/session').length, 2);
  await traverse('forward', 'GST Reconciliation Console');
  await page.click('.df-dock-button[aria-label="Reconciliation"]');
  await page.waitForSelector('#workspace-category button', { visible: true });
  const ledgerButton = await page.waitForFunction(() => [...document.querySelectorAll('nav button')]
    .find(button => button.textContent.includes('GST Reconciliation Ledger')));
  await ledgerButton.asElement().click();
  await heading('GST Reconciliation Ledger');
  t.diagnostic('Launch, session restoration and staff navigation verified.');
  await traverse('back', 'GST Reconciliation Console');
  await traverse('forward', 'GST Reconciliation Ledger');

  await page.click('.df-command-trigger');
  await page.waitForSelector('.df-command[open] [role="combobox"]:focus');
  assert.equal(await page.$$eval('.df-command [role="option"]', items =>
    items.some(item => item.textContent.includes('Invoice Detail'))), false);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.df-command-trigger:focus');
  await page.click('.df-toolbar-website');
  await heading(landingHeading);
  assert.equal(await page.evaluate(() => Boolean(sessionStorage.getItem('decisionforge_session_token'))), true);
  await page.click('.landing-header a[href="/sign-in"]');
  await heading('GST Reconciliation Console');

  const intake = '/?client=fixture#/intake/' + intakeToken;
  const beforeIntakeBundles = bundles.length;
  await visit(intake);
  await heading('Submit GST documents');
  const upload = await page.waitForSelector('input[type=file]');
  await upload.uploadFile(resolve('data/purchase_register_500.csv'));
  await page.click('form button[type=submit]');
  await page.waitForFunction(() => document.body.innerText.includes('Awaiting firm review'));
  assert.equal(page.url(), origin + intake);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.innerText.includes('routing-fixture-receipt'));
  assert(intakeApiRequests.every(path => path.startsWith('/api/client-intake')), JSON.stringify(intakeApiRequests));
  assert.deepEqual(badIntakeHeaders, []);
  assert(bundles.slice(beforeIntakeBundles).every(path => !/\/ReconciliationScene-/.test(path)), 'intake should not load the renderer');

  const beforeInvalid = apiRequests.length;
  await page.evaluate(() => { location.hash = '#/intake/too-short'; });
  await heading('Invalid upload link');
  await alert('Ask your firm');
  assert.equal(apiRequests.length, beforeInvalid);
  await traverse('back', 'Submit GST documents');
  await traverse('forward', 'Invalid upload link');
  t.diagnostic('Scoped intake, invalid link handling and history verified.');

  const beforeStaffBundles = bundles.length;
  await visit('/#/ledger');
  await heading('GST Reconciliation Ledger');
  await page.click('button[aria-label="Sign out"]');
  await heading('Sign in to FinAgent');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('decisionforge_session_token')), null);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await heading('Sign in to FinAgent');
  await signIn(token, 200);
  await heading('GST Reconciliation Ledger');
  assert.equal(new URL(page.url()).hash, '#/ledger');

  // Model restoration of a cached staff document after sign-out elsewhere in this tab.
  const restored = page.waitForNavigation({ waitUntil: 'domcontentloaded' })
    .catch(error => { throw new Error('Awaiting reload of cached staff page', { cause: error }); });
  await page.evaluate(() => {
    sessionStorage.removeItem('decisionforge_session_token');
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await restored;
  await heading('Sign in to FinAgent');
  await signIn(token, 200);
  await heading('GST Reconciliation Ledger');
  assert(bundles.slice(beforeStaffBundles).every(path => !/\/ReconciliationScene-/.test(path)), 'staff routes should not load the renderer');

  allowStaff = false;
  await page.evaluate(() => { location.hash = '#/risk'; });
  await heading('Sign in to FinAgent');
  await alert('expired or was rejected');
  assert.equal(new URL(page.url()).hash, '#/risk');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('decisionforge_session_token')), null);

  const beforeMobile = apiRequests.length;
  await page.setViewport({ width: 390, height: 844 });
  await visit('/');
  await heading(landingHeading);
  const menu = await page.waitForSelector('button[aria-controls="landing-navigation"]', { visible: true });
  await menu.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('#landing-navigation[data-open="true"]', { visible: true });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-controls') === 'landing-navigation' &&
    document.activeElement.getAttribute('aria-expanded') === 'false');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#landing-navigation[data-open="true"]', { visible: true });
  await page.click('#landing-navigation a[href="#workflow"]');
  await page.waitForFunction(() => location.hash === '#workflow' && !document.querySelector('#landing-navigation').offsetWidth);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(apiRequests.length, beforeMobile);

  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  await page.setViewport({ width: 1280, height: 900 });
  await visit('/');
  await heading(landingHeading);
  assert.equal(await page.$eval('.landing-champagne-trail', node => getComputedStyle(node).display), 'block');
  const pointerTrail = await page.evaluate(() => {
    const canvas = document.querySelector('.landing-champagne-trail');
    const context = canvas.getContext('2d');
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', clientX: 240, clientY: 280 }));
    return context.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 0);
  });
  assert.equal(pointerTrail, false, 'touch pointer events should not draw sparkle particles');
  await page.mouse.move(240, 280);
  await page.mouse.move(330, 280, { steps: 8 });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.landing-champagne-trail');
    return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      .some((value, index) => index % 4 === 3 && value > 0);
  });
  const mouseTrail = await page.evaluate(() => {
    const canvas = document.querySelector('.landing-champagne-trail');
    return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      .some((value, index) => index % 4 === 3 && value > 0);
  });
  assert.equal(mouseTrail, true, 'normal mouse movement should produce visible particles');
});
