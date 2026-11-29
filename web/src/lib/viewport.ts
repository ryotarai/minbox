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
    resetViewport(force)
    requestAnimationFrame(() => resetViewport(force))
    for (const ms of [120, 400, 1000]) timers.push(setTimeout(() => resetViewport(force), ms))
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
  })
  // Blurring a text field (the keyboard closes): iOS may leave the page panned.
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!typing() && viewportShifted()) settle()
    }, 50)
  })
}
