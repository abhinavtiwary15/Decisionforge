const button = 'border border-ink/40 px-3 py-2 font-semibold btn-outline-hover disabled:opacity-50';
const policy = { standard: 'Standard investigation', internal_review: 'Internal preparer review', escalate: 'Escalate to the CA' };

function Entry({ kind, scope, entry, canEdit, busy, save }) {
  if (!scope) return null;
  const label = kind === 'contact' ? 'Supplier contact' : 'Investigation playbook';
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">{label} · {scope}</h3>
      {entry ? <p>{entry.active ? (policy[entry.value] || entry.value) : 'Retired'} · Revision {entry.revision} ·
        Approved by {entry.approved_by} · {entry.source}</p> : <p>No approval recorded.</p>}
      {canEdit && <form key={entry?.revision ?? 0} className="space-y-2" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget, event.nativeEvent.submitter);
        save({ kind, value: data.get('value'), source: data.get('source'), active: data.get('action') !== 'retire',
          expected_revision: entry?.revision ?? 0 });
      }}>
        {kind === 'contact' ? <label className="block">Supplier email<input type="email" name="value" maxLength={254}
          defaultValue={entry?.active ? entry.value : ''} required className="block border p-2 w-full" /></label> :
          <label className="block">Preferred next action<select name="value" defaultValue={entry?.value || 'standard'}
            className="block border p-2">{Object.entries(policy).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>}
        <label className="block">Approval source or reason<input name="source" required maxLength={500} className="block border p-2 w-full" /></label>
        <div className="flex gap-2">
          <button type="submit" name="action" value="approve" disabled={busy} className={button}>Approve {kind}</button>
          {Boolean(entry?.active) && <button type="submit" name="action" value="retire" disabled={busy} className={button}>Retire {kind}</button>}
        </div>
      </form>}
    </section>
  );
}

export default function FirmMemoryPanel({ memory, canEdit, busy, save }) {
  if (!memory?.vendor_gstin && !memory?.mismatch_type) return null;
  return (
    <details className="mt-4 border border-ink/20 p-3 text-sm">
      <summary className="font-semibold">Firm memory for this client</summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <Entry kind="contact" scope={memory.vendor_gstin} entry={memory.contact} canEdit={canEdit} busy={busy} save={save} />
        <Entry kind="playbook" scope={memory.mismatch_type} entry={memory.playbook} canEdit={canEdit} busy={busy} save={save} />
      </div>
    </details>
  );
}
