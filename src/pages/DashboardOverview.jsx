import React, { useState, useEffect } from 'react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { api, safeStr, safeFloat, safeInt } from '../api';
import { useAppData } from '../AppDataContext';
import { SkeletonPage } from '../components/Skeleton';

export default function DashboardOverview({ setCurrentPage, setSelectedInvoice }) {
  const contextData = useAppData();

  const [clients, setClients] = useState(Array.isArray(contextData?.clients) ? contextData.clients : []);
  const [recentMismatches, setRecentMismatches] = useState(Array.isArray(contextData?.criticalRecon?.data) ? contextData.criticalRecon.data : []);
  const [dataQualityFlags, setDataQualityFlags] = useState(Array.isArray(contextData?.dataQuality) ? contextData.dataQuality : []);
  const [dqExpanded, setDqExpanded] = useState(false);
  const [loading, setLoading] = useState(!contextData?.prefetchDone);
  const [errors, setErrors] = useState([]);

  useEffect(() => {
    if (contextData?.prefetchDone) {
      setClients(Array.isArray(contextData.clients) ? contextData.clients : []);
      setRecentMismatches(Array.isArray(contextData.criticalRecon?.data) ? contextData.criticalRecon.data : []);
      setDataQualityFlags(Array.isArray(contextData.dataQuality) ? contextData.dataQuality : []);
      setLoading(false);
      return;
    }

    async function fetchAll() {
      setLoading(true);
      const errs = [];

      const { data: clientsData, error: clientsErr } = await api.getClients();
      if (clientsErr) errs.push(`Clients: ${clientsErr}`);
      else setClients(Array.isArray(clientsData) ? clientsData : []);

      const { data: reconData, error: reconErr } = await api.getReconciliation({ risk_label: 'CRITICAL', limit: 5 });
      if (reconErr) errs.push(`Mismatches: ${reconErr}`);
      else setRecentMismatches(Array.isArray(reconData?.data) ? reconData.data : []);

      const { data: dqData, error: dqErr } = await api.getDataQuality();
      if (dqErr) errs.push(`Data Quality: ${dqErr}`);
      else setDataQualityFlags(Array.isArray(dqData) ? dqData : []);

      setErrors(errs);
      setLoading(false);
    }
    fetchAll();
  }, [contextData]);

  // Selected client for filtering
  const [selectedClient, setSelectedClient] = useState('');
  const [trendData, setTrendData] = useState([]);
  const [trendError, setTrendError] = useState(null);
  const [trendLoading, setTrendLoading] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadTrend() {
      setTrendLoading(true);
      setTrendError(null);
      const { data, error } = await api.getAnalyticsTrend(selectedClient);
      if (!active) return;
      setTrendError(error);
      if (!error && Array.isArray(data) && data.length > 0) {
        setTrendData(data.map(t => {
          const total = safeInt(t.total_invoices);
          const mismatches = safeInt(t.mismatch_count);
          const matches = Math.max(0, total - mismatches);
          const p = safeStr(t.filing_period, 'Other');
          return {
            month: p.length > 20 ? p.slice(0, 16) + '…' : p,
            matches,
            mismatches,
            total,
            itcAtRisk: safeFloat(t.total_itc_at_risk)
          };
        }));
      } else {
        setTrendData([]);
      }
      setTrendLoading(false);
    }

    async function loadCriticals() {
      const { data: reconData } = await api.getReconciliation({
        risk_label: 'CRITICAL',
        limit: 5,
        ...(selectedClient ? { client_gstin: selectedClient } : {})
      });
      if (active) setRecentMismatches(Array.isArray(reconData?.data) ? reconData.data : []);
    }

    loadTrend();
    loadCriticals();
    return () => { active = false; };
  }, [selectedClient]);

  // Filtered views based on selectedClient
  const displayedClients = selectedClient
    ? clients.filter(c => c.client_gstin === selectedClient)
    : clients;

  const displayedFlags = selectedClient
    ? dataQualityFlags.filter(f => f.client_gstin === selectedClient)
    : dataQualityFlags;

  // Aggregate stats
  const totalITCRisk     = displayedClients.reduce((acc, c) => acc + safeFloat(c.total_itc_at_risk), 0);
  const cleanMatches = displayedClients.reduce((acc, client) => acc + safeInt(client.clean_match_count), 0);
  const mismatchCount = displayedClients.reduce((acc, client) =>
    acc + safeInt(client.missing_in_2b_count) + safeInt(client.amount_mismatch_count) + safeInt(client.duplicate_claim_count)
      + safeInt(client.timing_difference_count) + safeInt(client.missing_in_register_count), 0);
  const adjustmentCount = displayedClients.reduce((sum, row) => sum + safeInt(row.credit_adjustment_count), 0);
  const prAdjustment = displayedClients.reduce((sum, row) => sum + safeFloat(row.pr_adjustment_itc), 0);
  const bAdjustment = displayedClients.reduce((sum, row) => sum + safeFloat(row.b_adjustment_itc), 0);
  const classifiedCount = cleanMatches + mismatchCount;
  const cleanMatchRate = classifiedCount ? `${(100 * cleanMatches / classifiedCount).toFixed(1)}%` : 'No data';


  if (loading) {
    return <SkeletonPage title="GST Reconciliation Console" />;
  }

  if (contextData?.sourceError) return <h1 className="page-title">GST Reconciliation Console</h1>;

  const flagsUnavailable = contextData?.prefetchDone && contextData.dataQuality === null;

  return (
    <div className="space-y-6 font-sans">
      {/* Non-fatal API error banner */}
      {errors.length > 0 && (
        <div className="bg-paper border border-vermillion border-opacity-40 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <p className="text-xs font-sans font-semibold text-vermillion mb-1">Some data could not be loaded.</p>
            {errors.map((e, i) => (
              <p key={i} className="text-[11px] font-mono text-vermillion">{e}</p>
            ))}
          </div>
          <button type="button" onClick={() => window.location.reload()} className="bg-brass text-paper px-3 py-1 text-xs font-semibold self-start sm:self-auto hover:opacity-95">
            Retry Connection
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end border-b border-ink border-opacity-10 pb-4 gap-3">
        <div>
          <h1 className="page-title">GST Reconciliation Console</h1>
          <p className="body-secondary mt-1">
            Real-time reconciliation of Purchase Register against GSTR-2B filings.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-sans text-ink-60 uppercase font-bold">Client:</span>
            <select
              value={selectedClient}
              onChange={(e) => setSelectedClient(e.target.value)}
              className="bg-paper border border-ink border-opacity-30 text-ink text-xs px-2 py-1.5 font-mono focus:outline-none"
              aria-label="Filter Dashboard by Client"
            >
              <option value="">All Clients ({clients.length})</option>
              {clients.map(c => (
                <option key={c.client_gstin} value={c.client_gstin}>
                  {c.client_name ? `${c.client_name} (${c.client_gstin})` : c.client_gstin}
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={() => setCurrentPage('mismatch')}
            className="bg-brass text-paper hover:opacity-95 font-sans font-semibold text-xs px-4 py-2 border border-brass"
          >RUN AUDIT ENGINE</button>
          <button
            onClick={() => setCurrentPage('ledger')}
            className="border border-ink border-opacity-50 text-ink btn-outline-hover font-sans text-xs px-4 py-2"
          >VIEW FLAT LEDGER</button>
        </div>
      </div>

      {/* Stats Strip */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-paper p-4 border border-ink border-opacity-15">
          <p className="label-caps">Total ITC at Risk</p>
          <p className="font-mono text-xl font-bold text-brass mt-1 tabular-nums">
            ₹{totalITCRisk.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </p>
          <p className="text-[10px] text-ink-55 mt-1">Across {displayedClients.length} active client profile{displayedClients.length !== 1 ? 's' : ''}</p>
        </div>
        <div className="bg-paper p-4 border border-ink border-opacity-15">
          <p className="label-caps">Clean Match Rate</p>
          <p className="font-mono text-xl font-bold text-brass mt-1 tabular-nums">{cleanMatchRate}</p>
          <p className="text-[10px] text-ink-55 mt-1">Clean matches as a share of classified rows</p>
        </div>
        <div className="bg-paper p-4 border border-ink border-opacity-15">
          <p className="label-caps">Identified Mismatches</p>
          <p className="font-mono text-xl font-bold text-vermillion mt-1 tabular-nums">
            {mismatchCount.toLocaleString('en-IN')}
          </p>
          <p className="text-[10px] text-ink-55 mt-1">All five mismatch types in the selected scope</p>
        </div>
        <div className="bg-paper p-4 border border-ink border-opacity-15 border-l-2 border-l-vermillion">
          <p className="label-caps text-vermillion!">Needs Attention</p>
          <p className="font-mono text-xl font-bold text-vermillion mt-1 tabular-nums">{flagsUnavailable ? 'Unavailable' : `${displayedFlags.length} flags`}</p>
          <p className="text-[10px] text-ink-55 mt-1">Flags in the selected scope</p>
        </div>
      </div>

      {adjustmentCount > 0 && (
        <section className="border border-ink/15 bg-paper p-4">
          <h2 className="section-header">Credits and adjustments</h2>
          <p className="text-sm">{adjustmentCount} entries excluded from risk totals.</p>
          <p className="text-sm">
            Purchase Register ITC · ₹{prAdjustment.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            {' · '}GSTR-2B ITC · ₹{bAdjustment.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
        </section>
      )}

      {/* Needs Attention Panel */}
      <div className="bg-paper border border-vermillion border-opacity-30">
        <div
          onClick={() => setDqExpanded(!dqExpanded)}
          className="p-4 flex justify-between items-center cursor-pointer select-none transition-colors"
          onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(166,58,46,0.05)'}
          onMouseLeave={e => e.currentTarget.style.backgroundColor = ''}
        >
          <div className="flex items-center gap-3">
            <span className="material-symbols-outlined text-vermillion">report_problem</span>
            <div>
              <h2 className="section-header">Data Quality Flags: Action Required</h2>
              <p className="text-[11px] text-ink-60 font-sans">
                {flagsUnavailable ? 'Data quality flags could not be loaded.' : `${displayedFlags.length} data quality flags in the selected scope.`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-vermillion font-bold uppercase">
              {dqExpanded ? 'Collapse' : 'Expand List'}
            </span>
            <span
              className="material-symbols-outlined text-vermillion text-sm transition-transform duration-200"
              style={{ transform: dqExpanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
            >keyboard_arrow_down</span>
          </div>
        </div>

        {dqExpanded && (
          <div className="border-t border-ink border-opacity-10 overflow-x-auto">
            {flagsUnavailable ? (
              <p role="alert" className="p-4 text-xs text-vermillion">Data quality unavailable.</p>
            ) : displayedFlags.length === 0 ? (
              <p className="p-4 text-xs text-ink-55 italic font-sans">No data quality flags found.</p>
            ) : (
              <table className="w-full text-left font-sans text-xs">
                <thead>
                  <tr className="tbl-header font-semibold">
                    <th className="p-3">Invoice No.</th>
                    <th className="p-3">Client GSTIN</th>
                    <th className="p-3">Vendor GSTIN</th>
                    <th className="p-3">Date</th>
                    <th className="p-3">Source</th>
                    <th className="p-3">Flag</th>
                    <th className="p-3">Validation Defect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink divide-opacity-10 font-mono text-[11px] tabular-nums">
                  {(Array.isArray(displayedFlags) ? displayedFlags : []).map((flag) => (
                    <tr key={flag.reconciliation_id || flag.invoice_id} className="row-hover" style={{ color: '#1B1811' }}>
                      <td className="p-3 font-semibold">{safeStr(flag.invoice_number)}</td>
                      <td className="p-3">{safeStr(flag.client_gstin) || 'N/A'}</td>
                      <td className="p-3 text-vermillion font-bold">{safeStr(flag.vendor_gstin)}</td>
                      <td className="p-3">{safeStr(flag.invoice_date)}</td>
                      <td className="p-3 uppercase font-sans text-[10px]">{safeStr(flag.source).replace('_', ' ')}</td>
                      <td className="p-3">{safeStr(flag.flag_type)}</td>
                      <td className="p-3 text-vermillion font-sans font-medium">{safeStr(flag.validation_error)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Charts row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Mismatch Trends chart */}
        <div className="lg:col-span-2 bg-paper p-4 border border-ink border-opacity-15 flex flex-col">
          <div className="flex justify-between items-center mb-4">
            <div>
              <h2 className="section-header">Mismatch Trends</h2>
              <p className="body-secondary mt-1">
                {selectedClient ? `Timeline for client ${selectedClient}` : 'Timeline across all clients'}
              </p>
            </div>
            <div className="flex gap-4 text-xs font-sans text-ink-75">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-brass"></span>Matches</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-vermillion"></span>Mismatches</span>
            </div>
          </div>
          <div className="h-64 w-full">
            {trendLoading ? (
              <div className="h-full flex items-center justify-center text-xs font-mono text-ink-50 animate-pulse">
                Loading trend data…
              </div>
            ) : trendError ? (
              <p role="alert">Trend data unavailable.</p>
            ) : trendData.length === 0 ? (
              <p>No trend data for the selected scope.</p>
            ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorMatches" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="#A9781E" stopOpacity={0.2}/>
                    <stop offset="95%" stopColor="#A9781E" stopOpacity={0}/>
                  </linearGradient>
                  <linearGradient id="colorMismatches" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="#A63A2E" stopOpacity={0.2}/>
                    <stop offset="95%" stopColor="#A63A2E" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(27,24,17,0.08)" />
                <XAxis dataKey="month" stroke="#1B1811" style={{ fontSize: '10px', fontFamily: 'IBM Plex Mono' }} tickLine={false}/>
                <YAxis stroke="#1B1811" style={{ fontSize: '10px', fontFamily: 'IBM Plex Mono' }} tickLine={false} axisLine={false}/>
                <Tooltip contentStyle={{ backgroundColor: '#F3EEE2', borderColor: '#1B1811', borderRadius: '0px', fontSize: '11px', fontFamily: 'IBM Plex Sans' }}/>
                <Area type="monotone" dataKey="matches"    stroke="#A9781E" strokeWidth={1.5} fillOpacity={1} fill="url(#colorMatches)"/>
                <Area type="monotone" dataKey="mismatches" stroke="#A63A2E" strokeWidth={1.5} fillOpacity={1} fill="url(#colorMismatches)"/>
              </AreaChart>
            </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Recent Criticals */}
        <div className="bg-paper p-4 border border-ink border-opacity-15 flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-center mb-4">
              <div>
                <h2 className="section-header">Recent Criticals</h2>
                <p className="body-secondary mt-1">Highest value ITC exposures</p>
              </div>
              <span className="bg-vermillion-15 text-vermillion px-2 py-0.5 font-sans font-bold text-[9px] uppercase tracking-wider">
                Action Required
              </span>
            </div>

            {(!Array.isArray(recentMismatches) || recentMismatches.length === 0) ? (
              <p className="text-xs text-ink-50 italic">No critical mismatches found.</p>
            ) : (
              <div className="space-y-3">
                {(Array.isArray(recentMismatches) ? recentMismatches : []).slice(0, 4).map((item) => (
                  <div
                    key={item.reconciliation_id}
                    onClick={() => {
                      setSelectedInvoice({ reconciliation_id: item.reconciliation_id });
                      setCurrentPage('invoice');
                    }}
                    className="border-b border-ink border-opacity-10 pb-2 cursor-pointer card-hover p-1 transition-colors"
                  >
                    <div className="flex justify-between items-start">
                      <span className="font-mono text-xs font-semibold text-ink">{safeStr(item.invoice_number)}</span>
                      <span className="font-mono text-xs font-bold text-vermillion tabular-nums">
                        ₹{safeFloat(item.itc_at_risk).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                      </span>
                    </div>
                    <div className="flex justify-between items-center mt-1 text-[10px] text-ink-65">
                      <span className="truncate max-w-[150px] font-sans">{safeStr(item.vendor_name)}</span>
                      <span className="font-mono">{safeStr(item.pr_invoice_date) || safeStr(item.invoice_date)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <button
            onClick={() => setCurrentPage('mismatch')}
            className="w-full mt-4 border border-ink border-opacity-50 text-ink btn-outline-hover py-2 font-sans text-xs font-semibold transition-colors"
          >VIEW MISMATCH QUEUE</button>
        </div>
      </div>

      {/* Client Exposure Table */}
      <div className="bg-paper p-4 border border-ink border-opacity-15">
        <h2 className="section-header mb-4">Client Exposure Directory</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left font-sans text-xs">
            <thead>
              <tr className="tbl-header font-semibold">
                <th className="p-3">Client GSTIN</th>
                <th className="p-3 text-right">Total Invoices</th>
                <th className="p-3 text-right">Matches</th>
                <th className="p-3 text-right">Timing Diff.</th>
                <th className="p-3 text-right">Missing in 2B</th>
                <th className="p-3 text-right">Amt Mismatch</th>
                <th className="p-3 text-right">Duplicates</th>
                <th className="p-3 text-right">ITC At Risk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink divide-opacity-10 font-mono text-[11px] tabular-nums">
              {(!Array.isArray(displayedClients) || displayedClients.length === 0) ? (
                <tr><td colSpan="8" className="p-6 text-center text-ink-50 italic font-sans">No client data available for selected filter.</td></tr>
              ) : (
                (Array.isArray(displayedClients) ? displayedClients : [])
                  .filter(c => c && c.client_gstin !== null && c.client_gstin !== undefined)
                  .map((client) => {
                    const total = safeInt(client.total_invoice_count);
                    const clean = safeInt(client.clean_match_count);
                    const cRate = total > 0 ? (clean / total) * 100 : 0;
                    return (
                      <tr key={safeStr(client.client_gstin)} className="row-hover" style={{ color: '#1B1811' }}>
                        <td className="p-3 font-semibold">{safeStr(client.client_gstin)}</td>
                        <td className="p-3 text-right">{total.toLocaleString('en-IN')}</td>
                        <td className="p-3 text-right text-brass font-semibold">
                          {clean.toLocaleString('en-IN')} ({cRate.toFixed(0)}%)
                        </td>
                        <td className="p-3 text-right">{safeInt(client.timing_difference_count).toLocaleString('en-IN')}</td>
                        <td className="p-3 text-right text-vermillion font-medium">{safeInt(client.missing_in_2b_count).toLocaleString('en-IN')}</td>
                        <td className="p-3 text-right text-vermillion">{safeInt(client.amount_mismatch_count).toLocaleString('en-IN')}</td>
                        <td className="p-3 text-right text-vermillion">{safeInt(client.duplicate_claim_count).toLocaleString('en-IN')}</td>
                        <td className="p-3 text-right font-bold text-brass">
                          ₹{safeFloat(client.total_itc_at_risk).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                        </td>
                      </tr>
                    );
                  })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
