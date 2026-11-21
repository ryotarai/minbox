import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { registerServiceWorker } from './lib/push'
import { AppErrorBoundary, TestCrashProbe } from './components/CrashScreen'
import { crashInfo, installGlobalCrashHandlers, reportCrash, showStaticCrash, watchEmptyRoot } from './lib/crash'

installGlobalCrashHandlers()

const el = document.getElementById('root')!
try {
  createRoot(el, {
    // An error no boundary caught (one in the crash screen itself): React has unmounted the root, so
    // the static screen stands in.
    onUncaughtError: (err, info) => {
      const c = crashInfo('uncaught', err, info.componentStack ?? '')
      reportCrash(c)
      showStaticCrash(c)
    },
  }).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
        <TestCrashProbe />
      </AppErrorBoundary>
    </StrictMode>,
  )
  watchEmptyRoot(el)
} catch (err) {
  const c = crashInfo('boot', err)
  reportCrash(c)
  showStaticCrash(c)
}
;(window as unknown as { __minboxBooted?: boolean }).__minboxBooted = true

// The service worker shows push notifications (it caches nothing); HTTPS or localhost only.
void registerServiceWorker()
