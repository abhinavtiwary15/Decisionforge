const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

test('G06 source metadata and design tokens match shipped assets', async () => {
  const { brand } = await import('../src/brand.mjs');
  assert.ok(brand.description.trim());
  assert.ok(brand.browserTitle.includes(brand.name));
  assert.equal(new URL(brand.publicUrl).protocol, 'https:');
  assert.ok(brand.logo.socialImageAlt.trim());
  assert.ok(fs.existsSync('public' + brand.logo.favicon));
  assert.ok(fs.existsSync('public' + brand.logo.socialImage));
  const css = fs.readFileSync('src/index.css', 'utf8');
  const design = fs.readFileSync('docs/DESIGN.md', 'utf8');
  for (const [, token] of css.matchAll(/--color-\w+: (#[\dA-F]{6});/g)) assert.ok(design.includes(token));
  console.log('HTML metadata, favicon and social image present. Design tokens match CSS.');
});

test('F-046 removes Coming Soon buttons and non-functional Thresholds/Integrations preview tabs', () => {
  const vendor = fs.readFileSync('src/pages/VendorManagement.jsx', 'utf8');
  assert.doesNotMatch(vendor, /coming soon/i);
  assert.doesNotMatch(vendor, /BATCH NOTICE SUPPLIERS/i);
  assert.doesNotMatch(vendor, /Ledger sync is not yet available/i);

  const settings = fs.readFileSync('src/components/SettingsPanel.jsx', 'utf8');
  assert.doesNotMatch(settings, /thresholds/i);
  assert.doesNotMatch(settings, /integrations/i);
  assert.doesNotMatch(settings, /preview[- ]only/i);
});
