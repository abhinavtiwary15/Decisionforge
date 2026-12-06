import { useEffect, useRef, useState } from 'react';
import { api, setAccessToken } from './api';

const sessionKey = 'decisionforge_session_token';

export default function SessionGate({ children }) {
  const [session, setSession] = useState(null);
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(() => Boolean(sessionStorage.getItem(sessionKey)));
  const request = useRef(null);

  function signOut() {
    request.current?.abort();
    setAccessToken('');
    sessionStorage.removeItem(sessionKey);
    setSession(null);
    setToken('');
    setBusy(false);
  }

  async function signIn(value) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setAccessToken(value);
    setBusy(true);
    setError('');
    const result = await api.getSession(controller.signal);
    if (controller.signal.aborted) return;
    setBusy(false);
    if (result.error) {
      signOut();
      setError(result.error);
    } else {
      sessionStorage.setItem(sessionKey, value);
      setSession(result.data);
      setToken('');
    }
  }

  useEffect(() => {
    const logout = () => {
      signOut();
      setError('Your access token expired or was rejected.');
    };
    window.addEventListener('decisionforge:unauthorized', logout);
    const saved = sessionStorage.getItem(sessionKey);
    if (saved) {
      void signIn(saved);
    } else {
      const controller = new AbortController();
      request.current = controller;
      void api.getHealth(controller.signal).then(async health => {
        if (controller.signal.aborted || health.data?.auth_mode !== 'open') return;
        const result = await api.getSession(controller.signal);
        if (controller.signal.aborted) return;
        if (!result.error && result.data?.mode === 'open') setSession(result.data);
        else if (result.error) setError(result.error);
      });
    }
    return () => {
      request.current?.abort();
      window.removeEventListener('decisionforge:unauthorized', logout);
    };
  }, []);

  if (session) return children(session, signOut);
  return <main className="min-h-screen grid place-items-center p-4">
    <form className="w-full max-w-md border border-ink/20 bg-paper p-6 space-y-4"
      onSubmit={event => { event.preventDefault(); if (!busy) void signIn(token.trim()); }}>
      <h1 className="page-title">Sign in to DecisionForge</h1>
      <label className="block">
        <span className="label-caps">Firm access token</span>
        <input className="mt-1 block w-full border border-ink/40 bg-white p-2"
          type="password" autoComplete="current-password" required value={token}
          onChange={event => setToken(event.target.value)} />
      </label>
      {error && <p role="alert" className="text-vermillion">{error}</p>}
      <button className="bg-brass text-ink px-4 py-2 font-semibold" disabled={busy || !token.trim()}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  </main>;
}
