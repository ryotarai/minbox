// An experimental workaround for the iPhone Duo (the foldable iPhone) running minbox as a home-screen
// app in landscape. After a resume from another app, or a turn to portrait and back, iOS can leave the
// web view shorter than the window: innerHeight 587 in a 669 px tall window (outer 951x669, inner
// 867x587; the 84 px status-bar rail on the right is normal). The missing ~82 px shows as a blank band
// above or below the page that page CSS cannot paint (it is outside the document's viewport), and it
// never recovers on its own.
//
// The signal is outerHeight - innerHeight: ~82 in that state, 0 when the web view fills the window, in
// landscape. (In portrait it is also 82, and that is normal there, so only landscape counts.) There is
// no "Duo" in the user agent; this signal is the gate, so other devices (outer == inner in a landscape
// home-screen app) and browsers (not standalone) are never touched.
//
// When the band has been there for STABLE_MS after the last resize / resume / turn, the stages below
// try, one after the other, to make iOS lay the web view out again at full size; each is followed by a
// re-check RECHECK_MS later and the run stops as soon as the band is gone:
//   1. meta-fit:    the viewport meta without viewport-fit=cover, a reflow, then the exact original.
//   2. meta-height: the viewport meta with height=device-height, a reflow, then the exact original.
//   3. scroll:      html made 1 px taller than the viewport, scrollTo(0, 1), a reflow, scrollTo(0, 0),
//                   html's height put back, a reflow.
//   4. reload:      location.reload(), only with its own switch on (off by default), at most once per
//                   RELOAD_GAP_MS (sessionStorage), never while a text field has focus or holds text.
// Every step goes to the viewport log (Settings › About › Send viewport log to server) as duofix:*.
// Settings › About has the switches: the fix (on by default) and its reload stage (off by default).
import { flushViewportLog, logViewportEvent } from './viewportDebug'

const KEY = 'minbox.fix.duoBand' // '0' = off; on by default
const RELOAD_KEY = 'minbox.fix.duoBandReload' // '1' = on; off by default
const RELOAD_AT_KEY = 'minbox.fix.duoBandReloadAt' // sessionStorage: when the last reload was

const BAND_MIN = 60 // outer - inner at or above this, in landscape: the band
const FIXED_MAX = 10 // below this: no band
const STABLE_MS = 250 // the numbers settle (a resume shows 951x587 for 20-100 ms before 867x587)
const RECHECK_MS = 300 // after each stage
const REFLOW_MS = 60 // between changing and restoring (a timer, not a frame: rAF stops in a hidden page)
const RELOAD_GAP_MS = 30_000

const get = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const put = (k: string, v: string | null) => {
  try {
    if (v == null) localStorage.removeItem(k)
    else localStorage.setItem(k, v)
  } catch {
    // storage blocked: the default stays
  }
}

export const duoBandFixOn = () => get(KEY) !== '0'
export const duoBandReloadOn = () => get(RELOAD_KEY) === '1'

/** Settings' switch (on by default). */
export function setDuoBandFix(on: boolean) {
  put(KEY, on ? null : '0')
  if (on) schedule('setting')
}

/** Settings' switch for the reload stage (off by default). */
export function setDuoBandReload(on: boolean) {
  put(RELOAD_KEY, on ? '1' : null)
}

function standalone(): boolean {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    !!window.matchMedia?.('(display-mode: standalone)').matches
  )
}

function ios(): boolean {
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

/** What the browser keeps outside the web view, vertically (CSS px). */
const band = () => window.outerHeight - window.innerHeight
const landscape = () => window.innerWidth > window.innerHeight

/** A text field has focus (with interactive-widget=resizes-content the keyboard shrinks innerHeight
 *  too, which is not the band) or the page holds typed text a reload would lose. */
function editableFocused(): boolean {
  const a = document.activeElement as HTMLElement | null
  if (!a || a === document.body) return false
  return a.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"]') || !!a.closest('.xterm')
}
function unsavedText(): boolean {
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type]), input[type="text"], input[type="search"]')) {
    if (el.value.trim()) return true
  }
  for (const el of document.querySelectorAll<HTMLElement>('[contenteditable=""], [contenteditable="true"]')) {
    if (el.textContent?.trim()) return true
  }
  return false
}

