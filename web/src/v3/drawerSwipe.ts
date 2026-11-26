// A sideways swipe on the Inbox's item open full screen (phone) steps to the next card (swipe left) or the previous one
// (swipe right), in the order of j / k. Only a swipe that is clearly sideways counts (|dx| > 60px and
// |dx| > 1.5·|dy|); vertical scrolling stays the browser's. A swipe is ignored when it starts on something
// that scrolls sideways itself (a code block, a wide table), on a text field, or while text is selected.
// Its header and body follow the finger a little, slide out and the next card slides in; at the
// first or last card they bounce back (rubber band) and nothing moves. prefers-reduced-motion: no motion,
// the swipe just steps.
import { useEffect, useRef, type RefObject } from 'react'

/** How far a finger must travel sideways, and how much more sideways than up or down, to switch cards. */
export const SWIPE_MIN_PX = 60
export const SWIPE_RATIO = 1.5
/** Movement before the gesture is read as sideways or vertical. */
const LOCK_PX = 10
const OUT_MS = 140
const IN_MS = 180
const BACK_MS = 200

type Dir = 1 | -1
type Opts = {
  /** On (the phone's full-screen item). */
  enabled: boolean
  /** Whether there is a card that way (1: next, -1: previous). */
  can: (d: Dir) => boolean
  /** Steps to it. */
  step: (d: Dir) => void
}

const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const selecting = () => {
  const s = window.getSelection?.()
  return !!s && !s.isCollapsed && s.toString().length > 0
}

/** The touch started where a sideways swipe means something else: a field, or content that scrolls sideways. */
function excluded(t: Element | null, root: Element): boolean {
  if (!t) return true
  if (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return true
  for (let el: Element | null = t; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const o = getComputedStyle(el).overflowX
      if (o === 'auto' || o === 'scroll') return true
    }
  }
  return false
}

export function useDrawerSwipe(panel: RefObject<HTMLElement | null>, opts: Opts) {
  const o = useRef(opts)
  o.current = opts
  const { enabled } = opts
  useEffect(() => {
    const root = panel.current
    if (!enabled || !root) return
    // What moves: the header (title) and the body; the footer's buttons stay put.
    const parts = () => [...root.querySelectorAll<HTMLElement>(':scope > .ib-dt-head, :scope > .ib-dt-body')]
    const set = (x: number, ms: number) =>
      parts().forEach((el) => {
        el.style.transition = ms ? `transform ${ms}ms cubic-bezier(.2, .8, .2, 1), opacity ${ms}ms ease` : 'none'
        el.style.transform = x ? `translateX(${x}px)` : ''
        el.style.opacity = x ? String(Math.max(0.4, 1 - Math.abs(x) / root.clientWidth)) : ''
      })
    const clear = () =>
      parts().forEach((el) => {
        el.style.transition = ''
        el.style.transform = ''
        el.style.opacity = ''
      })
    let start: { x: number; y: number } | null = null
    let axis: 'x' | 'y' | null = null
    let dx = 0
    let dy = 0
    // 'out': the card is leaving (the step is still to come); 'in': the next one is arriving.
    let phase: 'out' | 'in' | null = null
    const timers: number[] = []
    const later = (f: () => void, ms: number) => timers.push(window.setTimeout(f, ms))
    const settle = () => {
      if (reduced()) return clear()
      set(0, BACK_MS)
      later(clear, BACK_MS + 20)
    }
    const cancel = () => {
      if (axis === 'x') settle()
      start = null
      axis = null
    }
    const onStart = (e: TouchEvent) => {
      start = null
      axis = null
      if (phase === 'in') {
        // A new swipe while the next card slides in: it lands at once.
        timers.splice(0).forEach(clearTimeout)
        clear()
        phase = null
      }
      if (phase || e.touches.length !== 1 || selecting() || excluded(e.target as Element, root)) return
      start = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY }
      dx = dy = 0
    }
    const onMove = (e: TouchEvent) => {
      if (!start) return
      if (e.touches.length !== 1 || selecting()) return cancel()
      dx = e.touches[0]!.clientX - start.x
      dy = e.touches[0]!.clientY - start.y
      if (!axis) {
        if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return
        axis = Math.abs(dx) > SWIPE_RATIO * Math.abs(dy) ? 'x' : 'y'
        if (axis === 'y') {
          start = null // a scroll: the browser's
          return
        }
      }
      if (e.cancelable) e.preventDefault()
      if (reduced()) return
      const d: Dir = dx < 0 ? 1 : -1
      const w = root.clientWidth
      // Following the finger at half speed; at the first or last card, a short rubber band.
      const x = o.current.can(d) ? dx * 0.5 : Math.sign(dx) * 44 * (1 - Math.exp(-Math.abs(dx) / 140))
      set(Math.max(-w, Math.min(w, x)), 0)
    }
    const onEnd = (e: TouchEvent) => {
      if (!start || axis !== 'x') {
        start = null
        axis = null
        return
      }
      const t = e.changedTouches[0]
      if (t) {
        dx = t.clientX - start.x
        dy = t.clientY - start.y
      }
      start = null
      axis = null
      const d: Dir = dx < 0 ? 1 : -1
      const go = Math.abs(dx) > SWIPE_MIN_PX && Math.abs(dx) > SWIPE_RATIO * Math.abs(dy) && o.current.can(d)
      if (!go) return settle()
      if (reduced()) {
        clear()
        o.current.step(d)
        return
      }
      // Out the way the finger went, then the next card in from the other side.
      phase = 'out'
      const w = root.clientWidth
      set(-d * w * 0.45, OUT_MS)
      parts().forEach((el) => (el.style.opacity = '0'))
      later(() => {
        o.current.step(d)
        phase = 'in'
        requestAnimationFrame(() => {
          if (phase !== 'in') return
          set(d * w * 0.3, 0)
          parts().forEach((el) => (el.style.opacity = '0'))
          void root.offsetWidth
          set(0, IN_MS)
          parts().forEach((el) => (el.style.opacity = ''))
          later(() => {
            clear()
            phase = null
          }, IN_MS + 20)
        })
      }, OUT_MS)
    }
    const onCancel = () => cancel()
    root.addEventListener('touchstart', onStart, { passive: true })
    root.addEventListener('touchmove', onMove, { passive: false })
    root.addEventListener('touchend', onEnd)
    root.addEventListener('touchcancel', onCancel)
    return () => {
      root.removeEventListener('touchstart', onStart)
      root.removeEventListener('touchmove', onMove)
      root.removeEventListener('touchend', onEnd)
      root.removeEventListener('touchcancel', onCancel)
      timers.forEach(clearTimeout)
      clear()
    }
  }, [enabled, panel])
}
