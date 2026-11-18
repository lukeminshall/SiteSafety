import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ClerkProvider } from '@clerk/clerk-react'
import { App } from './App'
import { CLERK_KEY, LIVE } from './lib/backend'
import { ToastProvider } from './ui'
import './styles.css'

const tree = <BrowserRouter><ToastProvider><App /></ToastProvider></BrowserRouter>

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {LIVE ? <ClerkProvider publishableKey={CLERK_KEY as string} afterSignOutUrl="/">{tree}</ClerkProvider> : tree}
  </StrictMode>,
)
