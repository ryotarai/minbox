// The page always fills the screen, also after the home-screen app (iOS standalone) comes back from
// another app or turns. iOS can resume a web app with a stale viewport: the document scrolled, the
// visual viewport offset, or the layout sized for the keyboard / the other orientation, which shows as
// a blank band at the top with the app squeezed under it. index.css pins body (position: fixed;
// inset: 0) so the document itself never scrolls; this puts the scroll back at 0 and makes the page
// lay out again whenever the app is shown or the viewport changes.

/** A text field has focus: the on-screen keyboard may be up and iOS has moved the view on purpose
 *  (the composer stays above the keyboard), so leave it alone. */
function typing(): boolean {
  const a = document.activeElement as HTMLElement | null
  if (!a || a === document.body) return false
  return a.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"]') || !!a.closest('.xterm')
}

/** The page is moved off the top-left corner (scrolled, or the root not at 0,0). */
export function viewportShifted(): boolean {
  const se = document.scrollingElement
  if (window.scrollX !== 0 || window.scrollY !== 0) return true
  if (se && (se.scrollTop !== 0 || se.scrollLeft !== 0)) return true
  if (document.body.scrollTop !== 0 || document.body.scrollLeft !== 0) return true
  const r = document.getElementById('root')?.getBoundingClientRect()
  return !!r && (Math.abs(r.top) > 0.5 || Math.abs(r.left) > 0.5)
}

/** Back to the top-left corner and laid out for the current viewport. */
export function resetViewport(force = false) {
  if (!force && typing()) return
  if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0)
  const se = document.scrollingElement
  if (se) {
    se.scrollTop = 0
    se.scrollLeft = 0
  }
  document.body.scrollTop = 0
  document.body.scrollLeft = 0
  // Make WebKit measure the viewport again (it can keep the size it had before the app was hidden).
  void document.documentElement.offsetHeight
}

/** How far the visual viewport (what is on the screen) is off the layout viewport (what body, pinned
 *  with position: fixed, is laid out in), in CSS px; null when they agree. iOS can resume a home-screen
 *  app with the two out of step (the layout viewport shorter, or offset), which shows as a band of page
 *  background with the app squeezed under it.
 *  Only that case counts, and only vertically (what the screenshots show): the same width, and the
 *  visual viewport taller than the layout viewport or reaching above it. A visual viewport smaller than
 *  the layout viewport (the keyboard, even with no field focused), panned down inside it, or of another
 *  width (mid-turn, or values not settled yet) is left alone. */
export function viewportGap(): { top: number; height: number } | null {
  const vv = window.visualViewport
  if (!vv || Math.abs(vv.scale - 1) > 0.01) return null
  const de = document.documentElement
  const lw = de.clientWidth || window.innerWidth
  const lh = de.clientHeight || window.innerHeight
  if (Math.abs(vv.width - lw) > 1) return null
  if (vv.offsetTop >= -1 && vv.height <= lh + 1) return null
  return { top: vv.offsetTop, height: vv.height }
}

const APP_VARS = ['--app-top', '--app-height'] as const

/** Pins body to the visual viewport when the layout viewport is out of step with it (index.css reads
 *  --app-*), and lets it follow the layout viewport again when they agree. Never while a text field has
 *  focus: then the keyboard shrinks the visual viewport on purpose and iOS places the composer. */
export function syncAppBox() {
  const de = document.documentElement
  const gap = typing() ? null : viewportGap()
  if (!gap) {
    if (de.hasAttribute('data-viewport-fix')) {
      for (const v of APP_VARS) de.style.removeProperty(v)
      de.removeAttribute('data-viewport-fix')
    }
    return
  }
  de.style.setProperty('--app-top', `${gap.top}px`)
  de.style.setProperty('--app-height', `${gap.height}px`)
  de.setAttribute('data-viewport-fix', '')
}

let installed = false

/** Installs the listeners once (main.tsx). */
export function installViewportReset() {
  if (installed) return
  installed = true
  let timers: ReturnType<typeof setTimeout>[] = []
  // iOS settles the viewport over a few frames after a resume or a turn: check now and a little later.
  const settle = (force = false) => {
    for (const t of timers) clearTimeout(t)
    timers = []
    const run = () => {
      resetViewport(force)
      syncAppBox()
    }
    run()
    requestAnimationFrame(run)
    for (const ms of [120, 400, 1000]) timers.push(setTimeout(run, ms))
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') settle()
  })
  window.addEventListener('pageshow', () => settle())
  window.addEventListener('focus', () => settle())
  window.addEventListener('orientationchange', () => settle())
  window.addEventListener('resize', () => settle())
  // The document never scrolls on its own (body is fixed): any scroll is a leftover; undo it unless
  // a text field has focus (iOS pans to keep it above the keyboard).
  window.addEventListener('scroll', () => {
    if (viewportShifted()) resetViewport()
  }, { passive: true })
  const vv = window.visualViewport
  // The keyboard went away (the visual viewport is back to the full height): undo any pan it left.
  vv?.addEventListener('resize', () => {
    if (vv.height >= window.innerHeight - 1) settle()
    else syncAppBox()
  })
  vv?.addEventListener('scroll', () => syncAppBox())
  document.addEventListener('focusin', () => syncAppBox())
  // Blurring a text field (the keyboard closes): iOS may leave the page panned.
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (typing()) return
      if (viewportShifted()) settle()
      else syncAppBox()
    }, 50)
  })
}
