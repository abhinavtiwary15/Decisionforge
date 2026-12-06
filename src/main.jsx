import React from 'react'
import ReactDOM from 'react-dom/client'
import RootRoute from './RootRoute.jsx'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import '@fontsource/ibm-plex-mono/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-400-italic.css'
import './index.css'
import './theme.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RootRoute />
  </React.StrictMode>,
)
