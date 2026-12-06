import React, { useState, useEffect } from 'react';
import { api, safeStr } from '../api';
import { useScopedData } from '../useScopedData';
import { downloadCsv, requireSnapshot, ledgerCsv } from '../exports.mjs';
import { useAppData } from '../AppDataContext';
import { ArrowRight, Download } from 'lucide-react';
import { formatCount, formatINR, reconciliationLabel, RiskLabel, WorkspaceHeader } from '../components/FinancialView';

export default function ReconciliationLedger({ initialSearch = '', setCurrentPage, setSelectedInvoice }) {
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
  const [searchQuery, setSearchQuery] = useState(initialSearch);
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

  const exportBusy = exportResult?.filterKey === filterKey && exportResult.busy;
  return (
    <div className="ws-page ws-ledger">
      <WorkspaceHeader title="GST Reconciliation Ledger" description="Search and compare invoice tax, reconciliation status and input tax credit exposure.">
        <button type="button" className="df-button ws-dark"
          disabled={(contextData.source !== "live" && activeSource !== "local") || source === "demo" || !total || loading || Boolean(fetchError) || exportBusy}
          onClick={exportLedger}><Download size={15} aria-hidden="true" />{exportBusy ? "Exporting…" : "Export filtered CSV"}</button>
      </WorkspaceHeader>
      <div className="ws-toolbar" aria-label="Ledger filters">
        <label className="ws-search" htmlFor="ledger-search"><span className="ws-label">Search invoice or vendor</span>
          <input type="search" className="ws-field" placeholder="Invoice no., vendor or GSTIN" id="ledger-search" value={searchQuery} onChange={handleSearchChange} maxLength={120} />
        </label>
        <label htmlFor="ledger-client"><span className="ws-label">Client profile</span>
          <select id="ledger-client" className="ws-field" value={selectedClient} onChange={handleClientChange}>
            <option value="">All Clients</option>
            {clients.map(client => <option key={safeStr(client.client_gstin)} value={safeStr(client.client_gstin)}>{safeStr(client.client_gstin)}</option>)}
          </select>
        </label>
        <label htmlFor="ledger-risk"><span className="ws-label">Risk priority</span>
          <select id="ledger-risk" className="ws-field" value={selectedRisk} onChange={handleRiskChange}>
            <option value="">All Risks</option><option value="CRITICAL">Critical</option><option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option><option value="LOW">Low</option><option value="NONE">None</option>
          </select>
        </label>
        <label htmlFor="ledger-mismatch"><span className="ws-label">Mismatch type</span>
          <select id="ledger-mismatch" className="ws-field" value={selectedMismatch} onChange={handleMismatchChange}>
            <option value="">All Categories</option><option value="CLEAN_MATCH">Clean Match</option>
            <option value="TIMING_DIFFERENCE">Timing Difference</option><option value="MISSING_IN_2B">Missing in 2B</option>
            <option value="AMOUNT_MISMATCH">Amount Mismatch</option><option value="DUPLICATE_CLAIM">Duplicate Claim</option>
            <option value="MISSING_IN_REGISTER">Missing in Register</option>
          </select>
        </label>
        {contextData.session.imports_enabled && <label>
          <span className="ws-label">Ledger source</span>
          <select className="ws-field" value={activeSource} onChange={event => {
            setDataSource(event.target.value);
            setSelectedClient("");
            setOffset(0);
          }}>
            {bigqueryAvailable && <option value="bigquery">BigQuery (cloud)</option>}
            <option value="local">Imported locally</option>
          </select>
        </label>}
        <button type="button" className="df-button df-button-secondary" onClick={() => {
          setSelectedClient(""); setSelectedRisk(""); setSelectedMismatch(""); setSearchQuery(""); setOffset(0);
        }}>Clear filters</button>
      </div>
      {exportResult?.filterKey === filterKey && exportResult.error && <p className="ws-panel ws-state" role="alert">{exportResult.error}</p>}
      {fetchError && <p className="ws-panel ws-state" role="alert">Could not load ledger records: {fetchError}</p>}
      <section className="ws-panel" aria-labelledby="ledger-records">
        <header className="ws-panel-heading">
          <div><h2 id="ledger-records">Reconciliation records</h2><p className="ws-text">{source === "demo" ? "Synthetic fixtures" : activeSource === "local" ? "Imported records" : "BigQuery reconciliation records"}{!bigqueryAvailable && " · BigQuery unavailable"}</p></div>
          <span className="ws-text ws-mono" role="status">{loading ? "Loading records…" : fetchError ? "Unavailable" : formatCount(total) + " records"}</span>
        </header>
        <div className="ws-table-wrap" role="region" aria-label="Ledger records table" tabIndex={0}>
          <table className="ws-table ws-ledger-table" aria-busy={loading}>
            <thead><tr>
              <th scope="col" className="ws-pinned">Invoice no.</th><th scope="col">Vendor name</th><th scope="col">Vendor GSTIN</th><th scope="col">Date</th>
              <th scope="col" className="ws-number">PR tax</th><th scope="col" className="ws-number">2B tax</th><th scope="col" className="ws-number">ITC risk</th>
              <th scope="col">Mismatch status</th><th scope="col">Risk level</th><th scope="col" className="ws-number">Action</th>
            </tr></thead>
            <tbody>
              {loading ? Array.from({ length: 7 }, (_, index) => <tr key={index} aria-hidden="true" className="ws-skeleton-row">
                {Array.from({ length: 10 }, (_, cell) => <td key={cell}><div className="df-skeleton h-3 w-16" /></td>)}
              </tr>) : fetchError ? <tr><td colSpan={10} className="ws-state">Reconciliation records unavailable.</td></tr>
                : !data.length ? <tr><td colSpan={10} className="ws-state">No matching reconciliation records found.</td></tr> : data.map(item => {
                  const invoice = safeStr(item.invoice_number) || "Invoice";
                  function openInvoice() {
                    setSelectedInvoice({ reconciliation_id: item.reconciliation_id });
                    setCurrentPage("invoice");
                  }
                  return <tr key={item.reconciliation_id}>
                    <th scope="row" className="ws-pinned"><button type="button" onClick={openInvoice} className="ws-table-action ws-table-id">{invoice}</button></th>
                    <td>{safeStr(item.vendor_name) || "N/A"}</td>
                    <td className="ws-table-id">{safeStr(item.vendor_gstin) || "—"}</td>
                    <td className="ws-mono">{safeStr(item.pr_invoice_date) || safeStr(item.invoice_date) || "—"}</td>
                    <td className="ws-number">{formatINR(item.pr_total_itc_claimed)}</td>
                    <td className="ws-number">{formatINR(item.b_itc_available)}</td>
                    <td className={"ws-number " + (Number(item.itc_at_risk) > 0 ? "ws-risk-money" : "")}>{formatINR(item.itc_at_risk)}</td>
                    <td>{reconciliationLabel(item.mismatch_type) || "—"}</td>
                    <td><RiskLabel risk={safeStr(item.risk_label)} /></td>
                    <td className="text-right"><button type="button" className="ws-table-action inline-flex items-center gap-1" onClick={openInvoice}>Audit <ArrowRight size={13} aria-hidden="true" /></button></td>
                  </tr>;
                })}
            </tbody>
          </table>
        </div>
        {!fetchError && !loading && <div className="ws-panel-footer ws-pagination">
          <p className="ws-text ws-mono">Showing {total ? formatCount(offset + 1) : 0} to {formatCount(Math.min(offset + limit, total))} of {formatCount(total)} records</p>
          <nav className="ws-actions" aria-label="Ledger pages">
            <button type="button" onClick={handlePrevPage} disabled={offset === 0} className="df-button df-button-secondary">PREVIOUS</button>
            <button type="button" onClick={handleNextPage} disabled={offset + limit >= total} className="df-button df-button-secondary">NEXT</button>
          </nav>
        </div>}
      </section>
    </div>
  );
}
