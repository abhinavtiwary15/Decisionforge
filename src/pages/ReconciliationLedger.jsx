import React, { useState, useEffect } from 'react';
import { api, safeStr, safeFloat } from '../api';
import { useScopedData } from '../useScopedData';
import { downloadCsv, requireSnapshot, ledgerCsv } from '../exports.mjs';
import { useAppData } from '../AppDataContext';

export default function ReconciliationLedger({ setCurrentPage, setSelectedInvoice }) {
  const contextData = useAppData();

  const bigqueryAvailable = contextData.bigqueryAvailable !== false;
  const [dataSource, setDataSource] = useState(bigqueryAvailable ? 'bigquery' : 'local');
  const activeSource = bigqueryAvailable ? dataSource : 'local';
  const clients = activeSource === 'local'
    ? (contextData?.clients?.length ? contextData.clients : (contextData.session.clients || []).map(client_gstin => ({ client_gstin })))
    : (contextData?.clients || []);
  const [selectedClient, setSelectedClient] = useState('');
  const [selectedRisk, setSelectedRisk] = useState('');
  const [selectedMismatch, setSelectedMismatch] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 25;
  const filters = { client_gstin: selectedClient, risk_label: selectedRisk, mismatch_type: selectedMismatch, search: searchQuery, source: activeSource };
  const filterKey = JSON.stringify(filters);
  const { data: page, error: fetchError, loading, source } = useScopedData(
    JSON.stringify([filterKey, offset]), signal => api.getReconciliation({ ...filters, limit, offset }, signal));
  const data = page?.data || [];
  const total = page?.total || 0;
  const [exportResult, setExportResult] = useState(null);
  const exportController = React.useRef(null);
  useEffect(() => () => exportController.current?.abort(), [filterKey]);

  async function exportLedger() {
    exportController.current?.abort();
    const controller = new AbortController();
    exportController.current = controller;
    setExportResult({ filterKey, busy: true });
    try {
      const snapshot = requireSnapshot(await api.getExportSnapshot({ ...filters, type: 'ledger' }, controller.signal));
      if (!controller.signal.aborted) downloadCsv(ledgerCsv(snapshot.data.rows, snapshot), 'DecisionForge_Ledger.csv');
    } catch (error) {
      if (!controller.signal.aborted) setExportResult({ filterKey, error: error.message });
    } finally {
      if (!controller.signal.aborted) setExportResult(current => ({ ...current, busy: false }));
    }
  }

  const handleClientChange  = (e) => { setSelectedClient(e.target.value);  setOffset(0); };
  const handleRiskChange    = (e) => { setSelectedRisk(e.target.value);    setOffset(0); };
  const handleMismatchChange= (e) => { setSelectedMismatch(e.target.value);setOffset(0); };
  const handleSearchChange  = (e) => { setSearchQuery(e.target.value);     setOffset(0); };

  const handleNextPage = () => { if (offset + limit < total) setOffset(offset + limit); };
  const handlePrevPage = () => { if (offset - limit >= 0) setOffset(offset - limit); };

  return (
    <div className="space-y-6 font-sans">
      <div className="flex justify-between items-end border-b border-ink border-opacity-10 pb-4">
        <div>
          <h1 className="page-title">GST Reconciliation Ledger</h1>
          <p className="body-secondary mt-1">
            Complete flat table listing of reconciled invoices, matches, and risk assessments.
          </p>
        </div>
        <button type="button" className="bg-brass text-ink px-4 py-2 text-xs font-semibold disabled:opacity-50"
          disabled={(contextData?.source !== 'live' && activeSource !== 'local') || source === 'demo' || !total || loading || Boolean(fetchError) ||
            (exportResult?.filterKey === filterKey && exportResult.busy)}
          onClick={exportLedger}>Export filtered CSV</button>
      </div>

      {exportResult?.filterKey === filterKey && exportResult.error && <p role="alert">{exportResult.error}</p>}
      {fetchError && (
        <div className="bg-paper border border-vermillion border-opacity-40 p-3">
          <p className="text-xs font-sans font-semibold text-vermillion">Could not load ledger records: {fetchError}</p>
        </div>
      )}

      {contextData.session.imports_enabled && <label className="block">
        <span className="label-caps">Ledger source</span>
        <select className="ml-2 bg-paper border border-ink/35 p-1" value={activeSource} onChange={event => {
          setDataSource(event.target.value);
          setSelectedClient('');
          setOffset(0);
        }}>
          {bigqueryAvailable && <option value="bigquery">BigQuery (cloud)</option>}
          <option value="local">Imported locally</option>
        </select>
        <span className="ml-2 text-xs">The selected source is used for the ledger and CSV.</span>
      </label>}
      {/* Filters Strip */}
      <div className="bg-paper p-4 border border-ink border-opacity-15 grid grid-cols-1 md:grid-cols-5 gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="ledger-search" className="label-caps">Search Invoice/Vendor</label>
          <input type="text" placeholder="Search..." id="ledger-search" value={searchQuery} onChange={handleSearchChange} maxLength={120}
            className="bg-paper border border-ink border-opacity-35 px-3 py-1 text-xs text-ink focus:outline-none focus:border-brass placeholder-ink placeholder-opacity-40"/>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="ledger-client" className="label-caps">Client Profile</label>
          <select id="ledger-client" value={selectedClient} onChange={handleClientChange}
            className="bg-paper border border-ink border-opacity-35 px-3 py-1 text-xs text-ink focus:outline-none focus:border-brass">
            <option value="">All Clients</option>
            {(Array.isArray(clients) ? clients : []).map(c => (
              <option key={safeStr(c.client_gstin)} value={safeStr(c.client_gstin)}>{safeStr(c.client_gstin)}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="ledger-risk" className="label-caps">Risk Priority</label>
          <select id="ledger-risk" value={selectedRisk} onChange={handleRiskChange}
            className="bg-paper border border-ink border-opacity-35 px-3 py-1 text-xs text-ink focus:outline-none focus:border-brass">
            <option value="">All Risks</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
            <option value="NONE">None</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="ledger-mismatch" className="label-caps">Mismatch Type</label>
          <select id="ledger-mismatch" value={selectedMismatch} onChange={handleMismatchChange}
            className="bg-paper border border-ink border-opacity-35 px-3 py-1 text-xs text-ink focus:outline-none focus:border-brass">
            <option value="">All Categories</option>
            <option value="CLEAN_MATCH">Clean Match</option>
            <option value="TIMING_DIFFERENCE">Timing Difference</option>
            <option value="MISSING_IN_2B">Missing in 2B</option>
            <option value="AMOUNT_MISMATCH">Amount Mismatch</option>
            <option value="DUPLICATE_CLAIM">Duplicate Claim</option>
            <option value="MISSING_IN_REGISTER">Missing in Register</option>
          </select>
        </div>
        <div className="flex items-end">
          <button onClick={() => { setSelectedClient(''); setSelectedRisk(''); setSelectedMismatch(''); setSearchQuery(''); setOffset(0); }}
            className="w-full border border-ink border-opacity-50 text-ink btn-outline-hover text-xs py-1 transition-colors">
            CLEAR FILTERS
          </button>
        </div>
      </div>

      {/* Flat Ledger Table */}
      <div className="bg-paper border border-ink border-opacity-15 overflow-x-auto">
        <table className="w-full text-left font-sans text-xs">
          <thead>
            <tr className="tbl-header font-semibold">
              <th className="p-3">Invoice No.</th>
              <th className="p-3">Vendor Name</th>
              <th className="p-3">Vendor GSTIN</th>
              <th className="p-3">Date</th>
              <th className="p-3 text-right">PR Tax</th>
              <th className="p-3 text-right">2B Tax</th>
              <th className="p-3 text-right">ITC Risk</th>
              <th className="p-3">Mismatch Status</th>
              <th className="p-3">Risk Level</th>
              <th className="p-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink divide-opacity-10 font-mono text-[11px] tabular-nums">
            {loading ? (
              Array.from({ length: limit }).map((_, idx) => (
                <tr key={idx} className="animate-pulse border-b border-ink border-opacity-5">
                  <td className="p-3"><div className="h-3 bg-ink-10 w-24"></div></td>
                  <td className="p-3"><div className="h-3 bg-ink-10 w-32"></div></td>
                  <td className="p-3"><div className="h-3 bg-ink-10 w-28"></div></td>
                  <td className="p-3"><div className="h-3 bg-ink-10 w-20"></div></td>
                  <td className="p-3 text-right"><div className="h-3 bg-ink-10 w-16 ml-auto"></div></td>
                  <td className="p-3 text-right"><div className="h-3 bg-ink-10 w-16 ml-auto"></div></td>
                  <td className="p-3 text-right"><div className="h-3 bg-ink-10 w-16 ml-auto"></div></td>
                  <td className="p-3"><div className="h-3 bg-ink-10 w-24"></div></td>
                  <td className="p-3"><div className="h-3 bg-ink-10 w-16"></div></td>
                  <td className="p-3 text-right"><div className="h-3 bg-ink-10 w-12 ml-auto"></div></td>
                </tr>
              ))
            ) : fetchError ? (
              <tr><td colSpan="10" className="p-8 text-center text-vermillion">Reconciliation records unavailable.</td></tr>
            ) : data.length === 0 ? (
              <tr><td colSpan="10" className="p-8 text-center text-ink-50 font-sans italic">No matching reconciliation records found.</td></tr>
            ) : (
              (Array.isArray(data) ? data : []).map((item) => {
                const invoiceNum   = safeStr(item.invoice_number);
                const vendorName   = safeStr(item.vendor_name) || 'N/A';
                const vendorGstin  = safeStr(item.vendor_gstin);
                const invoiceDate  = safeStr(item.pr_invoice_date) || safeStr(item.invoice_date) || 'N/A';
                const mismatchType = safeStr(item.mismatch_type);
                const riskLabel    = safeStr(item.risk_label);
                const prTax        = safeFloat(item.pr_total_itc_claimed);
                const bTax         = safeFloat(item.b_itc_available);
                const itcRisk      = safeFloat(item.itc_at_risk);
                return (
                  <tr key={item.reconciliation_id} className="row-hover" style={{ color: '#1B1811' }}>
                    <td className="p-3 font-semibold text-ink">{invoiceNum}</td>
                    <td className="p-3 truncate max-w-[130px] font-sans font-medium text-ink">{vendorName}</td>
                    <td className="p-3">{vendorGstin}</td>
                    <td className="p-3">{invoiceDate}</td>
                    <td className="p-3 text-right">₹{prTax.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</td>
                    <td className="p-3 text-right">₹{bTax.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</td>
                    <td className="p-3 text-right text-vermillion font-bold">₹{itcRisk.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</td>
                    <td className="p-3 font-sans text-[10px] uppercase font-bold text-ink-70">
                      {mismatchType.replace(/_/g, ' ')}
                    </td>
                    <td className="p-3 font-sans text-[10px] font-bold">
                      <span className={`px-1.5 py-0.5 border ${
                        riskLabel === 'CRITICAL' || riskLabel === 'HIGH'
                          ? 'border-vermillion text-vermillion bg-vermillion-5'
                          : riskLabel === 'MEDIUM'
                            ? 'border-brass text-brass bg-brass-5'
                            : 'border-ink border-opacity-35 text-ink-55'
                      }`}>
                        {riskLabel}
                      </span>
                    </td>
                    <td className="p-3 text-right font-sans">
                      <button
                        onClick={() => {
                          setSelectedInvoice({ reconciliation_id: item.reconciliation_id });
                          setCurrentPage('invoice');
                        }}
                        className="border border-ink border-opacity-40 text-ink btn-outline-hover px-2 py-0.5 text-[10px] font-semibold"
                      >Audit</button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {!fetchError && !loading && <div className="flex justify-between items-center text-xs text-ink-70 font-mono">
        <div>
          Showing <span className="font-bold">{total > 0 ? offset + 1 : 0}</span> to{' '}
          <span className="font-bold">{Math.min(offset + limit, total)}</span> of{' '}
          <span className="font-bold">{total}</span> records
        </div>
        <div className="flex gap-2">
          <button onClick={handlePrevPage} disabled={offset === 0}
            className={`border border-ink border-opacity-40 px-3 py-1 font-sans text-xs font-semibold text-ink ${offset === 0 ? 'opacity-30 cursor-not-allowed' : 'btn-outline-hover'}`}>
            PREVIOUS
          </button>
          <button onClick={handleNextPage} disabled={offset + limit >= total}
            className={`border border-ink border-opacity-40 px-3 py-1 font-sans text-xs font-semibold text-ink ${offset + limit >= total ? 'opacity-30 cursor-not-allowed' : 'btn-outline-hover'}`}>
            NEXT
          </button>
        </div>
      </div>}
    </div>
  );
}
