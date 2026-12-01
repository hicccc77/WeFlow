import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App } from './App'
import { initializeAppearance } from './appearance'
import './styles.css'
import './components/workspace/shared-panels.css'
import './components/ui/motion.css'
import { installUiMotion } from './components/ui/motion-runtime'
import { ApplicationErrorBoundary } from './components/ApplicationErrorBoundary'
import { installRuntimeDiagnostics } from './runtime-diagnostics'
import { DiagnosticFeedbackCenter } from './components/DiagnosticFeedbackCenter'

const disposeDiagnostics=installRuntimeDiagnostics()
if(import.meta.hot)import.meta.hot.dispose(disposeDiagnostics)
initializeAppearance()
const disposeMotion = installUiMotion(document)
if (import.meta.hot) import.meta.hot.dispose(disposeMotion)
const queryClient = new QueryClient()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ApplicationErrorBoundary><App /></ApplicationErrorBoundary>
      <DiagnosticFeedbackCenter/>
    </QueryClientProvider>
  </React.StrictMode>
)
