import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAppData } from '../AppDataContext';
import { pageHash } from '../routes.mjs';
import ClosePackPanel from './ClosePackPanel';
import IntakeRequestsPanel from './IntakeRequestsPanel';

const button = 'border border-ink/40 px-3 py-2 text-sm font-semibold btn-outline-hover disabled:opacity-50';
const field = 'block w-full border border-ink/30 bg-paper p-2';
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const labels = { closed: 'Closed', awaiting_ca_signoff: 'CA sign-off', open: 'Open' };

function AssignmentForm({ clients, editing, saved, close }) {
  const row = editing?.period;
  const work = editing?.work;
  const [client, setClient] = useState(row?.client_gstin || clients[0] || '');
  const [members, setMembers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pending = useRef(null);

  useEffect(() => {
    if (!client) return;
    const controller = new AbortController();
    api.getCloseMembers(client, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setMembers(result.data || []);
      setError(result.error);
    });
    return () => controller.abort();
  }, [client]);
  useEffect(() => () => pending.current?.abort(), []);

  async function submit(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    const result = work
      ? await api.handoffCase(work.id, { ...values, expected_owner: work.owner_user_id }, controller.signal)
      : await api.saveClosePeriod({ ...values, client_gstin: client, filing_period: row?.filing_period || values.filing_period,
        expected_revision: row?.revision || 0 }, controller.signal);
    if (controller.signal.aborted) return;
    setBusy(false);
    if (result.error) setError(result.error);
    else saved();
  }

  return (
    <form onSubmit={submit} className="p-4 border border-ink/20 bg-paper space-y-3">
      <h2 className="section-header">{work ? 'Hand off case' : row ? 'Edit close assignment' : 'Add close period'}</h2>
      {error && <p role="alert" className="text-vermillion">{error}</p>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <label>Client GSTIN<select className={field} value={client} disabled={Boolean(row)} onChange={event => {
          setMembers([]);
          setClient(event.target.value);
        }}>{clients.map(value => <option key={value}>{value}</option>)}</select></label>
        {!work && <label>Filing period<input type="month" name="filing_period" className={field}
          defaultValue={row?.filing_period || ''} disabled={Boolean(row)} required /></label>}
        <label>Owner<select key={client + ':owner:' + members.length} className={field} name="owner_user_id"
          defaultValue={work ? '' : row?.owner_user_id || ''} required>
          <option value="">Choose owner</option>
          {members.filter(member => !work || member.user_id !== work.owner_user_id)
            .map(member => <option key={member.user_id} value={member.user_id}>{member.user_id}</option>)}
        </select></label>
        {!work && <>
          <label>CA reviewer<select key={client + ':reviewer:' + members.length} name="reviewer_user_id" className={field}
            defaultValue={row?.reviewer_user_id || ''} required>
            <option value="">Choose reviewer</option>
            {members.filter(member => member.role === 'ca')
              .map(member => <option key={member.user_id} value={member.user_id}>{member.user_id}</option>)}
          </select></label>
          <label>Due date<input type="date" name="due_date" className={field} defaultValue={row?.due_date || ''} required /></label>
        </>}
      </div>
      <label>{work ? 'Handoff note' : 'Assignment note'}<textarea required={Boolean(work)} className={field} rows={2} name="note" maxLength={1000} /></label>
      <div className="flex gap-2"><button className={button} type="submit" disabled={busy || !members.length}>Save assignment</button>
        <button className={button} type="button" onClick={close}>Cancel</button></div>
    </form>
  );
}

function PeriodCard({ period, canManage, edit, handoff }) {
  const { inputs, cases } = period;
  const [showPack, setShowPack] = useState(false);
  const [showIntake, setShowIntake] = useState(false);
  const [signed, setSigned] = useState(null);
  const [vendorFilter, setVendorFilter] = useState('');
  const vendors = Map.groupBy(cases.filter(work => work.status !== 'closed' && work.vendor_gstin),
    work => work.vendor_gstin);
  const selectedVendor = vendors.has(vendorFilter) ? vendorFilter : '';
  const visibleCases = selectedVendor ? vendors.get(selectedVendor) : cases;
  return (
    <article className="border border-ink/20 bg-paper p-4 md:p-5 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="section-header">{period.filing_period} · {period.client_gstin}</h2>
          <p className="body-secondary mt-1">Owner {period.owner_user_id || 'unassigned'} · Reviewer {period.reviewer_user_id || 'unassigned'} · Due {period.due_date || 'unset'}</p>
        </div>
        {canManage && <button type="button" className={button} onClick={edit}>Edit assignment</button>}
        <button type="button" className={button} onClick={() => setShowPack(value => !value)} aria-expanded={showPack}>
          {showPack ? 'Hide close pack' : 'Review close pack'}
        </button>
        <button type="button" className={button} onClick={() => setShowIntake(value => !value)} aria-expanded={showIntake}>
          {showIntake ? 'Hide document requests' : 'Document requests'}
        </button>
      </header>
      <div className="bg-ink-5 p-3 text-sm space-y-1">
        <p className="font-semibold">{inputs.blocker || 'Latest local inputs reconciled'}</p>
        {inputs.summary && <p>{inputs.summary.clean_matches} clean matches · {inputs.summary.mismatches} discrepancies · {inputs.summary.data_quality} data-quality flags</p>}
        <p>Period ITC at risk {inputs.summary && Number.isSafeInteger(inputs.summary.itc_at_risk_cents)
          ? rupees.format(inputs.summary.itc_at_risk_cents / 100) : 'unavailable'}</p>
        <p>Last case evidence {period.last_evidence_at ? new Date(period.last_evidence_at).toLocaleString() : 'unavailable'}</p>
        {(signed || period.latest_pack) && <p>Latest signed pack · Version {(signed || period.latest_pack).version}</p>}
        {period.source_files?.length > 0 && <ul>{period.source_files.map(file => <li key={file.id}>
          {file.kind === 'pr' ? 'Register' : 'GSTR-2B'} · {file.status.replaceAll('_', ' ')} · {file.id}
        </li>)}</ul>}
      </div>
      {showPack && <ClosePackPanel period={period} onSigned={setSigned} canManage={canManage} onAssign={edit} />}
      {showIntake && <IntakeRequestsPanel period={period} />}
      {period.carried?.length > 0 && <details className="text-sm">
        <summary className="font-semibold">Carried from an earlier period · {period.carried.length}</summary>
        <ul className="mt-2">{period.carried.map(item => <li key={item.reconciliation_id}>
          {item.case_id ? <a className="underline" href={pageHash('invoice', item.reconciliation_id)}>
            {item.invoice_number || 'Invoice case'}</a> : item.invoice_number || 'Unknown invoice'}
          {' · '}{item.from_period} · {item.owner_user_id || 'unassigned'} · {item.reason}
        </li>)}</ul>
      </details>}
      {vendors.size > 0 && <label className="block max-w-sm text-sm">
        Group open work by supplier
        <select className={field} value={selectedVendor} onChange={event => setVendorFilter(event.target.value)}>
          <option value="">All cases shown for this period</option>
          {[...vendors].map(([vendor, group]) => <option key={vendor} value={vendor}>
            {vendor} · {group.length} open {group.length === 1 ? 'case' : 'cases'} shown
          </option>)}
        </select>
      </label>}
      {visibleCases.length ? <ul className="divide-y divide-ink/10">{visibleCases.map(work => (
        <li key={work.id} className="flex flex-wrap justify-between gap-2 py-3">
          <div>
            <a href={pageHash('invoice', work.reconciliation_id)} className="font-semibold underline">
              {work.invoice_number || 'Invoice case'}
            </a>
            <p className="body-secondary">{work.blocker || labels[work.status]} · {work.owner_user_id} · {
              work.flag_type ? 'Excluded from exposure' :
                work.itc_at_risk === null ? 'Exposure unavailable' : rupees.format(work.itc_at_risk)
            }</p>
            <p className="body-secondary">
              {work.vendor_gstin || 'Supplier unavailable'} · Opened{' '}
              <time dateTime={work.created_at}>{new Date(work.created_at).toLocaleDateString()}</time>
            </p>
          </div>
          {canManage && work.status !== 'closed' && <button type="button" className={button} onClick={() => handoff(work)}>Hand off case</button>}
        </li>
      ))}</ul> : <p className="body-secondary">No cases opened for this period.</p>}
      {period.case_count > cases.length && <p className="body-secondary">Showing {cases.length} of {period.case_count} cases.</p>}
      {period.handoffs.length > 0 && <details className="text-sm">
        <summary>Recent assignments</summary>
        <ul className="space-y-1 mt-2">{period.handoffs.map((entry, index) => <li key={index}>
          {entry.actor_user_id} assigned {entry.next_owner} on {new Date(entry.changed_at).toLocaleString()}{entry.note && ' · ' + entry.note}
        </li>)}</ul>
      </details>}
    </article>
  );
}

export default function FirmCloseBoard() {
  const appData = useAppData();
  const isDemo = appData?.source === 'demo';
  const waitingForSource = Boolean(appData) && !appData.prefetchDone;
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState(null);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    if (waitingForSource || isDemo) return;
    const controller = new AbortController();
    api.getClosePeriods(offset, controller.signal).then(result => {
      if (!controller.signal.aborted) setState({ ...result, offset, revision });
    });
    return () => controller.abort();
  }, [offset, revision, waitingForSource, isDemo]);

  const current = !waitingForSource && state?.offset === offset && state.revision === revision ? state : null;
  const data = current?.data;
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-fraunces text-3xl font-bold">Firm Close Board</h1>
        <a href={pageHash('quarantine')} className={button}>Review import exceptions</a>
        {!isDemo && data?.can_manage && <button type="button" className={button} onClick={() => setEditing({})}>Add close period</button>}
      </header>
      {isDemo ? (
        <p role="status" className="body-secondary border border-ink/15 bg-paper p-4">Firm close board is not available in demo mode.</p>
      ) : <>
        {!current && <p role="status">Loading close periods…</p>}
        {current?.error && <p role="alert" className="text-vermillion">{current.error}</p>}
        {data && !data.data.length && <p className="body-secondary">No close periods on this page.</p>}
        {editing && data && <AssignmentForm clients={data.clients} editing={editing}
          key={editing.work?.id || editing.period?.id || 'new'} close={() => setEditing(null)}
          saved={() => { setEditing(null); setRevision(value => value + 1); }} />}
        {data?.data.map(period => <PeriodCard period={period} key={period.id} canManage={data.can_manage}
          edit={() => setEditing({ period })} handoff={work => setEditing({ period, work })} />)}
        {data && (offset > 0 || data.next_offset !== null) && <nav aria-label="Close board pages" className="flex gap-2">
          <button type="button" className={button} disabled={offset === 0} onClick={() => setOffset(offset - 25)}>Previous</button>
          <button type="button" className={button} disabled={data.next_offset === null} onClick={() => setOffset(data.next_offset)}>Next</button>
        </nav>}
      </>}
    </div>
  );
}