/** The band is there now, on a device and in a state where the fix applies. */
export function duoBandDetected(): boolean {
  return duoBandFixOn() && standalone() && ios() && landscape() && band() >= BAND_MIN && !editableFocused()
}

const fixed = () => !landscape() || band() < FIXED_MAX
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const reflow = () => void document.documentElement.offsetHeight
const numbers = () => ({ band: band(), outer: [window.outerWidth, window.outerHeight] })

function viewportMeta(): HTMLMetaElement | null {
  return document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
}

/** The meta's content with `change` applied for REFLOW_MS, then exactly what it was. */
async function nudgeMeta(change: (content: string) => string) {
  const meta = viewportMeta()
  if (!meta) return
  const original = meta.getAttribute('content') ?? ''
  try {
    meta.setAttribute('content', change(original))
    reflow()
    await wait(REFLOW_MS)
  } finally {
    meta.setAttribute('content', original)
    reflow()
  }
}

const dropFit = (c: string) =>
  c
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && !/^viewport-fit\s*=/.test(p))
    .join(', ')
const addHeight = (c: string) => `${c}, height=device-height`

async function nudgeScroll() {
  const de = document.documentElement
  const prev = de.style.getPropertyValue('height')
  const prevPrio = de.style.getPropertyPriority('height')
  try {
    de.style.setProperty('height', 'calc(100% + 1px)')
    reflow()
    window.scrollTo(0, 1)
    await wait(REFLOW_MS)
    window.scrollTo(0, 0)
  } finally {
    if (prev) de.style.setProperty('height', prev, prevPrio)
    else de.style.removeProperty('height')
    window.scrollTo(0, 0)
    reflow()
  }
}

function reloadSkip(): string | null {
  if (!duoBandReloadOn()) return 'off'
  if (editableFocused()) return 'editing'
  if (unsavedText()) return 'unsaved-text'
  try {
    const at = Number(sessionStorage.getItem(RELOAD_AT_KEY) || 0)
    if (Date.now() - at < RELOAD_GAP_MS) return 'recent'
  } catch {
    return 'no-storage'
  }
  return null
}

const STAGES: { name: string; run: () => Promise<void> }[] = [
  { name: 'meta-fit', run: () => nudgeMeta(dropFit) },
  { name: 'meta-height', run: () => nudgeMeta(addHeight) },
  { name: 'scroll', run: nudgeScroll },
]

let running = false
// After a run that did not fix it, only a resume or a turn (not a resize) starts another, so a band
// that stays does not retry forever.
let armed = true
let timer: ReturnType<typeof setTimeout> | null = null

async function run() {
  running = true
  armed = false
  logViewportEvent('duofix:detect', numbers())
  try {
    for (const s of STAGES) {
      if (document.visibilityState === 'hidden') {
        logViewportEvent('duofix:result', { ok: false, reason: 'hidden', ...numbers() })
        return
      }
      logViewportEvent(`duofix:try-${s.name}`, numbers())
      await s.run()
      await wait(RECHECK_MS)
      if (fixed()) {
        armed = true
        logViewportEvent('duofix:result', { ok: true, stage: s.name, ...numbers() })
        return
      }
    }
    const skip = reloadSkip()
    if (skip) {
      logViewportEvent('duofix:result', { ok: false, reload: skip, ...numbers() })
      return
    }
    logViewportEvent('duofix:try-reload', numbers())
    try {
      sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now()))
    } catch {
      return
    }
    flushViewportLog()
    location.reload()
  } finally {
    running = false
  }
}

function schedule(cause: string) {
  if (cause !== 'resize') armed = true
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    if (running || !armed || !duoBandDetected()) return
    void run()
  }, STABLE_MS)
}

let installed = false

/** main.tsx: watches resumes, turns and resizes once. Nothing is listened to outside a home-screen app
 *  on iOS, so browsers and other devices are never touched. */
export function installDuoBandFix() {
  if (installed) return
  installed = true
  if (!standalone() || !ios()) return
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule('visible')
  })
  window.addEventListener('pageshow', () => schedule('pageshow'))
  window.addEventListener('orientationchange', () => schedule('orientationchange'))
  window.addEventListener('resize', () => schedule('resize'))
  schedule('load')
}
