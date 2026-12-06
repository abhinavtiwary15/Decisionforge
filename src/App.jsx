import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { pageHash, parseRoute } from './routes.mjs';
import { useAppData } from './AppDataContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import Sidebar from './components/Sidebar';
import SettingsPanel from './components/SettingsPanel';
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
    const sync = () => { setRoute(parseRoute(window.location.hash)); setMobileMenuOpen(false); };
    window.addEventListener('hashchange', sync);
    if (!window.location.hash) window.history.replaceState(null, '', pageHash('dashboard'));
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const handleNavChange = (pageId) => {
    window.location.hash = pageHash(pageId, selectedInvoice.current?.reconciliation_id || route.id);
    if (pageId !== 'invoice') setDefaultDraftType(null);
    setMobileMenuOpen(false);
  };

  const renderPage = () => {
    switch (currentPage) {
      case 'dashboard':
        return <DashboardOverview setCurrentPage={handleNavChange} setSelectedInvoice={setSelectedInvoice} />;
      case 'close':
        return <FirmCloseBoard />;
      case 'quarantine':
        return <ImportExceptions />;
      case 'risk':
        return <RiskAnalysis setCurrentPage={handleNavChange} setSelectedInvoice={setSelectedInvoice} />;
      case 'ledger':
        return <ReconciliationLedger setCurrentPage={handleNavChange} setSelectedInvoice={setSelectedInvoice} />;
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
    <div className="min-h-screen text-ink antialiased flex flex-col md:flex-row" style={{ backgroundColor: '#FAF8F5' }}>
      {/* Mobile Top Header Bar (< 768px) */}
      <div className="md:hidden flex items-center justify-between p-4 border-b border-ink border-opacity-15 sticky top-0 z-30" style={{ backgroundColor: '#1B1811', color: '#F3EEE2' }}>
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 flex items-center justify-center shrink-0" style={{ backgroundColor: '#A9781E', borderRadius: '2px' }}>
            <span className="material-symbols-outlined text-base text-paper">account_balance</span>
          </div>
          <div>
            <h2 className="font-fraunces text-base font-bold leading-none text-paper">DecisionForge</h2>
            <p className="font-sans text-[10px] text-paper opacity-60">Audit Ledger Portal</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {/* Settings gear on mobile header */}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="p-1.5 text-paper opacity-60 hover:opacity-100 focus:outline-none flex items-center"
            aria-label="Open Settings"
          >
            <span className="material-symbols-outlined text-xl">settings</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(prev => !prev)}
            className="p-1.5 text-paper hover:text-brass focus:outline-none flex items-center"
            aria-label="Toggle Navigation Menu"
          >
            <span className="material-symbols-outlined text-2xl">{mobileMenuOpen ? 'close' : 'menu'}</span>
          </button>
        </div>
      </div>

      <Sidebar
        currentPage={currentPage}
        canOpenInvoice={Boolean(route.id || selectedInvoice.current?.reconciliation_id)}
        setCurrentPage={handleNavChange}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSignOut={signOut}
        showSignOut={session.mode !== 'open'}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main className="flex-1 min-w-0 p-4 md:p-8 md:ml-64 min-h-screen w-full max-w-full overflow-x-hidden">
        {session.mode === 'open' && (
          <div role="status" aria-label="Open demo banner" className="mb-4 flex flex-wrap items-center justify-between gap-3 border border-ink/20 bg-paper px-4 py-2 text-sm">
            <span className="font-medium text-ink">
              {session.demo_banner || 'Public demo. Synthetic data only. Do not upload real client records.'}
            </span>
            <button
              type="button"
              onClick={handleResetDemo}
              disabled={resetBusy}
              className="border border-ink/40 px-3 py-1 text-xs font-semibold btn-outline-hover disabled:opacity-50"
            >
              {resetBusy ? 'Resetting…' : 'Reset demo'}
            </button>
          </div>
        )}
        {resetError && (
          <p role="alert" className="mb-4 border border-vermillion bg-paper p-3 text-vermillion">{resetError}</p>
        )}
        {session.agent_sandbox && <AgentSandbox state={sandbox} onState={updateSandbox} />}
        {source === 'demo' && (
          <p role="status" className="mb-4 border border-brass bg-paper p-3 font-bold">DEMO DATA · Exports are disabled.</p>
        )}
        {sourceError && (
          <p role="alert" className="mb-4 border border-vermillion bg-paper p-3 text-vermillion">Live data unavailable. {sourceError}</p>
        )}
        {/* Per-page error boundary: each page gets its own boundary so a
            crash in one page doesn't take down the sidebar or other pages. */}
        <ErrorBoundary key={(route.id || currentPage) + ':' + sandboxRevision}>
          {renderPage()}
        </ErrorBoundary>
      </main>

      {/* Global Settings slide-over panel */}
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
