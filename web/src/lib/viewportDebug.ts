// Viewport diagnostics, for a device we cannot reproduce on (the iOS home-screen app resuming with a
// blank band at the top). Two independent switches in Settings › About (kept in localStorage, so they
// work in the standalone app where there is no address bar):
// - the overlay: live viewport numbers in a corner of the screen (or #debug=viewport in the URL). It
//   never takes a tap (pointer-events: none, index.css #mb-vpdebug); the person screenshots it.
// - the log: every event below is recorded as a snapshot of the numbers and sent to the server's log
//   (POST /api/client-log, kind "viewport"; the server writes <data dir>/logs/client-log.jsonl), so the
//   sequence of events on the device can be read without screenshots (or #debug=viewportlog). It needs
//   no overlay.
import { viewportGap } from './viewport'

const KEY = 'minbox.debug.viewport'
const LOG_KEY = 'minbox.debug.viewportLog'
// Before the two switches, the overlay switch also sent the log; whoever had it on keeps the log and
// loses the overlay, once (so the overlay can be turned back on).
const MIGRATED_KEY = 'minbox.debug.viewportLogMigrated'
const BOX_ID = 'mb-vpdebug'
const MAX_EVENTS = 6

const events: string[] = []
let listening = false
let box: HTMLDivElement | null = null
let probe: HTMLDivElement | null = null
let timer: ReturnType<typeof setInterval> | null = null

