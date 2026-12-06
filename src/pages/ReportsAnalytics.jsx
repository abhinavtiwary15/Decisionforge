import { benchmarkSeries } from '../benchmark.mjs';
import React, { useState, useEffect, useRef } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer,
  CartesianGrid, Cell, PieChart, Pie, AreaChart, Area
} from 'recharts';
import { useScopedData } from '../useScopedData';
import { downloadFile, requireSnapshot } from '../exports.mjs';
import { renderReport } from '../reports.mjs';
import { api, safeStr, safeFloat, safeInt } from '../api';
import { useAppData } from '../AppDataContext';
import { SkeletonCard } from '../components/Skeleton';

// ─── Colour tokens (match design system) ───────────────────────────────────
const C = {
  ink:    '#1B1811',
  brass:  '#A9781E',
  paper:  '#F3EEE2',
  red:    '#A63A2E',
  ink45:  'rgba(27,24,17,0.45)',
  grid:   'rgba(27,24,17,0.08)',
  tooltip: { backgroundColor: '#F3EEE2', borderColor: '#1B1811', borderRadius: '0px', fontSize: '11px', fontFamily: 'IBM Plex Sans' },
};

const INR = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
// ─── Custom Tooltip ──────────────────────────────────────────────────────────
function CustomTooltip({ active, payload, label, currency }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="bg-paper border border-ink border-opacity-30 p-2 text-[10px] font-sans shadow-sm">
      <p className="font-mono font-bold text-ink mb-1">{label}</p>
      {payload.map((p, i) => (
        <p key={i} style={{ color: p.color }}>
          {p.name}: {currency ? INR(p.value) : Number(p.value).toLocaleString('en-IN')}
        </p>
      ))}
    </div>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────
export default function ReportsAnalytics() {
  const context = useAppData();
  const bigqueryAvailable = context.bigqueryAvailable !== false;
  const [dataSource, setDataSource] = useState(bigqueryAvailable ? 'bigquery' : 'local');
  const activeSource = bigqueryAvailable ? dataSource : 'local';
  return <>
    {context.session.imports_enabled && <label className="block mb-4">
      <span className="label-caps">Reports source</span>
      <select className="ml-2 bg-paper border border-ink/35 p-1" value={activeSource} onChange={event => setDataSource(event.target.value)}>
        {bigqueryAvailable && <option value="bigquery">BigQuery (cloud)</option>}
        <option value="local">Imported locally</option>
      </select>
    </label>}
    {activeSource === 'local' ? <LocalReports context={context} /> : <CloudReports />}
  </>;
}

function LocalReports({ context }) {
  const [client, setClient] = useState('');
  const [type, setType] = useState('summary');
  const [feedback, setFeedback] = useState(null);
  const request = useRef(null);
  const result = useScopedData(client, signal => api.getExportSnapshot({ type: 'summary', source: 'local', client_gstin: client }, signal));
  useEffect(() => () => request.current?.abort(), [client, type]);

  async function exportPdf(event) {
    event.preventDefault();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setFeedback({ busy: true });
    try {
      const snapshot = requireSnapshot(await api.getExportSnapshot({ type, source: 'local', client_gstin: client }, signal));
      const pdf = await renderReport({ type, client, profile: context.profile, data: snapshot.data, snapshot }, signal);
      if (!signal.aborted) {
        downloadFile(pdf, `DecisionForge_local_${type}.pdf`);
        setFeedback(null);
      }
    } catch (error) {
      if (!signal.aborted) setFeedback({ error: error.message });
    }
  }

  return <section className="space-y-4">
    <h1 className="page-title">Reports &amp; Analytics · Imported locally</h1>
    <p>These reports use completed local runs for the selected client. BigQuery is a separate source.</p>
    <label className="block">Client <select value={client} onChange={event => { setFeedback(null); setClient(event.target.value); }}>
      <option value="">All authorized clients</option>
      {(context.session.clients || []).map(gstin => <option key={gstin} value={gstin}>{gstin}</option>)}
    </select></label>
    {result.loading ? <p role="status">Loading local reconciliation…</p> :
      result.error ? <p role="alert">Local reconciliation unavailable. {result.error}</p> :
      result.data?.total ? <div className="space-y-2">
        <p>{result.data.total} classified invoices · Snapshot {result.data.snapshot_at}</p>
        <ul>{result.data.data.clients.map(row => <li key={row.client_gstin}>
          {row.client_gstin} · {row.total_invoices} invoices · {INR(row.total_itc_at_risk)} at risk
        </li>)}</ul>
      </div> : <p>No classified invoices in completed local runs for this scope.</p>}
    <form className="space-x-3" onSubmit={exportPdf}>
      <label>PDF report <select value={type} onChange={event => { setFeedback(null); setType(event.target.value); }}>
        <option value="summary">Summary risk report</option>
        <option value="detailed">Detailed mismatch audit log</option>
        <option value="compliance">Vendor compliance assessment</option>
        <option value="quality">Data quality defect list</option>
      </select></label>
      <button className="bg-brass text-ink px-4 py-2" disabled={feedback?.busy || result.loading || Boolean(result.error)}>
        {feedback?.busy ? 'Generating…' : 'Generate PDF'}
      </button>
    </form>
    {feedback?.error && <p role="alert">{feedback.error}</p>}
  </section>;
}

function CloudReports() {
  const contextData = useAppData();

  const benchmarkData = benchmarkSeries(contextData.benchmark || []);
  const clients = contextData.clients || [];
  const loading = !contextData.prefetchDone;
  const [reportType, setReportType] = useState('summary');
  const [selectedClient, setSelectedClient] = useState('');
  const [retry, setRetry] = useState(0);
  const risks = useScopedData(retry, signal => api.getAnalyticsRiskByClient(signal));
  const trend = useScopedData(JSON.stringify([selectedClient, retry]), signal => api.getAnalyticsTrend(selectedClient, signal));
  const riskByClient = risks.data || [];
  const trendData = trend.data || [];
  const analyticsLoading = risks.loading || trend.loading;
  const analyticsError = risks.error || trend.error;
  const fetchAnalytics = () => setRetry(value => value + 1);
  const reportKey = JSON.stringify([selectedClient, reportType]);
  const [feedback, setFeedback] = useState(null);
  const reportStatus = feedback?.key === reportKey ? feedback.status : null;
  const reportError = feedback?.key === reportKey ? feedback.error : '';
  const generation = useRef(null);
  useEffect(() => () => generation.current?.abort(), [reportKey]);

  // Dynamic mismatch distribution derived from selectedClient or all clients
  const activeClients = selectedClient
    ? clients.filter(c => c.client_gstin === selectedClient)
    : clients;

  const mismatchDistribution = [
    { name: 'Clean Matches',   value: activeClients.reduce((s, c) => s + safeInt(c.clean_match_count), 0), color: C.ink },
    { name: 'Timing Diff',     value: activeClients.reduce((s, c) => s + safeInt(c.timing_difference_count), 0), color: '#6B6348' },
    { name: 'Missing in 2B',   value: activeClients.reduce((s, c) => s + safeInt(c.missing_in_2b_count), 0), color: C.red },
    { name: 'Amt Mismatch',    value: activeClients.reduce((s, c) => s + safeInt(c.amount_mismatch_count), 0), color: C.brass },
    { name: 'Duplicate',       value: activeClients.reduce((s, c) => s + safeInt(c.duplicate_claim_count), 0), color: '#D44A1A' },
    { name: 'Missing in Reg',  value: activeClients.reduce((s, c) => s + safeInt(c.missing_in_register_count), 0), color: '#4A3F2A' },
  ];
  const totalRows = mismatchDistribution.reduce((s, d) => s + d.value, 0);

  const targetScale = benchmarkData.at(-1);
  const speedup = targetScale && (targetScale.pandas / targetScale.cudf).toFixed(2);
  const demo = contextData?.source === 'demo';
  const quality = useScopedData(JSON.stringify([reportKey, demo]), signal =>
    reportType === 'quality' && !demo ? api.getDataQuality(selectedClient, signal) : Promise.resolve({}));
  const qualityReady = quality.coverage !== 'local_only' && !quality.error && quality.source !== 'demo' && Array.isArray(quality.data);
  const exportAllowed = contextData?.source === 'live' && (reportType === 'quality' ? qualityReady :
    reportType === 'summary' ? !contextData.sourceError && !analyticsLoading && !analyticsError : true);

  // ── Filtered risk-by-client for charts ──
  const displayRiskByClient = selectedClient
    ? riskByClient.filter(r => r.client_gstin === selectedClient)
    : riskByClient.slice(0, 10);

  // Abbreviate GSTIN for chart labels
  const riskChartData = displayRiskByClient.map(r => ({
    ...r,
    label: safeStr(r.client_gstin).slice(-6),
    total_itc_at_risk: safeFloat(r.total_itc_at_risk),
    risk_count: safeInt(r.risk_count),
    missing_in_2b: safeInt(r.missing_in_2b),
    amount_mismatch: safeInt(r.amount_mismatch),
    timing_diff: safeInt(r.timing_diff),
    duplicate: safeInt(r.duplicate),
  }));

  const trendChartData = trendData.map(r => ({
    period: safeStr(r.filing_period),
    mismatches: safeInt(r.mismatch_count),
    itc: safeFloat(r.total_itc_at_risk),
    critical: safeInt(r.critical_count),
    high: safeInt(r.high_count),
  }));

  // ── PDF generation ──
  const handleGenerateReport = async (e) => {
    e.preventDefault();
    if (!exportAllowed) return;
    const controller = new AbortController();
    generation.current?.abort();
    generation.current = controller;
    const { signal } = controller;
    const store = (status, error) => setFeedback({ key: reportKey, status, error });
    store('generating');
    try {
      const snapshot = requireSnapshot(await api.getExportSnapshot({ type: reportType, client_gstin: selectedClient }, signal));
      const pdf = await renderReport({ type: reportType, client: selectedClient, profile: contextData.profile,
        data: snapshot.data, snapshot }, signal);
      if (signal.aborted) return;
      const date = new Date().toISOString().slice(0, 10);
      downloadFile(pdf, `DecisionForge_${reportType}_${selectedClient || 'ALL'}_${date}.pdf`);
      store('success');
    } catch (error) {
      if (!signal.aborted) store('error', error.message || 'Unknown error');
    }
  };

  if (loading) {
    return (
      <div className="space-y-6 font-sans">
        <div className="flex justify-between items-end border-b border-ink border-opacity-10 pb-4">
          <div>
            <h1 className="page-title opacity-25">Reports &amp; Analytics</h1>
            <p className="font-sans text-xs text-ink-45 mt-1">Loading analytics data…</p>
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <SkeletonCard height={300} />
          <SkeletonCard height={300} />
          <SkeletonCard height={300} />
          <SkeletonCard height={300} />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 font-sans">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-end border-b border-ink border-opacity-10 pb-4 gap-2">
        <div>
          <h1 className="page-title">Reports &amp; Analytics</h1>
          <p className="body-secondary mt-1">
            ITC exposure breakdowns, filing period trends, and audit report export.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono text-ink-45 uppercase">
            {riskByClient.length} clients tracked
          </span>
        </div>
      </div>

      {/* ── ROW 1: Risk by Client + Time Trend ── */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">

        {/* Risk by Client — ranked bar */}
        <div className="bg-paper p-4 border border-ink border-opacity-15 flex flex-col">
          <div className="mb-3">
            <h2 className="section-header">ITC at Risk — by Client</h2>
            <p className="body-secondary mt-0.5">Total ITC exposure ranked by client entity (top 10)</p>
          </div>
          {analyticsLoading ? (
            <div className="h-[260px] flex items-center justify-center text-ink-45 text-xs font-mono animate-pulse">
              Loading analytics…
            </div>
          ) : analyticsError ? (
            <div className="h-[260px] flex flex-col items-center justify-center p-4 border border-vermillion border-opacity-30 text-center font-sans">
              <span className="material-symbols-outlined text-vermillion text-2xl mb-1">warning</span>
              <p className="text-xs font-semibold text-vermillion mb-1">Failed to load analytics</p>
              <p className="text-[11px] font-mono text-ink-70 mb-3 max-w-xs">{analyticsError}</p>
              <button type="button" onClick={() => fetchAnalytics()} className="bg-brass text-ink px-3 py-1.5 text-xs font-semibold hover:bg-brass-hover">
                Retry Query
              </button>
            </div>
          ) : riskChartData.length === 0 ? (
            <div className="h-[260px] flex items-center justify-center text-ink-45 text-xs font-mono">
              No data available
            </div>
          ) : (
            <div className="flex-1 h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={riskChartData} layout="vertical" margin={{ top: 0, right: 60, left: 10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} horizontal={false} />
                  <XAxis type="number" stroke={C.ink} style={{ fontSize: '9px', fontFamily: 'IBM Plex Mono' }} tickLine={false}
                    tickFormatter={v => v >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : v >= 1000 ? `${(v / 1000).toFixed(0)}K` : v} />
                  <YAxis type="category" dataKey="label" stroke={C.ink} style={{ fontSize: '9px', fontFamily: 'IBM Plex Mono' }} tickLine={false} width={50} />
                  <Tooltip content={<CustomTooltip currency />} />
                  <Bar dataKey="total_itc_at_risk" name="ITC at Risk" radius={0} maxBarSize={16}>
                    {riskChartData.map((_, i) => (
                      <Cell key={i} fill={i === 0 ? C.red : i < 3 ? C.brass : C.ink} fillOpacity={0.85 - i * 0.04} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          {/* Mini table of top 3 */}
          {!analyticsLoading && !analyticsError && riskChartData.length > 0 && (
            <div className="mt-3 pt-3 border-t border-ink border-opacity-10 grid grid-cols-3 gap-2 text-[10px]">
              {riskChartData.slice(0, 3).map((r, i) => (
                <div key={i} className="flex flex-col gap-0.5">
                  <span className="font-mono text-brass">{['①', '②', '③'][i]} {safeStr(r.client_gstin).slice(-8)}</span>
                  <span className="font-semibold text-ink">{INR(r.total_itc_at_risk)}</span>
                  <span className="text-ink-45">{r.risk_count} risk invoices</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Time Trend — area chart */}
        <div className="bg-paper p-4 border border-ink border-opacity-15 flex flex-col">
          <div className="mb-3">
            <h2 className="section-header">ITC Exposure — Filing Period Trend</h2>
            <p className="body-secondary mt-0.5">Month-over-month mismatch count and ITC at risk</p>
          </div>
          {analyticsLoading ? (
            <div className="h-[260px] flex items-center justify-center text-ink-45 text-xs font-mono animate-pulse">
              Loading trend data…
            </div>
          ) : analyticsError ? (
            <div className="h-[260px] flex flex-col items-center justify-center p-4 border border-vermillion border-opacity-30 text-center font-sans">
              <span className="material-symbols-outlined text-vermillion text-2xl mb-1">warning</span>
              <p className="text-xs font-semibold text-vermillion mb-1">Failed to load trend data</p>
              <p className="text-[11px] font-mono text-ink-70 mb-3 max-w-xs">{analyticsError}</p>
              <button type="button" onClick={() => fetchAnalytics()} className="bg-brass text-ink px-3 py-1.5 text-xs font-semibold hover:bg-brass-hover">
                Retry Query
              </button>
            </div>
          ) : trendChartData.length === 0 ? (
            <div className="h-[260px] flex items-center justify-center text-ink-45 text-xs font-mono">
              No trend data available
            </div>
          ) : (
            <div className="flex-1 h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendChartData} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                  <defs>
                    <linearGradient id="itcGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor={C.brass} stopOpacity={0.3} />
                      <stop offset="95%" stopColor={C.brass} stopOpacity={0.03} />
                    </linearGradient>
                    <linearGradient id="mmGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor={C.red} stopOpacity={0.3} />
                      <stop offset="95%" stopColor={C.red} stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} />
                  <XAxis dataKey="period" stroke={C.ink} style={{ fontSize: '9px', fontFamily: 'IBM Plex Mono' }} tickLine={false} />
                  <YAxis yAxisId="left" stroke={C.ink} style={{ fontSize: '9px', fontFamily: 'IBM Plex Mono' }} tickLine={false} axisLine={false}
                    tickFormatter={v => v >= 1e5 ? `${(v / 1e5).toFixed(0)}L` : v >= 1000 ? `${(v / 1000).toFixed(0)}K` : v} />
                  <YAxis yAxisId="right" orientation="right" stroke={C.ink} style={{ fontSize: '9px', fontFamily: 'IBM Plex Mono' }} tickLine={false} axisLine={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Legend wrapperStyle={{ fontSize: '9px', fontFamily: 'IBM Plex Sans' }} iconSize={8} />
                  <Area yAxisId="left" type="monotone" dataKey="itc" name="ITC at Risk (₹)" stroke={C.brass} fill="url(#itcGrad)" strokeWidth={2} dot={false} />
                  <Area yAxisId="right" type="monotone" dataKey="mismatches" name="Mismatches" stroke={C.red} fill="url(#mmGrad)" strokeWidth={1.5} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* ── ROW 2: Mismatch-type breakdown by client + Mismatch distribution ── */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">

        {/* Mismatch-type breakdown stacked bar */}
        <div className="bg-paper p-4 border border-ink border-opacity-15 flex flex-col">
          <div className="mb-3">
            <h2 className="section-header">Mismatch Breakdown — by Client</h2>
            <p className="body-secondary mt-0.5">Which clients have the most Missing-in-2B vs Amount-mismatch</p>
          </div>
          {analyticsLoading ? (
            <div className="h-[260px] flex items-center justify-center text-ink-45 text-xs font-mono animate-pulse">Loading…</div>
          ) : riskChartData.length === 0 ? (
            <div className="h-[260px] flex items-center justify-center text-ink-45 text-xs font-mono">No data</div>
          ) : (
            <div className="flex-1 h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={riskChartData} margin={{ top: 0, right: 10, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} />
                  <XAxis dataKey="label" stroke={C.ink} style={{ fontSize: '9px', fontFamily: 'IBM Plex Mono' }} tickLine={false} />
                  <YAxis stroke={C.ink} style={{ fontSize: '9px', fontFamily: 'IBM Plex Mono' }} tickLine={false} axisLine={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Legend wrapperStyle={{ fontSize: '9px', fontFamily: 'IBM Plex Sans' }} iconSize={8} />
                  <Bar dataKey="missing_in_2b"   name="Missing in 2B"   stackId="a" fill={C.red}    maxBarSize={28} />
                  <Bar dataKey="amount_mismatch" name="Amt Mismatch"    stackId="a" fill={C.brass}  maxBarSize={28} />
                  <Bar dataKey="timing_diff"     name="Timing Diff"     stackId="a" fill="#6B6348"  maxBarSize={28} />
                  <Bar dataKey="duplicate"       name="Duplicate"       stackId="a" fill="#4A3F2A"  maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Mismatch Distribution Donut */}
        <div className="bg-paper p-4 border border-ink border-opacity-15 flex flex-col">
          <div className="mb-3">
            <h2 className="section-header">Mismatch Distribution</h2>
            <p className="body-secondary mt-0.5">Structural distribution of all reconciled transaction records</p>
          </div>
          {totalRows > 0 ? (
            <>
          <div className="flex-1 flex items-center justify-center h-[200px] relative">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={mismatchDistribution} cx="50%" cy="50%" innerRadius={55} outerRadius={80} paddingAngle={2} dataKey="value">
                  {mismatchDistribution.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} fillOpacity={0.88} />
                  ))}
                </Pie>
                <Tooltip contentStyle={C.tooltip} formatter={(value) => [`${Number(value).toLocaleString()} rows`]} />
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute flex flex-col items-center justify-center font-mono pointer-events-none">
              <span className="text-[10px] text-ink-45 uppercase font-sans">Total</span>
              <span className="text-sm font-bold text-ink">{totalRows.toLocaleString('en-IN')}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[10px] font-sans text-ink mt-2">
            {mismatchDistribution.map((item) => (
              <div key={item.name} className="flex items-center gap-1.5 truncate">
                <span className="w-2 h-2 shrink-0" style={{ backgroundColor: item.color }} />
                <span className="truncate">{item.name} <span className="text-ink-45">({((item.value / totalRows) * 100).toFixed(0)}%)</span></span>
              </div>
            ))}
          </div>
            </>
          ) : <p>{contextData?.sourceError ? 'Mismatch distribution unavailable.' : 'No reconciliation data for the selected scope.'}</p>}
        </div>
      </div>

      {/* ── ROW 3: Compute Performance ── */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-paper p-4 border border-ink border-opacity-15 flex flex-col h-[300px]">
          <div className="mb-2">
            <h2 className="section-header">Compute Performance (Sync Latency)</h2>
            <p className="body-secondary mt-0.5 mb-2">Pandas CPU vs cuDF GPU processing times by dataset scale</p>
          </div>
          {targetScale ? (
            <>
          <div className="flex-1 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={benchmarkData} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={C.grid} />
                <XAxis dataKey="scale" stroke={C.ink} style={{ fontSize: '9px', fontFamily: 'IBM Plex Mono' }} tickLine={false} />
                <YAxis stroke={C.ink} style={{ fontSize: '9px', fontFamily: 'IBM Plex Mono' }} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={C.tooltip} formatter={(v) => [`${safeFloat(v).toFixed(4)} s`]} />
                <Legend wrapperStyle={{ fontSize: '9px', fontFamily: 'IBM Plex Sans' }} iconSize={8} />
                <Bar dataKey="pandas" name="Pandas CPU" fill={C.ink} fillOpacity={0.65} />
                <Bar dataKey="cudf"   name="cuDF GPU"   fill={C.brass} />
              </BarChart>
            </ResponsiveContainer>
          </div>
              <p className="text-xs font-mono">{speedup}× CPU/GPU time ratio at {targetScale.scale}.</p>
              {benchmarkData.some(row => row.unverified) && <p className="text-xs">Unverified provenance · benchmark_results.csv</p>}
            </>
          ) : <p>Benchmark unavailable.</p>}
        </div>

        {/* Audit Report Builder */}
        <div className="bg-paper p-4 border border-ink border-opacity-15 flex flex-col justify-between">
          <div>
            <h2 className="section-header mb-4">Audit Report Builder</h2>
            <form onSubmit={handleGenerateReport} className="space-y-4 text-xs text-ink font-sans">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="report-client" className="label-caps">Client GSTIN Profile</label>
                  <select id="report-client" value={selectedClient} onChange={(e) => setSelectedClient(e.target.value)}
                    className="bg-paper border border-ink border-opacity-35 px-3 py-2 text-xs text-ink focus:outline-none focus:border-brass">
                    <option value="">All Client Entities</option>
                    {(Array.isArray(clients) ? clients : []).map(c => (
                      <option key={safeStr(c.client_gstin)} value={safeStr(c.client_gstin)}>{safeStr(c.client_gstin)}</option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="report-type" className="label-caps">Audit Scope</label>
                  <select id="report-type" value={reportType} onChange={(e) => { setReportType(e.target.value); setFeedback(null); }}
                    className="bg-paper border border-ink border-opacity-35 px-3 py-2 text-xs text-ink focus:outline-none focus:border-brass">
                    <option value="summary">Summary Risk Report</option>
                    <option value="detailed">Detailed Mismatch Audit Log</option>
                    <option value="compliance">Vendor Compliance Assessment</option>
                    <option value="quality">Data Quality Defect List</option>
                  </select>
                </div>
              </div>

              {reportType === 'quality' && !demo && !qualityReady && (
                quality.error || quality.coverage === 'local_only' ? <p role="alert">Data quality unavailable. PDF export is disabled.</p> :
                  <p role="status">Checking data quality availability…</p>
              )}
              {demo && <p>Exports are disabled for demo data.</p>}
              {/* Status feedback */}
              {reportStatus === 'success' && (
                <div className="flex items-center gap-2 bg-paper border border-brass border-opacity-60 px-3 py-2 text-xs text-brass font-sans">
                  <span className="material-symbols-outlined text-sm">check_circle</span>
                  PDF generated and downloaded successfully.
                </div>
              )}
              {reportStatus === 'error' && (
                <div className="flex items-center gap-2 bg-paper border border-red-700 border-opacity-60 px-3 py-2 text-xs text-red-700 font-sans">
                  <span className="material-symbols-outlined text-sm">error</span>
                  Report generation failed: {reportError || 'Unknown error'}
                </div>
              )}
              {reportStatus === 'generating' && (
                <div className="flex items-center gap-2 bg-paper border border-ink border-opacity-20 px-3 py-2 text-xs text-ink-45 font-sans animate-pulse">
                  <span className="material-symbols-outlined text-sm">hourglass_top</span>
                  Building PDF…
                </div>
              )}

              <div className="flex items-end gap-3 pt-1">
                <button type="button"
                  onClick={() => { setSelectedClient(''); setReportType('summary'); setFeedback(null); }}
                  className="flex-1 border border-ink text-ink btn-outline-hover font-sans font-semibold text-xs py-2">
                  Reset
                </button>
                <button type="submit" disabled={!exportAllowed || reportStatus === 'generating'}
                  className="flex-1 bg-brass text-ink font-sans font-semibold text-xs py-2 border border-brass disabled:opacity-60 hover:bg-brass-hover flex items-center justify-center gap-1.5">
                  <span className="material-symbols-outlined text-sm">picture_as_pdf</span>
                  Generate PDF
                </button>
              </div>
            </form>
          </div>
          <p className="text-[10px] text-ink-45 mt-4 border-t border-ink border-opacity-10 pt-3">
            The PDF includes the selected report and client scope.
          </p>
        </div>
      </div>
    </div>
  );
}
