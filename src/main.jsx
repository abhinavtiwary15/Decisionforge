import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import SessionGate from './SessionGate.jsx'
import './index.css'
import { AppDataProvider } from './AppDataContext.jsx'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <SessionGate>
      {(session, signOut) => (
        <AppDataProvider key={session.tenant} session={session}>
          <App signOut={signOut} />
        </AppDataProvider>
      )}
    </SessionGate>
  </React.StrictMode>,
)
