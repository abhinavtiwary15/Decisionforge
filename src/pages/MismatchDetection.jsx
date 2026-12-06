import React, { useState, useEffect } from 'react';
import { api, safeStr, safeFloat } from '../api';
import { useScopedData } from '../useScopedData';
import { useAppData } from '../AppDataContext';
import { SkeletonCard } from '../components/Skeleton';

export default function MismatchDetection({ setCurrentPage, setSelectedInvoice, setDefaultDraftType }) {
  const contextData = useAppData();

  const [position, setPosition] = useState({ client: '', index: 0 });
  const [filter, setFilter] = useState('');
  const clients = contextData?.clients || [];
  const preferredSource = contextData?.bigqueryAvailable === false ? 'local' : undefined;
  const selectedClient = clients.some(client => client.client_gstin === filter) ? filter : '';
  const result = useScopedData(JSON.stringify([selectedClient, preferredSource]), signal => api.getReconciliation({
    client_gstin: selectedClient, limit: 100, exclude_clean: true, source: preferredSource,
  }, signal));
  const queue = result.data?.data || [];
  const currentIndex = position.client === selectedClient && queue.length ? Math.min(position.index, queue.length - 1) : 0;
  const setCurrentIndex = update => setPosition({ client: selectedClient, index: update(currentIndex) });
  const loading = result.loading;
  const fetchError = result.error;

  const clientPicker = <label className="flex flex-col gap-1">
    <span className="label-caps">Client</span>
    <select value={selectedClient}
      onChange={event => { setFilter(event.target.value); setPosition({ client: event.target.value, index: 0 }); }}
      className="font-mono text-xs border border-ink/30 bg-paper px-2 py-1 text-ink">
      <option value="">All Clients</option>
      {clients.map(client => <option key={client.client_gstin} value={client.client_gstin}>{client.client_gstin}</option>)}
    </select>
  </label>;

  if (loading) {
    return (
      <div className="space-y-6 font-sans max-w-3xl mx-auto">
        <div className="flex justify-between items-end border-b border-ink border-opacity-10 pb-4">
          <div>
            <h1 className="page-title opacity-25">Mismatch Detection &amp; Review</h1>
            <p className="body-secondary mt-1">Single-case manual reconciliation queue...</p>
          </div>
        </div>
        {clientPicker}
        <SkeletonCard height={300} />
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="bg-paper p-6 border border-vermillion border-opacity-30 font-sans">
        {clientPicker}
        <h2 className="section-header">Queue Unavailable</h2>
        <p className="text-xs text-vermillion font-mono mt-2">{fetchError}</p>
        <button type="button" onClick={() => window.location.reload()}
          className="mt-4 bg-brass text-ink px-4 py-2 text-xs font-semibold">Retry</button>
      </div>
    );
  }

  if (queue.length === 0) {
    return (
      <div className="bg-paper p-6 border border-ink border-opacity-15 text-center font-sans">
        {clientPicker}
        <h2 className="section-header">Queue Clear</h2>
        <p className="text-xs text-ink-70 mt-2">No mismatch cases in this scope.</p>
      </div>
    );
  }

  const currentCase = queue[currentIndex];
  const invoiceNumber = safeStr(currentCase.invoice_number);
  const vendorName    = safeStr(currentCase.vendor_name);
  const vendorGstin   = safeStr(currentCase.vendor_gstin);
  const clientGstin   = safeStr(currentCase.client_gstin);
  const mismatchType  = safeStr(currentCase.mismatch_type);
  const explanationTxt= safeStr(currentCase.explanation);
  const invoiceDate   = safeStr(currentCase.pr_invoice_date) || safeStr(currentCase.invoice_date);
  const prTax         = safeFloat(currentCase.pr_total_itc_claimed);
  const bTax          = safeFloat(currentCase.b_itc_available);
  const itcAtRisk     = safeFloat(currentCase.itc_at_risk);
  const taxDifference = Math.abs(prTax - bTax);

  return (
    <div className="space-y-6 font-sans max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex justify-between items-end border-b border-ink border-opacity-10 pb-4">
        <div>
          <h1 className="page-title">Mismatch Detection &amp; Review</h1>
          <p className="body-secondary mt-1">
            Single-case manual reconciliation queue. Review supplier filings and take inline action.
          </p>
        </div>
        {clientPicker}
      </div>

      {/* Progress Timeline */}
      <div className="bg-paper p-3 border border-ink border-opacity-10 space-y-1">
        <div className="flex justify-between items-center text-xs font-mono text-ink-75">
          <div>
            Case <span className="font-bold text-brass">{currentIndex + 1}</span> of <span className="font-bold">{queue.length}</span>
          </div>
          <div className="flex gap-4">
            <button type="button" disabled={currentIndex === 0} onClick={() => setCurrentIndex(prev => prev - 1)}
              className={`flex items-center gap-1 ${currentIndex === 0 ? 'opacity-35 cursor-not-allowed' : 'hover:text-brass'}`}>
              <span className="material-symbols-outlined text-sm">arrow_back</span> Prev Case
            </button>
            <button type="button" disabled={currentIndex === queue.length - 1} onClick={() => setCurrentIndex(prev => prev + 1)}
              className={`flex items-center gap-1 ${currentIndex === queue.length - 1 ? 'opacity-35 cursor-not-allowed' : 'hover:text-brass'}`}>
              Next Case <span className="material-symbols-outlined text-sm">arrow_forward</span>
            </button>
          </div>
        </div>
        <p className="text-[10px] font-sans text-ink-45 leading-tight">
          Showing top {queue.length} highest-priority cases (sorted by risk). Full queue available via <button type="button" onClick={() => setCurrentPage('ledger')} className="underline hover:text-ink">GST Reconciliation Ledger</button>.
        </p>
      </div>

      {/* Hero Audit Card */}
      <div className="bg-paper border border-ink border-opacity-15 p-6 space-y-6 relative">
        <div className="flex justify-between items-start">
          <div>
            <span className="text-[9px] uppercase font-mono font-bold px-1.5 py-0.5 border border-vermillion text-vermillion bg-vermillion-5">
              {mismatchType.replace(/_/g, ' ')}
            </span>
            <h2 className="font-mono text-base font-bold text-ink mt-2">{invoiceNumber}</h2>
          </div>
          <div className="text-right">
            <p className="label-caps">ITC At Risk</p>
            <p className="font-mono text-lg font-bold text-vermillion tabular-nums">
              ₹{itcAtRisk.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </p>
          </div>
        </div>

        {/* Audit Details */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-paper p-4 border border-ink border-opacity-10 text-xs">
          <div className="space-y-2">
            <p className="border-b border-ink border-opacity-10 pb-1 label-caps">Supplier Information</p>
            <div className="flex justify-between">
              <span className="text-ink-65">Vendor Name</span>
              <span className="font-semibold text-ink truncate max-w-[150px]">{vendorName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-65">Vendor GSTIN</span>
              <span className="font-mono">{vendorGstin}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-65">Client GSTIN</span>
              <span className="font-mono text-ink-80">{clientGstin}</span>
            </div>
          </div>
          <div className="space-y-2">
            <p className="border-b border-ink border-opacity-10 pb-1 label-caps">Ledger Discrepancy</p>
            <div className="flex justify-between">
              <span className="text-ink-65">Invoice Date</span>
              <span className="font-mono">{invoiceDate}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-65">PR Claimed Tax</span>
              <span className="font-mono">₹{prTax.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-65">GSTR-2B Filed Tax</span>
              <span className="font-mono">
                {mismatchType === 'MISSING_IN_2B' ? 'Not Filed' : `₹${bTax.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
              </span>
            </div>
            {taxDifference > 0 && (
              <div className="flex justify-between border-t border-ink border-opacity-10 pt-1 text-vermillion font-semibold">
                <span>Tax Discrepancy</span>
                <span className="font-mono font-bold">₹{taxDifference.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
              </div>
            )}
          </div>
        </div>

        {/* Narrative */}
        <div className="bg-vermillion-5 p-4 border border-vermillion border-opacity-20">
          <p className="label-caps text-vermillion! flex items-center gap-1.5">
            <span className="material-symbols-outlined text-sm">gavel</span>
            RECONCILIATION DISCREPANCY ANALYSIS
            <span className="ml-auto flex items-center gap-1 text-[9px] font-sans font-normal rounded-full ink-chip">
              <span className="material-symbols-outlined text-[10px]">auto_awesome</span>
              {currentCase.explanation_source === 'gemini' ? 'Gemini' : currentCase.explanation_source === 'template' ? 'Rule-based template' : 'Source unavailable'}
            </span>
          </p>
          <p className="text-xs text-ink mt-2 leading-relaxed font-sans">{explanationTxt}</p>
          <p className="text-[10px] text-ink-65 mt-2 font-sans italic">
            {currentCase.recommended_action}
          </p>
        </div>


        {/* Actions */}
        <div className="flex justify-between items-center pt-2 border-t border-ink border-opacity-10">
          <button
            type="button"
            onClick={() => { setSelectedInvoice({ reconciliation_id: currentCase.reconciliation_id }); setCurrentPage('invoice'); }}
            className="text-xs font-sans text-brass hover:underline flex items-center gap-1">
            <span className="material-symbols-outlined text-sm">zoom_in</span> Compare Ledgers Side-by-Side
          </button>

          <button type="button" onClick={() => {
            setSelectedInvoice({ reconciliation_id: currentCase.reconciliation_id });
            setDefaultDraftType('client');
            setCurrentPage('invoice');
          }} className="border border-ink px-3 py-2 text-xs">Draft client explanation</button>

        </div>
        <ReviewEditor key={currentCase.reconciliation_id} id={currentCase.reconciliation_id} />

      </div>
    </div>
  );
}


function ReviewEditor({ id }) {
  const appData = useAppData();
  const isDemo = appData?.source === 'demo';
  const waitingForSource = Boolean(appData) && !appData.prefetchDone;
  const reviewScope = waitingForSource ? 'pending' : isDemo ? 'demo' : id;
  const result = useScopedData(reviewScope, signal =>
    waitingForSource || isDemo ? Promise.resolve({ data: null }) : api.getReview(id, signal));
  if (waitingForSource || (!isDemo && result.loading)) return <p role="status">Loading saved review…</p>;
  if (isDemo) {
    return <p role="status" className="border-t border-ink/15 pt-3 text-xs text-ink-60">Review status saving is not available in demo mode.</p>;
  }
  if (result.error) return <p role="alert" className="text-vermillion">{result.error}</p>;
  return <ReviewForm id={id} initial={result.data} />;
}

function ReviewForm({ id, initial }) {
  const [status, setStatus] = useState(initial.status);
  const [note, setNote] = useState(initial.note);
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);
  const request = React.useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFeedback(null);
    const result = await api.saveReview(id, status, note, controller.signal);
    if (controller.signal.aborted) return;
    setBusy(false);
    setFeedback(result.error ? { error: result.error } : { saved: true });
  }

  return <form onSubmit={save} className="space-y-3 border-t border-ink/15 pt-3">
    <label className="block"><span className="label-caps block">Review status</span>
      <select value={status} onChange={event => { setStatus(event.target.value); setFeedback(null); }} disabled={busy}>
        <option value="open">Open</option><option value="accepted">Accepted</option><option value="escalated">Escalated</option>
      </select>
    </label>
    <label className="block"><span className="label-caps block">Review note</span>
      <textarea className="block w-full border border-ink/30 p-2" maxLength={2000} value={note}
        onChange={event => { setNote(event.target.value); setFeedback(null); }} disabled={busy} />
    </label>
    <button className="bg-brass text-ink px-3 py-2 text-xs font-semibold" disabled={busy}>
      {busy ? 'Saving…' : 'Save review'}
    </button>
    {feedback?.error && <p role="alert" className="text-vermillion">{feedback.error}</p>}
    {feedback?.saved && <p role="status">Review saved.</p>}
  </form>;
}
