import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAppData } from '../AppDataContext';
import { pageHash } from '../routes.mjs';

const button = 'border border-ink/40 px-3 py-2 text-sm font-semibold btn-outline-hover disabled:opacity-50';

export default function ImportExceptions() {
  const appData = useAppData();
  const isDemo = appData?.source === 'demo';
  const waitingForSource = Boolean(appData) && !appData.prefetchDone;
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (waitingForSource || isDemo) return;
    const controller = new AbortController();
    api.getImportExceptions(offset, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ ...value, offset });
    });
    return () => controller.abort();
  }, [offset, waitingForSource, isDemo]);

  const current = !waitingForSource && result?.offset === offset ? result : null;
  return <div className="space-y-4">
    <header className="flex items-center justify-between gap-4">
      <h1 className="page-title">Import exceptions</h1>
      <a href={pageHash('close')} className={button}>Back to close board</a>
    </header>
    {isDemo ? (
      <p role="status" className="body-secondary border border-ink/15 bg-paper p-4">Import exceptions are not available in demo mode.</p>
    ) : <>
      {!current && <p role="status">Loading import exceptions…</p>}
      {current?.error && <p role="alert" className="text-vermillion">{current.error}</p>}
      {current?.data && <>
        {!current.data.data.length && <p>No import exceptions on this page.</p>}
        <ul className="space-y-2">{current.data.data.map(item => <li key={item.import_id} className="border border-ink/20 bg-paper p-3">
          <h2 className="font-semibold">{item.kind === 'pr' ? 'Purchase register' : 'GSTR-2B'} · {item.status}</h2>
          <p>{item.client_gstin} · {item.filing_period || 'Unknown filing period'}</p>
          <p>{item.error || item.first_issue || 'See the import receipt for the checks and totals.'}</p>
          <a className="underline" href={`#/upload/${item.client_gstin}/${item.import_id}`}>Review import receipt</a>
        </li>)}</ul>
        {(offset > 0 || current.data.next_offset !== null) && <nav aria-label="Import exception pages" className="flex gap-2">
          <button className={button} type="button" disabled={!offset} onClick={() => setOffset(offset - 25)}>Previous</button>
          <button className={button} type="button" disabled={current.data.next_offset === null}
            onClick={() => setOffset(current.data.next_offset)}>Next</button>
        </nav>}
      </>}
    </>}
  </div>;
}
