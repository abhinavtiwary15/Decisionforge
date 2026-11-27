import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { api } from './api';

const AppDataContext = createContext(null);

export function AppDataProvider({ children }) {
  const [source, setSource] = useState(null);
  const [sourceError, setSourceError] = useState(null);
  const [clients, setClients] = useState(null);
  const [benchmark, setBenchmark] = useState(null);
  const [dataQuality, setDataQuality] = useState(null);
  const [defaultRecon, setDefaultRecon] = useState(null); // limit=25
  const [criticalRecon, setCriticalRecon] = useState(null); // CRITICAL risk, limit=5
  const [riskRecon, setRiskRecon] = useState(null); // limit=100
  const [vendorRecon, setVendorRecon] = useState(null); // limit=1000
  const [mismatchRecon, setMismatchRecon] = useState(null); // limit=20
  const [prefetchDone, setPrefetchDone] = useState(false);

  const didFetch = useRef(false);

  useEffect(() => {
    if (didFetch.current) return;
    didFetch.current = true;

    api.getHealth().then(result => {
      setSource(current => current === 'demo' || result.source === 'demo' ? 'demo' : result.error ? null : 'live');
    });

    async function prefetch() {
      console.log('[Prefetch] Starting parallel loads for all audit views...');
      const start = Date.now();

      const [
        clientsRes,
        benchmarkRes,
        dqRes,
        defaultReconRes,
        criticalReconRes,
        riskReconRes,
        vendorReconRes,
        mismatchReconRes
      ] = await Promise.allSettled([
        api.getClients(),
        api.getBenchmark(),
        api.getDataQuality(),
        api.getReconciliation({ limit: 25, offset: 0 }),
        api.getReconciliation({ risk_label: 'CRITICAL', limit: 5, offset: 0 }),
        api.getReconciliation({ limit: 100, offset: 0 }),
        api.getReconciliation({ limit: 1000, offset: 0 }),
        api.getReconciliation({ limit: 20, offset: 0, exclude_clean: true })
      ]);

      if (clientsRes.value?.source === 'demo') setSource('demo');
      if (clientsRes.status !== 'fulfilled' || clientsRes.value.error) {
        setSourceError(clientsRes.value?.error || 'Client data is unavailable.');
      }
      if (clientsRes.status === 'fulfilled' && !clientsRes.value.error) setClients(clientsRes.value.data);
      if (benchmarkRes.status === 'fulfilled' && !benchmarkRes.value.error) setBenchmark(benchmarkRes.value.data);
      if (dqRes.status === 'fulfilled' && !dqRes.value.error) setDataQuality(dqRes.value.data);
      if (defaultReconRes.status === 'fulfilled' && !defaultReconRes.value.error) setDefaultRecon(defaultReconRes.value.data);
      if (criticalReconRes.status === 'fulfilled' && !criticalReconRes.value.error) setCriticalRecon(criticalReconRes.value.data);
      if (riskReconRes.status === 'fulfilled' && !riskReconRes.value.error) setRiskRecon(riskReconRes.value.data);
      if (vendorReconRes.status === 'fulfilled' && !vendorReconRes.value.error) setVendorRecon(vendorReconRes.value.data);
      if (mismatchReconRes.status === 'fulfilled' && !mismatchReconRes.value.error) setMismatchRecon(mismatchReconRes.value.data);

      setPrefetchDone(true);
      console.log(`[Prefetch] Completed successfully in ${Date.now() - start}ms.`);
    }

    prefetch();
  }, []);

  const [profile, setProfileState] = useState(() => {
    const saved = localStorage.getItem('decisionforge_preparer_profile');
    if (saved) {
      try {
        const profile = JSON.parse(saved);
        if (typeof profile?.name === 'string') return profile;
      } catch {
        // Start with an empty profile if storage is invalid.
      }
    }
    return { name: '', role: '', firm: '', license: '', email: '' };
  });

  const updateProfile = (newProfile) => {
    setProfileState(newProfile);
    localStorage.setItem('decisionforge_preparer_profile', JSON.stringify(newProfile));
  };

  return (
    <AppDataContext.Provider value={{
      source,
      sourceError,
      clients,
      setClients,
      benchmark,
      dataQuality,
      defaultRecon,
      criticalRecon,
      riskRecon,
      vendorRecon,
      mismatchRecon,
      prefetchDone,
      profile,
      updateProfile
    }}>
      {children}
    </AppDataContext.Provider>
  );
}

export function useAppData() {
  return useContext(AppDataContext);
}

