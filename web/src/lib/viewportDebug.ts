// Viewport diagnostics: live viewport numbers in a corner of the screen, for a device we cannot
// reproduce on (the iOS home-screen app resuming with a blank band at the top). Turned on from
// Settings › About › Viewport diagnostics (kept in localStorage, so it works in the standalone app
// where there is no address bar) or with #debug=viewport in the URL. It never takes a tap
// (pointer-events: none, index.css #mb-vpdebug); the person screenshots it.
import { viewportGap } from './viewport'

const KEY = 'minbox.debug.viewport'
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
  return /(^|[#&])debug=viewport\b/.test(location.hash.slice(1))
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
  else hide()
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

function log(name: string) {
  const d = new Date()
  const t = `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${String(d.getMilliseconds()).padStart(3, '0')}`
  events.unshift(`${t} ${name} ${window.innerWidth}x${window.innerHeight}`)
  events.length = Math.min(events.length, MAX_EVENTS)
  render()
}

function listen() {
  if (listening) return
  listening = true
  document.addEventListener('visibilitychange', () => log(`vis:${document.visibilityState}`))
  window.addEventListener('pageshow', (e) => log(`pageshow${(e as PageTransitionEvent).persisted ? '(bf)' : ''}`))
  window.addEventListener('focus', () => log('focus'))
  window.addEventListener('resize', () => log('resize'))
  window.addEventListener('orientationchange', () => log('orientationchange'))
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
    `standalone ${standalone ? 'yes' : 'no'}  fix ${gap ? `${n(gap.left)},${n(gap.top)} ${n(gap.width)}x${n(gap.height)}` : 'off'}`,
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
  listen()
  if (viewportDebugOn()) show()
  window.addEventListener('hashchange', () => {
    if (viewportDebugOn()) show()
  })
}
