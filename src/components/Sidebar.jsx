import { useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, BookOpen, Building2, ChevronRight, ClipboardList, Files, Globe,
  Landmark, ListChecks, X,
} from 'lucide-react';
import { documentationPath, workspaceRoutes } from '../routes.mjs';

const groups = [
  { id: 'firm', label: 'Firm overview', Icon: ClipboardList },
  { id: 'review', label: 'Reconciliation', Icon: Landmark },
  { id: 'vendors', label: 'Vendors & evidence', Icon: Building2 },
  { id: 'imports', label: 'Imports & reporting', Icon: Files },
];

export function workspacePageTitle(page) {
  return workspaceRoutes.find(route => route.id === page)?.label || 'Workspace';
}

function Destinations({ group, currentPage, canOpenInvoice, onNavigate }) {
  return <ul>{workspaceRoutes.filter(route => route.group === group).map(({ id, label }) => {
    const disabled = id === 'invoice' && !canOpenInvoice;
    return <li key={id}><button className="df-nav-item" type="button" disabled={disabled}
      title={disabled ? 'Open an invoice from the ledger first' : undefined}
      aria-current={currentPage === id ? 'page' : undefined} onClick={() => onNavigate(id)}>
      <span>{label}</span><ChevronRight size={14} aria-hidden="true" />
    </button></li>;
  })}</ul>;
}

function ReviewAction({ onNavigate }) {
  return <button type="button" className="df-sidebar-action" onClick={() => onNavigate('mismatch')}>
    Run Mismatch Review <ArrowRight size={16} aria-hidden="true" />
  </button>;
}

export function WorkspaceDrawerLinks(props) {
  return <nav className="df-sidebar" aria-label="Workspace">
    <ReviewAction onNavigate={props.onNavigate} />
    {groups.map(group => <div className="df-sidebar-group" key={group.id}>
      <h3 className="df-caption">{group.label}</h3>
      <Destinations group={group.id} {...props} />
    </div>)}
    <div className="df-drawer-links">
      <a href={documentationPath()}><BookOpen size={17} aria-hidden="true" /> Help & Documentation</a>
      <a href="/"><ArrowLeft size={17} aria-hidden="true" /> Back to Website</a>
    </div>
  </nav>;
}

export default function Sidebar(props) {
  const [open, setOpen] = useState(null);
  const [intent, setIntent] = useState(null);
  const triggers = useRef(new Map());
  const active = workspaceRoutes.find(route => route.id === props.currentPage)?.group;
  const group = groups.find(item => item.id === open);

  function collapse() {
    triggers.current.get(open)?.focus();
    setOpen(null);
  }

  function toggle(id, fromKeyboard) {
    setOpen(open === id ? null : id);
    setIntent(null);
    if (open !== id && fromKeyboard) requestAnimationFrame(() => {
      document.querySelector('#workspace-category .df-nav-item:not(:disabled)')?.focus({ preventScroll: true });
    });
  }

  return <nav className="df-dock" aria-label="Workspace" data-expanded={Boolean(group)} onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      collapse();
    }
  }}>
    <div className="df-dock-rail">
      <div className="df-dock-categories">
        {groups.map(({ id, label, Icon }) => <div className="df-dock-control" key={id}>
          <button type="button" className="df-dock-button" aria-label={label} aria-expanded={open === id}
            aria-controls="workspace-category" data-current={active === id}
            ref={element => { if (element) triggers.current.set(id, element); else triggers.current.delete(id); }}
            onMouseEnter={() => setIntent(id)} onMouseLeave={() => setIntent(null)}
            onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setIntent(id); }}
            onBlur={() => setIntent(null)} onClick={event => toggle(id, event.detail === 0)}>
            <Icon size={21} strokeWidth={1.65} aria-hidden="true" />
          </button>
          <span className="df-dock-tooltip" aria-hidden="true" data-shown={intent === id && open !== id}>{label}</span>
        </div>)}
      </div>
      <div className="df-dock-control df-dock-review">
        <button type="button" className="df-dock-button" aria-label="Run Mismatch Review"
          onClick={() => { setOpen(null); props.onNavigate('mismatch'); }}><ListChecks size={21} strokeWidth={1.65} aria-hidden="true" /></button>
        <span className="df-dock-tooltip" aria-hidden="true">Run Mismatch Review</span>
      </div>
      <div className="df-dock-footer">
        <div className="df-dock-control"><a className="df-dock-button" href={documentationPath()} aria-label="Help & Documentation">
          <BookOpen size={20} strokeWidth={1.65} aria-hidden="true" /></a>
          <span className="df-dock-tooltip" aria-hidden="true">Help & Documentation</span></div>
        <div className="df-dock-control"><a className="df-dock-button" href="/" aria-label="Back to Website">
          <Globe size={20} strokeWidth={1.65} aria-hidden="true" /></a>
          <span className="df-dock-tooltip" aria-hidden="true">Back to Website</span></div>
      </div>
    </div>
    <div id="workspace-category" className="df-dock-panel" inert={!group}>
      {group && <section className="df-dock-panel-content" key={group.id} aria-label={group.label}>
        <header><h2>{group.label}</h2>
          <button type="button" className="df-icon-button" aria-label="Collapse navigation panel" onClick={collapse}><X size={18} aria-hidden="true" /></button>
        </header>
        <Destinations group={group.id} {...props} />
        {group.id === 'review' && <ReviewAction onNavigate={props.onNavigate} />}
      </section>}
    </div>
  </nav>;
}
