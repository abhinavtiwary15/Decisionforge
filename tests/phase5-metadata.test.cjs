const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

test('G06 metadata and design tokens match shipped assets', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.match(html, /name="description" content="[^"]+"/);
  for (const name of ['type', 'site_name', 'title', 'description', 'url', 'image']) {
    assert.ok(html.includes('property="og:' + name + '"'));
  }
  assert.ok(html.includes('href="/favicon.png"'));
  assert.ok(fs.existsSync('public/favicon.png'));
  assert.ok(fs.existsSync('public/decisionforge-social.png'));
  const css = fs.readFileSync('src/index.css', 'utf8');
  const design = fs.readFileSync('docs/DESIGN.md', 'utf8');
  for (const [, token] of css.matchAll(/--color-\w+: (#[\dA-F]{6});/g)) assert.ok(design.includes(token));
  console.log('HTML metadata, favicon and social image present. Design tokens match CSS.');
});
