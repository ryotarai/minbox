/** Every Working shimmer (the v-shimmer keyframes: the Working status word, "Working on this") sweeps in
 *  unison: when one starts (a row mounts, a task turns Working), its animation is pinned to the document
 *  timeline's origin, so every sweep shares one phase instead of starting whenever its row appeared. One
 *  listener for the whole app; nothing runs per frame (the browser animates background-position). */
if (typeof document !== 'undefined') {
  document.addEventListener('animationstart', (e) => {
    if (e.animationName !== 'v-shimmer' || !(e.target instanceof Element)) return
    for (const a of e.target.getAnimations()) {
      if (a instanceof CSSAnimation && a.animationName === 'v-shimmer') a.startTime = 0
    }
  })
}
export {}
