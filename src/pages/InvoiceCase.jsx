import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import FirmMemoryPanel from './FirmMemoryPanel';
import IntakeRequestsPanel from './IntakeRequestsPanel';
import { pageHash } from '../routes.mjs';

const statusLabels = {
  open: 'Open',
  awaiting_ca_signoff: 'Awaiting CA sign-off',
  closed: 'Closed',
};

function Evidence({ label, entry }) {
  const { record, version } = entry;
  return (
    <div className="bg-ink-5 p-3">
      <h3 className="font-semibold">{label} · Version {version}</h3>
      <dl className="mt-1 space-y-1 break-words">
        <div><dt className="inline font-semibold">Result </dt><dd className="inline">{record.case_resolution === 'duplicate_removed'
          ? 'Duplicate removed. Remaining claim matches the statement.'
          : (record.mismatch_type || record.flag_type || 'Unavailable').replaceAll('_', ' ')}</dd></div>
        <div><dt className="inline font-semibold">Purchase row </dt><dd className="inline">{record.invoice_id || 'Unavailable'}</dd></div>
        <div><dt className="inline font-semibold">Statement row </dt><dd className="inline">{record.gstr2b_id || 'No matched row'}</dd></div>
        {record.purchase_import_id && <div><dt className="inline font-semibold">Register receipt </dt><dd className="inline">{record.purchase_import_id}</dd></div>}
        {record.statement_import_id && <div><dt className="inline font-semibold">Statement receipt </dt><dd className="inline">{record.statement_import_id}</dd></div>}
      </dl>
    </div>
  );
}

const mailStates = { queued: 'Queued', sending: 'Sending', sent: 'Sent', canceled: 'Canceled', needs_review: 'Needs review' };
const outreachEligible = new Set(['MISSING_IN_2B', 'AMOUNT_MISMATCH', 'TIMING_DIFFERENCE']);
const agentActions = {
  request_statement: 'Request the filing-period statement',
  request_corrected_source: 'Request a corrected source document',
  prepare_outreach: 'Prepare vendor outreach for approval',
  wait_for_statement: 'Await fresh statement evidence',
  request_ca_review: 'Request CA sign-off',
  assign_internal_review: 'Refer to the internal preparer',
  escalate: 'Escalate for manual review',
};
const documentLabels = { pr: 'Purchase Register', gstr2b: 'GSTR-2B statement' };

function OutreachToolResult({ result }) {
  return (
    <span>First email {mailStates[result.first_email]?.toLowerCase() || 'unavailable'} ·
      {' '}Reminder {mailStates[result.reminder]?.toLowerCase() || 'unavailable'} ·
      {' '}{result.supplier_replied ? 'Supplier reply recorded' : 'No supplier reply recorded'}
      {result.approval_withdrawn && ' · Approval withdrawn'}
      {result.approval_expired && ' · Approval expired'}
      {result.response_window_closed && ' · Response window closed'}
      {result.delivery_needs_review && ' · Delivery needs review'}</span>
  );
}

function CaseTimeline({ timeline }) {
  if (!timeline?.events.length) return null;
  const eventLabels = {
    case_opened: 'Case opened', evidence_refreshed: 'Evidence refreshed',
    replacement_evidence_linked: 'Replacement evidence linked', case_signed: 'CA signed the case',
    duplicate_removal_verified: 'Duplicate removal verified',
    case_assigned: 'Case handed off', outreach_approved: 'Outreach approved', outreach_withdrawn: 'Outreach withdrawn',
    supplier_reply: 'Supplier reply recorded', outreach_escalated: 'Outreach escalated', investigation_recorded: 'Investigation recorded',
  };
  return (
    <details className="mb-3 text-sm">
      <summary className="font-semibold">Case event history</summary>
      {timeline.total > timeline.events.length && <p>Showing the latest {timeline.events.length} of {timeline.total} events.</p>}
      <ol className="mt-2 space-y-2 border-l border-ink/20 pl-3">
        {timeline.events.map(event => <li key={event.event_number}>
          <p>{event.kind === 'outreach_state'
            ? `${event.details.message_kind === 'first' ? 'First email' : 'Reminder'} · ${mailStates[event.details.state]}`
            : eventLabels[event.kind] || event.kind.replaceAll('_', ' ')}</p>
          <p className="body-secondary">
            <time dateTime={event.recorded_at}>{new Date(event.recorded_at).toLocaleString()}</time>
            {event.actor_user_id && ` · ${event.actor_user_id === 'system:case-agent' ? 'Case worker' : event.actor_user_id}`}
            {event.details.evidence_version && ` · Evidence version ${event.details.evidence_version}`}
            {event.details.steps?.length > 0 && ` · ${event.details.steps.length} step(s)`}
            {event.details.reason && ` · ${event.details.reason.replaceAll('_', ' ')}`}
          </p>
        </li>)}
      </ol>
    </details>
  );
}

