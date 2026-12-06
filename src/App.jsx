import './workspace.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { pageHash, parseRoute } from './routes.mjs';
import { useAppData } from './AppDataContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import AppShell from './components/AppShell';
import DashboardOverview from './pages/DashboardOverview';
import RiskAnalysis from './pages/RiskAnalysis';
import InvoiceDetail from './pages/InvoiceDetail';
import ReconciliationLedger from './pages/ReconciliationLedger';
import MismatchDetection from './pages/MismatchDetection';
import VendorManagement from './pages/VendorManagement';
import ReportsAnalytics from './pages/ReportsAnalytics';
import PurchaseRegisterUpload from './pages/PurchaseRegisterUpload';
import FirmCloseBoard from './pages/FirmCloseBoard';
import ImportExceptions from './pages/ImportExceptions';
import AgentSandbox from './components/AgentSandbox';

export default function App({ signOut }) {
  const { source, sourceError, session } = useAppData();
  const [sandbox, setSandbox] = useState(null);
  const [sandboxRevision, setSandboxRevision] = useState(0);
  const updateSandbox = useCallback((next, refresh) => {
    setSandbox(next);
    if (refresh) setSandboxRevision(value => value + 1);
  }, []);
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  const currentPage = route.page;
  const selectedInvoice = useRef(null);
  const setSelectedInvoice = row => { selectedInvoice.current = row; };
  // Signals InvoiceDetail to auto-open a draft type when navigating from Mismatch page
  const [defaultDraftType, setDefaultDraftType] = useState(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState('');

  async function handleResetDemo() {
    if (resetBusy) return;
    setResetBusy(true);
    setResetError('');
    const result = await api.resetDemo();
    if (result.error) {
      setResetError(result.error);
      setResetBusy(false);
      return;
    }
    window.location.reload();
  }

  useEffect(() => {
    const sync = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', sync);
    if (!window.location.hash) window.history.replaceState(null, '', pageHash('dashboard'));
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const handleNavChange = (pageId) => {
    window.location.hash = pageHash(pageId, selectedInvoice.current?.reconciliation_id || route.id);
    if (pageId !== 'invoice') setDefaultDraftType(null);
  };

  const renderPage = () => {
    switch (currentPage) {
      case 'dashboard':
        return <DashboardOverview setCurrentPage={handleNavChange} setSelectedInvoice={setSelectedInvoice} />;
      case 'close':
      case 'close-pack':
        return <FirmCloseBoard packsOnly={currentPage === 'close-pack'} />;
      case 'quarantine':
        return <ImportExceptions />;
      case 'risk':
        return <RiskAnalysis setCurrentPage={handleNavChange} setSelectedInvoice={setSelectedInvoice} />;
      case 'ledger':
        return <ReconciliationLedger key={route.ledgerVendor || 'ledger'} initialSearch={route.ledgerVendor} setCurrentPage={handleNavChange} setSelectedInvoice={setSelectedInvoice} />;
      case 'mismatch':
        return <MismatchDetection setCurrentPage={handleNavChange} setSelectedInvoice={setSelectedInvoice} setDefaultDraftType={setDefaultDraftType} />;
      case 'vendor':
        return <VendorManagement />;
      case 'invoice':
        return <InvoiceDetail reconciliationId={route.id} setCurrentPage={handleNavChange} defaultDraftType={defaultDraftType}
          onDraftTypeConsumed={() => setDefaultDraftType(null)} sandbox={sandbox} />;
      case 'reports':
        return <ReportsAnalytics />;
      case 'upload':
        return <PurchaseRegisterUpload key={route.intakeId || 'upload'} setCurrentPage={handleNavChange}
          intakeClient={route.intakeClient} intakeId={route.intakeId} />;
      default:
        return <DashboardOverview setCurrentPage={handleNavChange} setSelectedInvoice={setSelectedInvoice} />;
    }
  };

  return (
    <AppShell currentPage={currentPage} canOpenInvoice={Boolean(route.id || selectedInvoice.current?.reconciliation_id)}
      onNavigate={handleNavChange} signOut={signOut}>
      {session.mode === 'open' && (
        <div role="status" aria-label="Open demo banner" className="df-notice flex flex-wrap items-center justify-between gap-3" data-tone="warning">
          <span>{session.demo_banner || 'Public demo. Synthetic data only. Do not upload real client records.'}</span>
          {session.imports_enabled !== false && (
            <button type="button" className="df-button df-button-secondary" onClick={handleResetDemo} disabled={resetBusy}>
              {resetBusy ? 'Resetting…' : 'Reset demo'}
            </button>
          )}
        </div>
      )}
      {resetError && <p role="alert" className="df-notice" data-tone="error">{resetError}</p>}
      {session.agent_sandbox && <AgentSandbox state={sandbox} onState={updateSandbox} />}
      {source === 'demo' && (
        <p role="status" className="df-notice" data-tone="warning">
          <strong>DEMO DATA</strong> <span>Exports are disabled.</span>
        </p>
      )}
      {sourceError && (
        <p role="alert" className="df-notice" data-tone="error">
          <strong>Live data unavailable.</strong> {sourceError}
        </p>
      )}
      <ErrorBoundary key={(route.id || currentPage) + ':' + sandboxRevision}>
        {renderPage()}
      </ErrorBoundary>
    </AppShell>
  );
}