export function viewportDebugOn(): boolean {
  try {
    if (localStorage.getItem(KEY) === '1') return true
  } catch {
    // storage blocked: only the URL turns it on
  }
  return /(^|[#&])debug=viewport(?![\w])/.test(location.hash.slice(1))
}

export function viewportLogOn(): boolean {
  try {
    if (localStorage.getItem(LOG_KEY) === '1') return true
  } catch {
    // storage blocked: only the URL turns it on
  }
  return /(^|[#&])debug=viewportlog(?![\w])/.test(location.hash.slice(1))
}

/** Settings' switch: sends the log now and on later visits, or stops. */
export function setViewportLog(on: boolean) {
  try {
    if (on) localStorage.setItem(LOG_KEY, '1')
    else localStorage.removeItem(LOG_KEY)
  } catch {
    // ignore
  }
  if (!on) buffer = []
  render()
  notify()
}

/** The one-time move from the single switch (overlay + log) to two. */
function migrate() {
  try {
    if (localStorage.getItem(MIGRATED_KEY)) return
    if (localStorage.getItem(LOG_KEY) == null && localStorage.getItem(KEY) === '1') {
      localStorage.setItem(LOG_KEY, '1')
      localStorage.removeItem(KEY)
    }
    localStorage.setItem(MIGRATED_KEY, '1')
  } catch {
    // storage blocked: nothing to move
  }
}

/** Settings' switch: turns the overlay on or off now and for later visits. */
export function setViewportDebug(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
  if (on) show()
  else {
    flush()
    hide()
  }
}

const n = (v: number | undefined | null) => (v == null || Number.isNaN(v) ? '-' : String(Math.round(v * 10) / 10))
const rect = (el: Element | null) => {
  if (!el) return '-'
  const r = el.getBoundingClientRect()
  return `${n(r.left)},${n(r.top)} ${n(r.width)}x${n(r.height)}`
}

/** env(safe-area-inset-*) as the page sees them now, read from a hidden element padded with them. */
function insets(): string {
  if (!probe) {
    probe = document.createElement('div')
    probe.setAttribute('aria-hidden', 'true')
    probe.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
    document.body.appendChild(probe)
  }
  const cs = getComputedStyle(probe)
  return [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((v) => n(parseFloat(v))).join(' ')
}

/** An event of another module (lib/duoBandFix.ts) in the log and the overlay's event list, with a
 *  snapshot of the numbers and `extra` beside them. Nothing is sent when the log is off. */
export function logViewportEvent(name: string, extra?: Record<string, unknown>) {
  log(name, extra)
}

/** Sends the buffered log now (before a reload, which drops what is not sent). */
export function flushViewportLog() {
  flush()
}

function log(name: string, extra?: Record<string, unknown>) {
  record(name, extra)
  const d = new Date()
  const t = `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${String(d.getMilliseconds()).padStart(3, '0')}`
  events.unshift(`${t} ${name} ${window.innerWidth}x${window.innerHeight}`)
  events.length = Math.min(events.length, MAX_EVENTS)
  render()
}

function listen() {
  if (listening) return
  listening = true
  document.addEventListener('visibilitychange', () => {
    const name = `vis:${document.visibilityState}`
    log(name)
    later(name)
    if (document.visibilityState === 'hidden') flush()
  })
  window.addEventListener('pageshow', (e) => log(`pageshow${(e as PageTransitionEvent).persisted ? '(bf)' : ''}`))
  window.addEventListener('pagehide', () => {
    record('pagehide')
    flush()
  })
  window.addEventListener('focus', () => log('focus'))
  window.addEventListener('resize', () => log('resize'))
  window.addEventListener('orientationchange', () => {
    log('orientationchange')
    later('orientationchange')
  })
  window.visualViewport?.addEventListener('resize', () => log('vv:resize'))
  window.visualViewport?.addEventListener('scroll', () => log('vv:scroll'))
}

/** The overlay's text. */
export function viewportReport(): string {
  const vv = window.visualViewport
  const so = screen.orientation as ScreenOrientation | undefined
  const de = document.documentElement
  const gap = viewportGap()
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  const legacyAngle = (window as unknown as { orientation?: number }).orientation
  return [
    `inner ${window.innerWidth}x${window.innerHeight}  client ${de.clientWidth}x${de.clientHeight}`,
    vv ? `vv ${n(vv.width)}x${n(vv.height)} off ${n(vv.offsetLeft)},${n(vv.offsetTop)} page ${n(vv.pageLeft)},${n(vv.pageTop)} s${n(vv.scale)}` : 'vv -',
    `screen ${screen.width}x${screen.height} avail ${screen.availWidth}x${screen.availHeight}`,
    // The space the system keeps outside the web content (the iPhone Duo's status-bar rail).
    `rail w ${screen.width - window.innerWidth} h ${screen.height - window.innerHeight}`,
    `bg html ${getComputedStyle(de).backgroundColor} body ${getComputedStyle(document.body).backgroundColor}`,
    `orient ${so?.type ?? '-'} ${so?.angle ?? legacyAngle ?? '-'}  dpr ${n(window.devicePixelRatio)}`,
    `safe t r b l ${insets()}`,
    `root ${rect(document.getElementById('root'))}`,
    `html ${rect(de)}`,
    `body ${rect(document.body)}`,
    `scroll ${n(window.scrollX)},${n(window.scrollY)} se ${n(document.scrollingElement?.scrollTop)}`,
    `standalone ${standalone ? 'yes' : 'no'}  fix ${gap ? `top ${n(gap.top)} h ${n(gap.height)}` : 'off'}`,
    viewportLogOn() ? `log: on, ${sent} sent${failed ? `, ${failed} failed` : ''}` : 'log: off',
    ...events,
  ].join('\n')
}

function render() {
  if (box) box.textContent = viewportReport()
}

function show() {
  listen()
  if (!box) {
    box = document.createElement('div')
    box.id = BOX_ID
    box.setAttribute('aria-hidden', 'true')
    box.dataset.testid = 'viewport-debug'
    document.body.appendChild(box)
  }
  render()
  if (!timer) timer = setInterval(render, 500)
}

function hide() {
  if (timer) clearInterval(timer)
  timer = null
  box?.remove()
  box = null
  probe?.remove()
  probe = null
}

/** main.tsx: records resume/resize events from the start and shows the overlay if it is on. */
export function installViewportDebug() {
  migrate()
  listen()
  if (viewportDebugOn()) show()
  window.addEventListener('hashchange', () => {
    if (viewportDebugOn()) show()
  })
}

// The diagnostic log: snapshots buffered here, sent every 2 s and when the page is hidden.

type Entry = { t: number; event: string; data: Record<string, unknown> }

const LOG_URL = '/api/client-log'
const FLUSH_MS = 2000
const BATCH = 40 // entries per request (~25 KB): keepalive requests share a 64 KB budget
const MAX_BATCHES = 2 // requests per flush (the server takes 10 per 10 s)
const MAX_BUFFER = 400 // entries kept unsent; older ones are dropped
const LATER_MS = [120, 400, 1000, 2000] // iOS settles the viewport over a few frames after a resume or a turn

/** This page load's id, to tell loads apart in the log. */
const pageId = (() => {
  try {
    return crypto.randomUUID().slice(0, 8)
  } catch {
    return Math.random().toString(36).slice(2, 10)
  }
})()

let buffer: Entry[] = []
let sent = 0
let failed = 0
let flushTimer: ReturnType<typeof setInterval> | null = null
const laterTimers: Record<string, ReturnType<typeof setTimeout>[]> = {}
const watchers = new Set<() => void>()
let stats = { sent: 0, failed: 0 }

function notify() {
  if (stats.sent !== sent || stats.failed !== failed) stats = { sent, failed }
  for (const w of watchers) w()
}

/** Settings' status line (useSyncExternalStore): entries sent and failed by this page load. */
export function subscribeViewportLog(cb: () => void): () => void {
  watchers.add(cb)
  return () => watchers.delete(cb)
}
export const viewportLogStats = () => stats

const num = (v: number | undefined | null) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10) / 10)
const rectOf = (el: Element | null) => {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: num(r.left), y: num(r.top), w: num(r.width), h: num(r.height) }
}

/** The numbers of the overlay, as data. */
function snapshot(): Record<string, unknown> {
  const vv = window.visualViewport
  const so = screen.orientation as ScreenOrientation | undefined
  const de = document.documentElement
  const gap = viewportGap()
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  const legacyAngle = (window as unknown as { orientation?: number }).orientation
  const [st, sr, sb, sl] = insets().split(' ').map((v) => (v === '-' ? null : Number(v)))
  return {
    inner: [window.innerWidth, window.innerHeight],
    outer: [window.outerWidth, window.outerHeight],
    client: [de.clientWidth, de.clientHeight],
    vv: vv
      ? { w: num(vv.width), h: num(vv.height), top: num(vv.offsetTop), left: num(vv.offsetLeft), pageTop: num(vv.pageTop), scale: num(vv.scale) }
      : null,
    screen: [screen.width, screen.height],
    avail: [screen.availWidth, screen.availHeight],
    orient: { type: so?.type ?? null, angle: so?.angle ?? legacyAngle ?? null },
    dpr: num(window.devicePixelRatio),
    safe: { t: st, r: sr, b: sb, l: sl },
    root: rectOf(document.getElementById('root')),
    html: rectOf(de),
    body: rectOf(document.body),
    standalone,
    fix: de.hasAttribute('data-viewport-fix') ? { top: num(gap?.top), h: num(gap?.height) } : null,
    vis: document.visibilityState,
  }
}

/** Buffers a snapshot for the log, if the log is on; `extra` goes in the entry's data beside it. */
function record(event: string, extra?: Record<string, unknown>) {
  if (!viewportLogOn()) return
  try {
    buffer.push({ t: Date.now(), event, data: extra ? { ...snapshot(), ...extra } : snapshot() })
  } catch {
    return
  }
  if (buffer.length > MAX_BUFFER) buffer = buffer.slice(-MAX_BUFFER)
  if (!flushTimer) flushTimer = setInterval(() => flush(), FLUSH_MS)
}

/** Snapshots a little after an event (each event restarts its own). */
function later(event: string) {
  if (!viewportLogOn()) return
  for (const t of laterTimers[event] ?? []) clearTimeout(t)
  laterTimers[event] = LATER_MS.map((ms) => setTimeout(() => record(`${event}+${ms}`), ms))
}

/** Sends what is buffered, at most MAX_BATCHES requests (the rest goes with the next flush). */
function flush() {
  if (!buffer.length) {
    if (flushTimer && !viewportLogOn()) {
      clearInterval(flushTimer)
      flushTimer = null
    }
    return
  }
  for (let i = 0; i < MAX_BATCHES && buffer.length; i++) {
    const entries = buffer.slice(0, BATCH)
    buffer = buffer.slice(BATCH)
    try {
      void fetch(LOG_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        keepalive: true,
        body: JSON.stringify({ kind: 'viewport', session: pageId, entries }),
      })
        .then((r) => {
          if (r.ok) sent += entries.length
          else failed += entries.length
          render()
          notify()
        })
        .catch(() => {
          failed += entries.length
          render()
          notify()
        })
    } catch {
      failed += entries.length
    }
  }
}
