import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, HashRouter } from 'react-router-dom'
import { ClerkProvider } from '@clerk/clerk-react'
import { App } from './App'
import { CLERK_KEY, LIVE } from './lib/backend'
import { ToastProvider } from './ui'
import './styles.css'

// Hosted demos (an artifact, a file server) cannot rewrite paths to index.html,
// so they route on the hash instead: build with VITE_HASH_ROUTER=1.
const Router = import.meta.env.VITE_HASH_ROUTER ? HashRouter : BrowserRouter
const tree = <Router><ToastProvider><App /></ToastProvider></Router>

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {LIVE ? <ClerkProvider publishableKey={CLERK_KEY as string} afterSignOutUrl="/">{tree}</ClerkProvider> : tree}
  </StrictMode>,
)