function OutreachForm({ busy, button, vendorDraft, contact, approve, sandbox }) {
  const [firstBody, setFirstBody] = useState(() => sandbox ? vendorDraft : '');
  const due = sandbox ? new Date(sandbox.clock + 120000) : null;
  const localDue = due && new Date(due.valueOf() - due.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  return (
    <form className="mt-5 space-y-3 text-sm" onSubmit={event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget));
      approve({ ...data, reminder_at: new Date(data.reminder_at).toISOString() });
    }}>
      <h3 className="font-semibold">Vendor outreach</h3>
      <p>Approve the exact email and one reminder. The reminder time uses your device’s time zone.</p>
      <label className="block">Supplier test email<input required name="recipient" type="email" maxLength={254}
        defaultValue={contact?.active ? contact.value : sandbox?.recipient || ''} readOnly={Boolean(contact?.active)} className="block border w-full p-2" /></label>
      <label className="block">Subject<input required name="subject" maxLength={150} defaultValue={sandbox ? 'Fixture invoice follow-up' : ''} className="block border w-full p-2" /></label>
      <label className="block">First message<textarea required name="first_body" maxLength={3000} rows={4}
        value={firstBody} onChange={event => setFirstBody(event.target.value)} className="block border w-full p-2" /></label>
      {vendorDraft && <button type="button" className={button} onClick={() => setFirstBody(vendorDraft)}>Use vendor draft</button>}
      <label className="block">Reminder message<textarea required name="reminder_body" maxLength={3000} rows={3}
        defaultValue={sandbox ? 'Following up on the invoice in our first message.' : ''} className="block border w-full p-2" /></label>
      <label className="block">Reminder time<input required name="reminder_at" type="datetime-local" defaultValue={localDue || ''} className="block border p-2" /></label>
      <button type="submit" className={button} disabled={busy}>Approve both messages</button>
    </form>
  );
}

