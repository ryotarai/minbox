// An experimental workaround for the iPhone Duo (the foldable iPhone) running minbox as a home-screen
// app in landscape. After a resume from another app, or a turn to portrait and back, iOS can leave the
// web view shorter than the window: innerHeight 587 in a 669 px tall window (outer 951x669, inner
// 867x587; the 84 px status-bar rail on the right is normal). The missing ~82 px shows as a blank band
// above or below the page that page CSS cannot paint (it is outside the document's viewport), and it
// may not recover on its own.
//
// The signal is outerHeight - innerHeight: ~82 in that state, 0 when the web view fills the window, in
// landscape. (In portrait it is also 82, and that is normal there, so only landscape counts.) There is
// no "Duo" in the user agent; this signal is the gate, so other devices (outer == inner in a landscape
// home-screen app) and browsers (not standalone) are never touched.
//
// When to try: every resize, visualViewport resize, turn, resume (visible, pageshow, focus), focusout
// and the load ask for a check. A round starts once the numbers have settled: SETTLE_MS without a
// resize / turn (and RESUME_MS after a resume), and screen.orientation agreeing with
// innerWidth > innerHeight (mid-turn iOS still reports the old orientation for a while; after
// ORIENT_FALLBACK_MS of quiet a disagreement no longer holds it back). While the band is there, the page
// visible and in landscape, a check also runs every POLL_MS, so a band that stays is retried without the
// person doing anything. Failed rounds back off (BACKOFF_MS, then every BACKOFF_MS's last value); after
// MAX_ROUNDS failed rounds in a row it gives up until the next resume or turn (a success resets it too).
// No round starts while a text field has focus (the keyboard shrinks innerHeight too); focusout checks
// again. A page hidden mid-round stops the round; the next resume starts it again.
//
// A round tries the stages below one after the other (the one that last worked first, remembered in
// localStorage). After each, the band is checked CHECK_MS after it (gone if either check shows
// outer - inner < FIXED_MAX), and when it looks gone, watched for HOLD_MS: a band that comes back counts
// as a miss (duofix:bounce) and the round goes on. Every change is put back exactly:
//   meta-fit:       the viewport meta without viewport-fit=cover, a reflow, then the exact original.
//   meta-scale:     the viewport meta with initial-scale=0.99, a reflow, then the exact original.
//   meta-widget:    the viewport meta without interactive-widget, a reflow, then the exact original.
//   meta-fit-twice: meta-fit, FIT_GAP_MS, meta-fit again.
//   meta-height:    the viewport meta with height=device-height, a reflow, then the exact original.
//   scroll:         html made 1 px taller than the viewport, scrollTo(0, 1), a reflow, scrollTo(0, 0),
//                   html's height put back, a reflow.
//   reload:         location.reload(), last, only with its own switch on (off by default), only in the
//                   first round after a resume or turn (no reload loop), at most once per RELOAD_GAP_MS
//                   (sessionStorage), never while a text field has focus or holds text.
// Every step goes to the viewport log (Settings › About › Send viewport log to server) as duofix:*.
// Settings › About has the switches: the fix (on by default) and its reload stage (off by default).
import { flushViewportLog, logViewportEvent } from './viewportDebug'

const KEY = 'minbox.fix.duoBand' // '0' = off; on by default
const RELOAD_KEY = 'minbox.fix.duoBandReload' // '1' = on; off by default
const STAGE_KEY = 'minbox.fix.duoBandStage' // the stage that last removed the band, tried first
const RELOAD_AT_KEY = 'minbox.fix.duoBandReloadAt' // sessionStorage: when the last reload was

const BAND_MIN = 60 // outer - inner at or above this, in landscape: the band
const FIXED_MAX = 10 // below this: no band
const SETTLE_MS = 700 // quiet after the last resize / turn / visualViewport resize (a turn takes a few)
const RESUME_MS = 400 // after a resume, focus or focusout (a resume shows 951x587 for 20-100 ms first)
const ORIENT_RECHECK_MS = 250 // while screen.orientation and the window's shape disagree
const ORIENT_FALLBACK_MS = 5000 // quiet this long and a disagreement no longer holds a round back
const CHECK_MS = [150, 400] // after each stage: the band is gone if either check says so
const HOLD_MS = 500 // ... and stays gone this long (checked every HOLD_STEP_MS), else it bounced
const HOLD_STEP_MS = 100
const REFLOW_MS = 60 // between changing and restoring (a timer, not a frame: rAF stops in a hidden page)
const FIT_GAP_MS = 150 // between the two meta-fits of meta-fit-twice
const BACKOFF_MS = [1000, 2000, 4000, 8000, 10_000] // before failed round n+1; the last one repeats
const MAX_ROUNDS = 8 // failed rounds in a row, per visible period
const POLL_MS = 2000 // the check while the band is there, visible, in landscape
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

