/** Every Working motion sweeps or turns in unison: the v-shimmer keyframes ("Working on this", the hover
 *  card's Working word) and the v-ring-spin keyframes (the Working mark's ring on a task row, WorkRing.tsx).
 *  When one starts (a row mounts, a task turns Working), its animation is pinned to the document
 *  timeline's origin, so every one shares one phase instead of starting whenever its row appeared. One
 *  listener for the whole app; nothing runs per frame (the browser animates background-position and
 *  transform). */
const SYNCED = new Set(['v-shimmer', 'v-ring-spin'])
if (typeof document !== 'undefined') {
  document.addEventListener('animationstart', (e) => {
    if (!SYNCED.has(e.animationName) || !(e.target instanceof Element)) return
    for (const a of e.target.getAnimations()) {
      if (a instanceof CSSAnimation && a.animationName === e.animationName) a.startTime = 0
    }
  })
}
export {}