export default function InvoiceCase({ reconciliationId, vendorDraft, sandbox }) {
  const request = useRef(null);
  const [invoiceCase, setInvoiceCase] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const [canOpen, setCanOpen] = useState(false);
  const [showIntake, setShowIntake] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    api.getInvoiceCase(reconciliationId, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setInvoiceCase(result.data);
      setCanOpen(result.status === 404);
      if (result.status !== 404) setError(result.error);
      setBusy(false);
    });
    return () => request.current?.abort();
  }, [reconciliationId]);

  const waiting = ['request_statement', 'wait_for_statement', 'request_corrected_source'].includes(invoiceCase?.investigation?.action) ||
    invoiceCase?.outreach?.messages.some(message => ['queued', 'sending'].includes(message.state));
  useEffect(() => {
    if (!waiting || busy) return;
    let poll;
    const timer = setInterval(async () => {
      if (poll) return;
      const controller = new AbortController();
      poll = controller;
      const result = await api.getInvoiceCase(reconciliationId, controller.signal);
      if (!controller.signal.aborted && result.data) setInvoiceCase(result.data);
      poll = null;
    }, 10000);
    return () => { clearInterval(timer); poll?.abort(); };
  }, [waiting, busy, reconciliationId]);

  async function run(action) {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(null);
    const result = await action(controller.signal);
    if (controller.signal.aborted) return;
    if (result.data) setInvoiceCase(result.data);
    if (result.error) setError(result.error);
    if (result.code === 'CASE_EVIDENCE_CHANGED') {
      const latest = await api.getInvoiceCase(reconciliationId, controller.signal);
      if (controller.signal.aborted) return;
      if (latest.data) setInvoiceCase(latest.data);
    }
    setBusy(false);
  }

  const button = 'border border-ink border-opacity-50 text-ink btn-outline-hover font-semibold px-4 py-2 disabled:opacity-50';
  const investigation = invoiceCase?.investigation?.evidence_version === invoiceCase?.evidence_version
    ? invoiceCase?.investigation : null;
  const documentRequest = investigation?.document_request;
  const requestedKinds = documentRequest?.kinds ?? (investigation?.action === 'request_statement' ? ['gstr2b'] : []);
  return (
    <section aria-label="Reconciliation case" aria-busy={busy} className="bg-paper p-6 border border-ink border-opacity-15 mt-6">
      <h2 className="section-header mb-2">Reconciliation Case</h2>
      {error && <p role="alert" className="text-vermillion text-sm mb-3">{error}</p>}
      {busy && <p role="status" className="text-sm mb-3">Loading case…</p>}
      {!invoiceCase && canOpen && <button type="button" className={button} disabled={busy}
        onClick={() => run(signal => api.openInvoiceCase(reconciliationId, signal))}>Open case</button>}
      {invoiceCase && <>
        <p className="mb-3 font-semibold">{statusLabels[invoiceCase.status]} · Owner {invoiceCase.owner_user_id}</p>
        {invoiceCase.duplicate_evidence_stale &&
          <p role="status" className="mb-3">The source files changed. Review the latest imports before confirming the duplicate removal.</p>}
        {invoiceCase.handoffs?.length > 0 && <details className="mb-3 text-sm">
          <summary>Recent handoffs</summary>
          <ul className="mt-2 space-y-1">{invoiceCase.handoffs.map((handoff, index) => <li key={index}>
            {handoff.actor_user_id} assigned {handoff.next_owner} · {handoff.note}
          </li>)}</ul>
        </details>}
        <div className="grid gap-3 md:grid-cols-2 text-sm mb-3">
          <Evidence label="Original evidence" entry={invoiceCase.evidence[0]} />
          {invoiceCase.evidence_version > 1 && <Evidence label="Latest evidence" entry={invoiceCase.evidence.at(-1)} />}
        </div>
        {invoiceCase.reconciliation_id && invoiceCase.reconciliation_id !== reconciliationId &&
          <a className="inline-block mb-3 underline" href={pageHash('invoice', invoiceCase.reconciliation_id)}>Open the latest reconciliation record</a>}
        {!invoiceCase.duplicate_evidence_stale && invoiceCase.evidence.at(-1).record.canonical_reconciliation_id &&
          <a className="inline-block mb-3 underline" href={pageHash('invoice', invoiceCase.evidence.at(-1).record.canonical_reconciliation_id)}>
            Open the matching claim kept in the register
          </a>}
        {invoiceCase.signoffs.length > 0 && <ul className="mb-3 text-sm">
          {invoiceCase.signoffs.map(signoff => <li key={signoff.evidence_version}>
            Version {signoff.evidence_version} signed by {signoff.actor_user_id} on {new Date(signoff.signed_at).toLocaleString()}
          </li>)}
        </ul>}
        <CaseTimeline timeline={invoiceCase.timeline} />
        <div className="flex flex-wrap gap-3 text-xs">
          {invoiceCase.status !== 'closed' && <button type="button" className={button} disabled={busy}
            onClick={() => run(signal => api.investigateCase(invoiceCase.id, signal))}>Investigate case</button>}
          <button type="button" className={button} disabled={busy}
            onClick={() => run(signal => api.refreshCaseEvidence(invoiceCase.id, invoiceCase.evidence_version, signal))}>Refresh evidence</button>
          {invoiceCase.can_sign_off && invoiceCase.status === 'awaiting_ca_signoff' &&
            <button type="button" className={button} disabled={busy}
              onClick={() => run(signal => api.signOffCase(invoiceCase.id, invoiceCase.evidence_version, signal))}>Sign off and close</button>}
        </div>
        {invoiceCase.investigation?.evidence_version === invoiceCase.evidence_version && (() => {
          const inv = invoiceCase.investigation;
          const stepSourceLabels = { gemini: 'Gemini', fixture: 'Scripted', scripted: 'Scripted', rules: 'Rule-based fallback' };
          const steps = Array.isArray(inv.steps) && inv.steps.length
            ? inv.steps
            : (inv.trace || []).map((entry, idx) => ({
              step: idx + 1, tool: entry.tool, args: {}, summary: '', source: inv.source, result: entry.result,
            }));
          return (
            <div className="mt-4 text-sm space-y-2">
              <h3 className="font-semibold">Investigation</h3>
              <p>{agentActions[inv.action]} · {({ gemini: 'Gemini planner', fixture: 'Scripted fixture planner',
                scripted: 'Scripted fixture planner', rules: 'Rule-based planner' })[inv.source]}</p>
              {inv.action === 'assign_internal_review' &&
                invoiceCase.evidence.at(-1).record.mismatch_type === 'DUPLICATE_CLAIM' &&
                <p>Check the extra claim and upload a corrected Purchase Register for the same filing period.</p>}
              {inv.memory && <p>Playbook revision {inv.memory.revision} · Approved by {inv.memory.approved_by}</p>}
              {requestedKinds.length > 0 && <>
                <p>Request the {requestedKinds.map(kind => documentLabels[kind]).join(' and ')} for {documentRequest?.filing_period || 'the confirmed filing period'}.</p>
                {invoiceCase.close_period_id && <button type="button" className={button} aria-expanded={showIntake}
                  onClick={() => setShowIntake(value => !value)}>{showIntake ? 'Hide document requests' : 'Open document requests'}</button>}
                {showIntake && invoiceCase.close_period_id &&
                  <IntakeRequestsPanel key={requestedKinds.join(',')} suggestedKinds={requestedKinds}
                    period={{ id: invoiceCase.close_period_id, client_gstin: invoiceCase.client_gstin }} />}
              </>}
              <details>
                <summary className="cursor-pointer font-medium">Tool results</summary>
                <ol className="mt-2 space-y-2 border-l border-ink/20 pl-3 text-xs sm:text-sm">
                  {steps.map(entry => {
                    const provenance = stepSourceLabels[entry.source] || 'Rule-based fallback';
                    const argKeys = entry.args && typeof entry.args === 'object' ? Object.keys(entry.args) : [];
                    return (
                      <li key={`${entry.step}:${entry.tool}`} className="bg-ink-5 p-2.5 space-y-1 break-words">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">
                            Step {entry.step} · {entry.tool.replaceAll('_', ' ')}
                            {argKeys.length > 0 && ` (${argKeys.map(k => `${k}: ${entry.args[k]}`).join(', ')})`}
                          </span>
                          <span className="border border-ink/25 bg-paper px-1.5 py-0.5 text-[11px] font-mono">
                            {provenance}
                          </span>
                        </div>
                        {entry.summary && <p className="text-ink-75">{entry.summary}</p>}
                        {entry.tool === 'inspect_outreach'
                          ? <p><OutreachToolResult result={entry.result} /></p>
                          : <code className="block break-all text-[11px] text-ink-65">{JSON.stringify(entry.result)}</code>}
                      </li>
                    );
                  })}
                </ol>
              </details>
            </div>
          );
        })()}
        <FirmMemoryPanel memory={invoiceCase.memory} canEdit={invoiceCase.can_sign_off} busy={busy}
          save={record => run(signal => api.updateCaseMemory(invoiceCase.id, record, signal))} />
        {invoiceCase.outreach && <div className="mt-5 text-sm space-y-2">
          <h3 className="font-semibold">Vendor outreach</h3>
          <p>{invoiceCase.outreach.recipient} · {invoiceCase.outreach.subject} · Approved by {invoiceCase.outreach.approved_by}</p>
          {invoiceCase.outreach.contact_revision > 0 && <p>Approved supplier contact revision {invoiceCase.outreach.contact_revision}</p>}
          <ul>{invoiceCase.outreach.messages.map(message => <li key={message.id}>
            {message.kind === 'first' ? 'First email' : 'Reminder'} · {mailStates[message.state]} · {new Date(message.due_at).toLocaleString()}
            <details><summary>Approved message</summary><p className="whitespace-pre-wrap">{message.body}</p></details>
          </li>)}</ul>
          {invoiceCase.outreach.reply_id && <p>Supplier reply received.{invoiceCase.status === 'open' && ' A fresh statement is needed to verify a correction.'}</p>}
          {invoiceCase.outreach.escalated_at && <p>No reply after the reminder. The case needs CA review.</p>}
          {invoiceCase.outreach.messages.some(message => message.reason === 'approval_window_expired') &&
            <p>The approval expired before the first email was sent. Both messages were canceled.</p>}
          {invoiceCase.outreach.withdrawn_at && <p>Approval withdrawn.</p>}
          {invoiceCase.can_sign_off && invoiceCase.outreach.messages.some(message => message.state === 'queued') &&
            <button type="button" className={button} disabled={busy}
              onClick={() => run(signal => api.withdrawCaseOutreach(invoiceCase.id, signal))}>Withdraw outreach approval</button>}
        </div>}
        {invoiceCase.outreach === null && invoiceCase.can_sign_off &&
          outreachEligible.has(invoiceCase.evidence.at(-1).record.mismatch_type) &&
          <OutreachForm key={invoiceCase.memory?.contact?.revision ?? 0} busy={busy} button={button} contact={invoiceCase.memory?.contact}
            sandbox={sandbox?.target_reconciliation_id === reconciliationId ? sandbox : null}
            vendorDraft={vendorDraft || (invoiceCase.investigation?.evidence_version === invoiceCase.evidence_version
              ? invoiceCase.investigation.draft : '')} approve={approval =>
            run(signal => api.approveCaseOutreach(invoiceCase.id,
              { ...approval, expected_version: invoiceCase.evidence_version }, signal))} />}
      </>}
    </section>
  );
}