function orientType(): string | null {
  return (screen.orientation as ScreenOrientation | undefined)?.type ?? null
}

/** screen.orientation (or the old window.orientation) says what the window's shape says. Mid-turn iOS
 *  reports a landscape-shaped window with the orientation still portrait, or the other way round. */
function orientAgrees(): boolean {
  const t = orientType()
  if (t) return t.startsWith('landscape') === landscape()
  const a = (window as unknown as { orientation?: number }).orientation
  if (typeof a === 'number') return (Math.abs(a) === 90) === landscape()
  return true
}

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

/** The band is there, on a device where the fix applies (a text field's focus aside). */
const bandPresent = () => duoBandFixOn() && standalone() && ios() && landscape() && band() >= BAND_MIN

/** The band is there now, on a device and in a state where the fix applies. */
export function duoBandDetected(): boolean {
  return bandPresent() && !editableFocused()
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const reflow = () => void document.documentElement.offsetHeight
const numbers = () => ({ band: band(), outer: [window.outerWidth, window.outerHeight] })
const vvH = () => {
  const h = window.visualViewport?.height
  return h == null ? null : Math.round(h * 10) / 10
}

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

const parts = (c: string) =>
  c
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
const without = (key: string) => (c: string) =>
  parts(c)
    .filter((p) => !new RegExp(`^${key}\\s*=`).test(p))
    .join(', ')
const dropFit = without('viewport-fit')
const dropWidget = without('interactive-widget')
const scale99 = (c: string) => {
  const ps = parts(c)
  const i = ps.findIndex((p) => /^initial-scale\s*=/.test(p))
  if (i < 0) ps.push('initial-scale=0.99')
  else ps[i] = 'initial-scale=0.99'
  return ps.join(', ')
}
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

type Stage = { name: string; run: () => Promise<void> }
const STAGES: Stage[] = [
  { name: 'meta-fit', run: () => nudgeMeta(dropFit) },
  { name: 'meta-scale', run: () => nudgeMeta(scale99) },
  { name: 'meta-widget', run: () => nudgeMeta(dropWidget) },
  {
    name: 'meta-fit-twice',
    run: async () => {
      await nudgeMeta(dropFit)
      await wait(FIT_GAP_MS)
      await nudgeMeta(dropFit)
    },
  },
  { name: 'meta-height', run: () => nudgeMeta(addHeight) },
  { name: 'scroll', run: nudgeScroll },
]

/** The stages, the one that last removed the band first. */
function stageOrder(): Stage[] {
  const last = get(STAGE_KEY)
  const first = STAGES.find((s) => s.name === last)
  return first ? [first, ...STAGES.filter((s) => s !== first)] : STAGES
}

/** Why a round has to stop now, if it has to. */
function abortReason(): string | null {
  if (document.visibilityState === 'hidden') return 'hidden'
  if (!duoBandFixOn()) return 'off'
  if (!landscape()) return 'turned'
  return null
}

/** After a stage: the band is gone at CHECK_MS[0] or CHECK_MS[1] and stays gone for HOLD_MS. */
async function verify(): Promise<'ok' | 'miss' | 'bounced' | 'abort'> {
  const good = () => band() < FIXED_MAX
  await wait(CHECK_MS[0])
  let ok = good()
  if (!ok) {
    await wait(CHECK_MS[1] - CHECK_MS[0])
    ok = good()
  }
  if (abortReason()) return 'abort'
  if (!ok) return 'miss'
  const end = Date.now() + HOLD_MS
  while (Date.now() < end) {
    await wait(HOLD_STEP_MS)
    if (abortReason()) return 'abort'
    if (!good()) return 'bounced'
  }
  return 'ok'
}

let running = false
let timer: ReturnType<typeof setTimeout> | null = null
let poll: ReturnType<typeof setInterval> | null = null
let lastTrigger = 'none'
let lastTriggerAt = 0
let lastMotionAt = 0 // resize, turn, visualViewport resize
let lastResumeAt = 0 // load, visible, pageshow, focus, focusout, setting
let failedRounds = 0 // in a row, this visible period
let nextRoundAt = 0 // backoff after a failed round
let gaveUp = false

const MOTION = new Set(['resize', 'orientationchange', 'vv-resize'])
const RESETS = new Set(['visible', 'pageshow', 'orientationchange', 'setting'])

function resetRounds() {
  failedRounds = 0
  nextRoundAt = 0
  gaveUp = false
}

function stopPoll() {
  if (poll) clearInterval(poll)
  poll = null
}
function startPoll() {
  if (poll) return
  poll = setInterval(() => {
    if (!timer && !running) tick('poll')
  }, POLL_MS)
}

/** Starts a round now or sets the timer for when it may start. */
function tick(cause: string) {
  if (timer) clearTimeout(timer)
  timer = null
  if (running) return // the round checks again when it ends
  if (document.visibilityState === 'hidden' || !bandPresent()) return stopPoll()
  if (failedRounds >= MAX_ROUNDS) {
    if (!gaveUp) {
      gaveUp = true
      logViewportEvent('duofix:give-up', { rounds: failedRounds, ...numbers() })
    }
    return stopPoll()
  }
  startPoll()
  if (editableFocused()) return // focusout checks again; the poll keeps looking
  const now = Date.now()
  let at = Math.max(lastMotionAt + SETTLE_MS, lastResumeAt + RESUME_MS, nextRoundAt)
  if (!orientAgrees() && now < lastMotionAt + ORIENT_FALLBACK_MS) {
    at = Math.max(at, Math.min(now + ORIENT_RECHECK_MS, lastMotionAt + ORIENT_FALLBACK_MS))
  }
  if (at > now) {
    timer = setTimeout(() => tick(cause), at - now)
    return
  }
  void run(cause)
}

async function run(cause: string) {
  running = true
  const round = failedRounds + 1
  const t0 = Date.now()
  let outcome: 'ok' | 'fail' | 'abort' | 'reload' = 'fail'
  let stage: string | null = null
  let bounced = false
  const result = (extra: Record<string, unknown>) =>
    logViewportEvent('duofix:result', { ...extra, stage, round, bounced, elapsed: Date.now() - t0, ...numbers() })
  logViewportEvent('duofix:detect', {
    ...numbers(),
    trigger: cause,
    lastTrigger,
    sinceTrigger: t0 - lastTriggerAt,
    sinceMotion: t0 - lastMotionAt,
    orientType: orientType(),
    orientMismatch: !orientAgrees(),
    vvH: vvH(),
    round,
  })
  try {
    for (const s of stageOrder()) {
      const stop = abortReason()
      if (stop) {
        outcome = 'abort'
        result({ ok: false, reason: stop })
        return
      }
      stage = s.name
      logViewportEvent(`duofix:try-${s.name}`, numbers())
      await s.run()
      const r = await verify()
      if (r === 'ok') {
        outcome = 'ok'
        put(STAGE_KEY, s.name)
        resetRounds()
        result({ ok: true })
        return
      }
      if (r === 'bounced') {
        bounced = true
        logViewportEvent('duofix:bounce', { stage: s.name, bounced: true, ...numbers() })
      }
    }
    const stop = abortReason()
    if (stop) {
      outcome = 'abort'
      result({ ok: false, reason: stop })
      return
    }
    failedRounds++
    const backoff = BACKOFF_MS[Math.min(failedRounds - 1, BACKOFF_MS.length - 1)]
    nextRoundAt = Date.now() + backoff
    const skip = round > 1 ? 'later-round' : reloadSkip()
    if (skip) {
      result({ ok: false, reload: skip, next: failedRounds < MAX_ROUNDS ? backoff : null })
      return
    }
    logViewportEvent('duofix:try-reload', { round, ...numbers() })
    try {
      sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now()))
    } catch {
      return
    }
    outcome = 'reload'
    flushViewportLog()
    location.reload()
  } finally {
    running = false
    if (outcome !== 'reload') tick(outcome === 'fail' ? 'backoff' : 'after-run')
  }
}

function schedule(trigger: string) {
  const now = Date.now()
  lastTrigger = trigger
  lastTriggerAt = now
  if (MOTION.has(trigger)) lastMotionAt = now
  else lastResumeAt = now
  if (RESETS.has(trigger)) resetRounds()
  tick(trigger)
}

let installed = false

/** main.tsx: watches resumes, turns and resizes once. Nothing is listened to outside a home-screen app
 *  on iOS, so browsers and other devices are never touched. */
export function installDuoBandFix() {
  if (installed) return
  installed = true
  if (!standalone() || !ios()) return
  lastMotionAt = Date.now() // a disagreeing orientation at load waits like one after a turn
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule('visible')
    else stopPoll()
  })
  window.addEventListener('pageshow', () => schedule('pageshow'))
  window.addEventListener('focus', () => schedule('focus'))
  document.addEventListener('focusout', () => schedule('focusout'))
  window.addEventListener('orientationchange', () => schedule('orientationchange'))
  window.addEventListener('resize', () => schedule('resize'))
  window.visualViewport?.addEventListener('resize', () => schedule('vv-resize'))
  schedule('load')
}
