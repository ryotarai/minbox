// Reloading the app. The installed home-screen app (display: standalone) has no browser chrome, so no
// reload button and, on iOS, no pull-to-refresh: the app offers its own. Settings › General (App),
// Quick actions' "Reload minbox", the phone's ⋯ menu (installed app only), a pull down at the top of
// the phone's home (the sidebar), Agents and Search (installed app only), and a toast when the server runs a newer
// build than the page.
import { useEffect, type RefObject } from 'react'
import { isStandalone } from './push'
import { buildId } from './crash'

export { isStandalone }

export function reloadApp() {
  location.reload()
}

// ---- pull to refresh ----

const PULL_PX = 70 // how far down the finger goes before letting go reloads
const MAX_PX = 110

/** The element and every scrolling ancestor up to the page are scrolled to their top. */
function atTop(el: Element | null): boolean {
  for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
    if (n.scrollTop > 0) return false
  }
  return (document.scrollingElement?.scrollTop ?? 0) <= 0 && window.scrollY <= 0
}

/** Where a drag never starts a pull: text boxes, terminals, menus and dialogs. */
function excluded(t: Element | null): boolean {
  return !!t?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .xterm, [role="dialog"], [role="menu"]')
}

/** Nothing else is going on: no text selected, no menu (a long press's) or dialog open. */
function idle(): boolean {
  return (window.getSelection()?.isCollapsed ?? true) && !document.querySelector('[role="menu"], [role="dialog"]')
}

let indicator: HTMLDivElement | null = null
function showIndicator(dy: number) {
  if (!indicator) {
    indicator = document.createElement('div')
    indicator.dataset.testid = 'pull-refresh'
    indicator.setAttribute('aria-hidden', 'true')
    Object.assign(indicator.style, {
      position: 'fixed',
      left: '50%',
      top: 'calc(env(safe-area-inset-top) + 6px)',
      zIndex: '1000',
      padding: '4px 12px',
      borderRadius: '999px',
      fontSize: '12px',
      fontWeight: '600',
      pointerEvents: 'none',
      background: 'var(--mb-surface)',
      color: 'var(--mb-fg2)',
      border: '1px solid var(--mb-line2)',
      boxShadow: '0 2px 8px rgba(0,0,0,.15)',
      transition: 'opacity .12s',
    } satisfies Partial<CSSStyleDeclaration>)
    document.body.appendChild(indicator)
  }
  const d = Math.min(dy, MAX_PX)
  const ready = dy >= PULL_PX
  indicator.textContent = ready ? '↻ Release to reload' : '↓ Pull to reload'
  indicator.dataset.ready = ready ? 'true' : 'false'
  indicator.style.opacity = String(Math.min(1, d / PULL_PX))
  indicator.style.transform = `translate(-50%, ${Math.round(d / 3)}px)`
}
function hideIndicator() {
  indicator?.remove()
  indicator = null
}

/**
 * Pull to refresh on a tab's root list, in the installed app only: a touch that starts with the list
 * (and everything above it) scrolled to the top and goes down more than PULL_PX reloads the app when
 * let go. The listeners are passive: scrolling is never held back. A sideways drag, a second finger, a
 * text box, a terminal or a selection cancel it. mounted: the element is rendered (it attaches then).
 */
export function usePullToRefresh(ref: RefObject<HTMLElement | null>, mounted = true) {
  useEffect(() => {
    const el = ref.current
    if (!mounted || !el || !isStandalone()) return
    let start: { x: number; y: number } | null = null
    let dy = 0
    let pulling = false
    const cancel = () => {
      start = null
      dy = 0
      if (pulling) hideIndicator()
      pulling = false
    }
    const onStart = (e: TouchEvent) => {
      cancel()
      if (e.touches.length !== 1 || excluded(e.target as Element) || !atTop(e.target as Element)) return
      start = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY }
    }
    const onMove = (e: TouchEvent) => {
      if (!start) return
      if (e.touches.length !== 1) return cancel()
      const x = e.touches[0]!.clientX - start.x
      const y = e.touches[0]!.clientY - start.y
      if (!pulling) {
        if (Math.abs(x) > 10 && Math.abs(x) > Math.abs(y)) return cancel() // a sideways swipe
        if (y < -4) return cancel() // scrolling down the list
        if (y < 12) return
        if (!atTop(e.target as Element) || !idle()) return cancel()
        pulling = true
      }
      dy = Math.max(0, y)
      showIndicator(dy)
    }
    const onEnd = () => {
      const go = pulling && dy >= PULL_PX && idle()
      cancel()
      if (go) {
        showIndicator(PULL_PX)
        if (indicator) indicator.textContent = '↻ Reloading…'
        reloadApp()
      }
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: true })
    el.addEventListener('touchend', onEnd, { passive: true })
    el.addEventListener('touchcancel', cancel, { passive: true })
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', cancel)
      cancel()
    }
  }, [ref, mounted])
}

// ---- a newer build on the server ----

/** The main script of the build the server serves now ('' when it cannot tell). */
async function serverBuildId(): Promise<string> {
  try {
    const res = await fetch('/', { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'text/html' } })
    if (!res.ok) return ''
    const html = await res.text()
    const m = /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html) ?? /<script[^>]*src="([^"]+)"[^>]*type="module"/.exec(html)
    return m ? (m[1]!.split('/').pop() ?? '') : ''
  } catch {
    return ''
  }
}

let checking = false
let lastCheck = 0
let offeredAt = 0
const OFFER_MS = 120_000 // how long the toast shows; after it, the next check offers again

/**
 * Asks the server which build it serves; when it is not the page's, calls onNewer (at most once per
 * OFFER_MS, the toast's life: coming back to the app later offers it again).
 * Cheap (the app's HTML, ~1 KB) and throttled; a dev page (no built script) never checks.
 */
export async function checkForUpdate(onNewer: (ms: number) => void, force = false) {
  const mine = buildId()
  if (!mine || !mine.endsWith('.js') || checking) return
  if (!force && Date.now() - lastCheck < 30_000) return
  checking = true
  lastCheck = Date.now()
  try {
    const theirs = await serverBuildId()
    if (theirs && theirs !== mine && Date.now() - offeredAt > OFFER_MS) {
      offeredAt = Date.now()
      onNewer(OFFER_MS)
    }
  } finally {
    checking = false
  }
}
