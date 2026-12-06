const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const source = name => readFileSync(`src/${name}`, 'utf8');

test('H01/H02 report has an empty state and gates export on available data', () => {
  const report = source('pages/ReportsAnalytics.jsx');
  assert.doesNotMatch(report, /23921|14990|5081|3584|1980|1472/);
  assert.match(report, /No reconciliation data for the selected scope/);
  assert.match(report, /Data quality unavailable\. PDF export is disabled/);
  assert.match(report, /if \(!exportAllowed\) return/);
});

test('H04/G05 dashboard omits invented periods and shows all mismatch classes in scope', () => {
  const dashboard = source('pages/DashboardOverview.jsx');
  assert.doesNotMatch(dashboard, /month: '2026-0[123]'/);
  assert.match(dashboard, /No dated filing periods for this scope/);
  const kpi = dashboard.slice(dashboard.indexOf('const categories'), dashboard.indexOf('const categories') + 600);
  const kpiTotals = dashboard.slice(dashboard.indexOf('const distribution'), dashboard.indexOf('const exposure'));
  assert.match(kpi, /timing_difference_count/);
  assert.match(kpi, /missing_in_register_count/);
  assert.match(kpiTotals, /const mismatches = distribution\.reduce/);
  assert.match(dashboard, /formatCount\(flags\.length\) \+ ' flags in this scope\.'/);
});

test('H05/H06 attribution needs a preparer and the browser clock is not a score date', () => {
  const profile = [source('AppDataContext.jsx'), source('components/Sidebar.jsx'), source('components/SettingsPanel.jsx'), source('pages/ReportsAnalytics.jsx'), source('reports.mjs')].join('');
  assert.doesNotMatch(profile, /ASHOK KAPOOR|CA-2026-987123/i);
  assert.match(profile, /Enter a preparer name before saving/);
  assert.match(profile, /if \(profile\?\.name\?\.trim\(\)\)/);
  assert.doesNotMatch(source('pages/InvoiceDetail.jsx'), /Audit Scored.*new Date/);
});

test('H03 benchmark only pairs measured rows and rejects legacy fallback markers', async () => {
  const { benchmarkSeries } = await import('../src/benchmark.mjs');
  const measurements = [{ Scale: 500, Backend: 'pandas', 'Time (s)': 8 }, { Scale: 500, Backend: 'cudf', 'Time (s)': 2 }];
  const [pair] = benchmarkSeries(measurements);
  assert.equal(pair.pandas / pair.cudf, 4);
  assert.equal(pair.unverified, true);
  assert.deepEqual(benchmarkSeries([{ ...measurements[0], _isFallback: true }, measurements[1]]), []);
  assert.deepEqual(benchmarkSeries([measurements[0]]), []);
  for (const file of ['pages/RiskAnalysis.jsx', 'pages/ReportsAnalytics.jsx']) {
    assert.doesNotMatch(source(file), /6\.96|0\.853378|0\.122595/);
    assert.match(source(file), /Unverified provenance/);
  }
});

test('E01 demo UI advertises provenance and gates exports', () => {
  assert.match(source('App.jsx'), /DEMO DATA/);
  assert.match(source('App.jsx'), /Live data unavailable/);
  assert.match(source('pages/ReportsAnalytics.jsx'), /source === 'live'/);
});
