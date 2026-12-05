import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import ClientIntake from './pages/ClientIntake.jsx'
import SessionGate from './SessionGate.jsx'
import './index.css'
import { AppDataProvider } from './AppDataContext.jsx'

const intakeToken = /^#\/intake\/([a-zA-Z0-9_-]{43})$/.exec(window.location.hash)?.[1]

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {intakeToken ? <ClientIntake token={intakeToken} /> : <SessionGate>
      {(session, signOut) => (
        <AppDataProvider key={session.tenant} session={session}>
          <App signOut={signOut} />
        </AppDataProvider>
      )}
    </SessionGate>}
  </React.StrictMode>,
)
