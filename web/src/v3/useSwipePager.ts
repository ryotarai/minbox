// A horizontal swipe over a pager steps it: a two-finger trackpad swipe (a `wheel` whose deltaX
// dominates) or a finger dragged sideways (touch / pen pointer events). Host-agnostic: it only needs
// the pager's element, so it works the same in the desktop pane, a sheet or a dock.
//
// Trackpad: deltaX adds up only while |deltaX| > |deltaY| (scrolling a long card down keeps working);
// at WHEEL_STEP px it steps once, then the gesture is spent until the wheel has been quiet for
// WHEEL_IDLE_MS, so the trackpad's inertia never skips a second card. Swiping left (deltaX > 0) is next,
// right is previous. A horizontal wheel inside the pager is preventDefault'ed (a non-passive listener),
// so the browser's own swipe back / forward does not fire. Not taken: a pinch (ctrlKey), a wheel inside
// a text field or a menu, or over something that can itself still scroll that way (a code block, a wide
// table).
//
// Touch: the element carries `touch-action: pan-y` (the CSS), so vertical drags scroll natively and a
// sideways drag reaches here; past TOUCH_SLOP px it is claimed (it must be clearly sideways), `onDrag`
// follows the finger, and on release a drag past TOUCH_STEP px (or a quick flick) steps. The click that
// would end a claimed drag on a button is swallowed.
import { useEffect, useRef } from 'react'
import { isTyping } from '../lib/hotkeys'

export const WHEEL_STEP = 64
export const WHEEL_IDLE_MS = 200
const TOUCH_SLOP = 10
const TOUCH_STEP = 56
const FLICK_PX_PER_MS = 0.4

export type SwipeDir = 1 | -1 // 1 = next, -1 = previous

export type SwipePagerOpts = {
  /** Off: nothing is taken (e.g. one item or none). */
  enabled: boolean
  canPrev: boolean
  canNext: boolean
  /** A step was asked for and is possible. */
  onStep: (dir: SwipeDir) => void
  /** A step was asked for at an end (no wrap): give it a nudge. */
  onEdge: (dir: SwipeDir) => void
  /** A finger's sideways drag in progress (px, signed: negative = finger moved left); null when it ends. */
  onDrag?: (dx: number | null) => void
}

/** Whether `from` (or an ancestor up to `root`) can still scroll horizontally in `dir` (1 = right). */
function scrollsX(from: Element | null, root: Element, dir: number): boolean {
  for (let el = from; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue
    const ox = getComputedStyle(el).overflowX
    if (ox !== 'auto' && ox !== 'scroll') continue
    if (dir > 0 ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1 : el.scrollLeft > 0) return true
    if (dir === 0) return true
  }
  return false
}

const skipTarget = (t: EventTarget | null) => {
  const el = t instanceof Element ? t : null
  return !el || isTyping(el) || !!el.closest('[role="menu"]')
}

export function useSwipePager(ref: React.RefObject<HTMLElement | null>, opts: SwipePagerOpts) {
  // The latest options, read by listeners bound once.
  const o = useRef(opts)
  o.current = opts
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const fire = (dir: SwipeDir) => {
      const c = o.current
      if (dir > 0 ? c.canNext : c.canPrev) c.onStep(dir)
      else c.onEdge(dir)
    }

    // --- Trackpad / horizontal wheel ---
    let acc = 0
    let spent = false
    let idle: ReturnType<typeof setTimeout> | undefined
    const onWheel = (e: WheelEvent) => {
      if (!o.current.enabled || e.ctrlKey) return
      // Any wheel keeps the gesture alive (inertia included), whatever its direction.
      clearTimeout(idle)
      idle = setTimeout(() => {
        acc = 0
        spent = false
      }, WHEEL_IDLE_MS)
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1
      const dx = e.deltaX * scale
      const dy = e.deltaY * scale
      if (Math.abs(dx) <= Math.abs(dy)) return
      if (skipTarget(e.target) || scrollsX(e.target as Element, el, Math.sign(dx))) return
      e.preventDefault()
      if (spent) return
      acc += dx
      if (Math.abs(acc) >= WHEEL_STEP) {
        spent = true
        const dir: SwipeDir = acc > 0 ? 1 : -1
        acc = 0
        fire(dir)
      }
    }

    // --- Finger / pen ---
    let pid: number | null = null
    let x0 = 0
    let y0 = 0
    let t0 = 0
    let claimed = false
    const reset = () => {
      if (claimed) o.current.onDrag?.(null)
      pid = null
      claimed = false
    }
    const onDown = (e: PointerEvent) => {
      if (!o.current.enabled || e.pointerType === 'mouse' || pid !== null || !e.isPrimary) return
      if (skipTarget(e.target) || scrollsX(e.target as Element, el, 0)) return
      pid = e.pointerId
      x0 = e.clientX
      y0 = e.clientY
      t0 = e.timeStamp
      claimed = false
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pid) return
      const dx = e.clientX - x0
      const dy = e.clientY - y0
      if (!claimed) {
        if (Math.abs(dy) > TOUCH_SLOP && Math.abs(dy) >= Math.abs(dx)) return reset()
        if (Math.abs(dx) < TOUCH_SLOP || Math.abs(dx) < Math.abs(dy) * 1.5) return
        claimed = true
      }
      o.current.onDrag?.(dx)
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pid) return
      const was = claimed
      const dx = e.clientX - x0
      const v = Math.abs(dx) / Math.max(1, e.timeStamp - t0)
      reset()
      if (!was) return
      // The click a claimed drag would end in (on a choice, a link) is not a click.
      const swallow = (c: Event) => {
        c.stopPropagation()
        c.preventDefault()
      }
      el.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => el.removeEventListener('click', swallow, { capture: true }), 350)
      if (Math.abs(dx) >= TOUCH_STEP || (Math.abs(dx) >= TOUCH_SLOP * 2 && v >= FLICK_PX_PER_MS)) fire(dx < 0 ? 1 : -1)
    }
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId === pid) reset()
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onCancel)
    return () => {
      clearTimeout(idle)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onCancel)
    }
  }, [ref])
}
