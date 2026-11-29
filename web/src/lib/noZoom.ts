/**
 * The page never zooms. index.html says user-scalable=no / maximum-scale=1, but iOS Safari has ignored
 * that for pinch since iOS 10, so the pinch is cancelled here: WebKit's gesture events, and any touch
 * move with two or more fingers (one-finger scrolling, the terminal's touch scroll, drawer swipes and
 * long-press menus are untouched). Double-tap zoom is off through touch-action: manipulation in index.css.
 */
export function blockPageZoom(doc: Document = document) {
  const stop = (e: Event) => {
    if (e.cancelable) e.preventDefault()
  }
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) doc.addEventListener(type, stop, { passive: false })
  doc.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      if (e.touches.length > 1) stop(e)
    },
    { passive: false },
  )
}
