// What the app does when it breaks: instead of a blank (black) page, a screen with Reload.
//
// A render error inside React reaches AppErrorBoundary (components/CrashScreen.tsx). Errors outside
// render (window 'error', 'unhandledrejection') do not take the page down by themselves, so they are
// only reported, except a failed chunk load after a redeploy: the open page's content-hashed files are
// gone, so the app shows the same screen (Reload loads the new build). When React itself cannot show
// anything (it failed to boot, or unmounted the root), a static screen is drawn outside React.
// Each error is also sent to the server's log (POST /api/v3/client-errors) for diagnosis.

export type CrashKind = 'render' | 'chunk' | 'boot' | 'error' | 'rejection' | 'uncaught'

export interface CrashInfo {
  kind: CrashKind
  message: string
  stack: string
  componentStack: string
}

/** A dynamic import that failed: the page's build was replaced (or the network dropped it). */
export function isChunkLoadError(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | null
  const msg = String(e?.message ?? err ?? '')
  return (
    e?.name === 'ChunkLoadError' ||
    /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w-]+ failed|Unable to preload CSS/i.test(msg)
  )
}

export function crashInfo(kind: CrashKind, err: unknown, componentStack = ''): CrashInfo {
  const e = err as { message?: string; stack?: string; name?: string } | null
  const message = e && typeof e === 'object' && 'message' in e ? `${e.name && e.name !== 'Error' ? e.name + ': ' : ''}${e.message}` : String(err)
  return { kind, message: message || 'Unknown error', stack: String(e?.stack ?? ''), componentStack: componentStack.trim() }
}

/** The build the page runs: the main script's content-hashed file name. */
export function buildId(): string {
  const src = (document.querySelector('script[type="module"][src]') as HTMLScriptElement | null)?.src ?? ''
  return src.split('/').pop() ?? ''
}

/** The text "Copy error details" puts on the clipboard. */
export function crashDetails(c: CrashInfo): string {
  return [
    `minbox client error (${c.kind})`,
    `Message: ${c.message}`,
    `Build: ${buildId() || 'dev'}`,
    `URL: ${location.pathname}${location.hash}`,
    `Time: ${new Date().toISOString()}`,
    `User agent: ${navigator.userAgent}`,
    '',
    'Stack:',
    c.stack || '(none)',
    '',
    'Component stack:',
    c.componentStack || '(none)',
  ].join('\n')
}

let reported = 0
const MAX_REPORTS = 8 // per page load: a render loop must not flood the server

/** Sends an error to the server's log. Never throws. */
export function reportCrash(c: CrashInfo) {
  if (reported >= MAX_REPORTS) return
  reported++
  try {
    void fetch('/api/v3/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      keepalive: true,
      body: JSON.stringify({
        kind: c.kind,
        message: c.message.slice(0, 1000),
        stack: c.stack.slice(0, 4000),
        component_stack: c.componentStack.slice(0, 2000),
        build: buildId(),
        route: (location.hash || '').slice(0, 300),
      }),
    }).catch(() => {})
  } catch {
    /* nothing to do */
  }
}

// A failed chunk load reloads the page once by itself (the new build is there); a second failure
// within a minute shows the screen instead, so a broken build or a dead network cannot loop.
const AUTO_RELOAD_KEY = 'minbox:crash-reload'
export function autoReloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(AUTO_RELOAD_KEY) || 0)
    if (Date.now() - last < 60_000) return false
    sessionStorage.setItem(AUTO_RELOAD_KEY, String(Date.now()))
  } catch {
    return false
  }
  location.reload()
  return true
}

// The boundary listens for crashes from outside render; with no boundary mounted the static screen
// is drawn instead.
type Listener = (c: CrashInfo) => void
let listener: Listener | null = null
export function onCrash(l: Listener | null) {
  listener = l
}

/** Shows the crash screen for an error outside React's render. */
export function showCrash(c: CrashInfo) {
  if (listener) listener(c)
  else showStaticCrash(c)
}

/** The crash screen without React: plain DOM in #root-fallback, over whatever is (not) there. */
export function showStaticCrash(c: CrashInfo) {
  if (document.getElementById('root-fallback')) return
  const box = document.createElement('div')
  box.id = 'root-fallback'
  box.setAttribute('role', 'alert')
  box.setAttribute('data-testid', 'crash-screen')
  box.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;' +
    'padding:max(24px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));' +
    'background:var(--mb-bg,#0b0b0d);color:var(--mb-fg,#ededf0);font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;text-align:center'
  const title = document.createElement('strong')
  title.textContent = c.kind === 'chunk' ? 'minbox was updated' : 'Something went wrong'
  title.style.cssText = 'font-size:17px'
  const msg = document.createElement('span')
  msg.textContent = c.kind === 'chunk' ? 'Reload to get the new version.' : c.message
  msg.style.cssText = 'max-width:520px;font-size:13px;color:var(--mb-muted,#a6a6b0);overflow-wrap:anywhere'
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = 'Reload'
  btn.setAttribute('data-testid', 'crash-reload')
  btn.style.cssText = 'height:44px;min-width:160px;padding:0 20px;border:0;border-radius:8px;background:var(--mb-accent,#f2b14a);color:var(--mb-onaccent,#1a1204);font-size:15px;font-weight:650'
  btn.onclick = () => location.reload()
  box.append(title, msg, btn)
  document.body.appendChild(box)
}

/**
 * Window-level handlers. An error outside render is reported but leaves the page as it is; a failed
 * chunk load shows the crash screen (the app is stale and its next lazy part would fail too).
 */
export function installGlobalCrashHandlers() {
  const handle = (kind: CrashKind, err: unknown) => {
    if (isChunkLoadError(err)) {
      const c = crashInfo('chunk', err)
      reportCrash(c)
      showCrash(c)
      return
    }
    // Browser noise that says nothing about the app.
    const msg = String((err as Error | null)?.message ?? err ?? '')
    if (/ResizeObserver loop|^Script error\.?$/.test(msg)) return
    reportCrash(crashInfo(kind, err))
  }
  window.addEventListener('error', (e) => handle('error', e.error ?? e.message))
  window.addEventListener('unhandledrejection', (e) => handle('rejection', e.reason))
}

/**
 * The page must never stay empty: once the app has drawn something, an empty #root (React unmounted
 * it after an error it could not show) gets the static screen. Also checked a while after boot (the
 * app never drew anything) and when the page comes back from the back/forward cache.
 */
export function watchEmptyRoot(root: HTMLElement) {
  let drawn = root.childElementCount > 0
  const empty = () => {
    if (root.childElementCount > 0 || document.getElementById('root-fallback')) return
    const c = crashInfo('uncaught', new Error('The app stopped rendering (empty page)'))
    reportCrash(c)
    showStaticCrash(c)
  }
  new MutationObserver(() => {
    if (root.childElementCount > 0) drawn = true
    else if (drawn) empty()
  }).observe(root, { childList: true })
  setTimeout(empty, 10_000)
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && drawn) empty()
  })
}
