import { lazy, Suspense, useSyncExternalStore } from 'react';
import { parseEntryRoute } from './routes.mjs';
import { brand } from './brand.mjs';

const LandingPage = lazy(() => import('./landing/LandingPage.jsx'));
const StaffWorkspace = lazy(() => import('./StaffWorkspace.jsx'));
const ClientIntake = lazy(() => import('./pages/ClientIntake.jsx'));
const Documentation = lazy(() => import('./documentation/Documentation.jsx'));

function subscribeToLocation(update) {
  window.addEventListener('hashchange', update);
  window.addEventListener('popstate', update);
  return () => {
    window.removeEventListener('hashchange', update);
    window.removeEventListener('popstate', update);
  };
}

function getLocation() {
  return window.location.href;
}

export default function RootRoute() {
  const location = new URL(useSyncExternalStore(subscribeToLocation, getLocation));
  const route = parseEntryRoute(location.pathname, location.hash);

  if (route.surface === 'invalid-intake') {
    return <main className="mx-auto max-w-2xl space-y-4 p-5 md:p-10">
      <p className="text-sm font-semibold">{brand.name}</p>
      <h1 className="page-title">Invalid upload link</h1>
      <p role="alert">Ask your firm to send you a new upload link.</p>
    </main>;
  }

  return <Suspense fallback={<main className="df-bootstrap p-5"><p role="status">Loading {brand.name}…</p></main>}>
    {route.surface === 'intake' ? <ClientIntake key={route.token} token={route.token} />
      : route.surface === 'staff' ? <StaffWorkspace />
      : route.surface === 'documentation' ? <Documentation current={route.guide} hash={location.hash} />
      : <LandingPage />}
  </Suspense>;
}
