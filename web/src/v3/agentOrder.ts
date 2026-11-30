// The person's order of the sidebar's Agent view (SidebarTree.tsx: AgentView), kept on the server
// (Session.sidebar_pos, PUT /api/v3/agents/order) so the desktop, the phone and the iOS app show the
// same one. Unplaced agents (from before the first reorder) come first, most recently active first
// (the order useAgentLists gives them), then the placed ones by position; a new agent is placed above
// them all by the server, so it shows at the top. Only the Agent view uses it: the Status and Actions
// views keep their own order, and so does the Agents screen (by project).
//
// Reordering: a mouse drags the row from a few pixels' move (a click still opens the agent); a finger
// holds the row (400 ms) and then drags it; the keyboard moves the focused agent with Alt+↑ / Alt+↓, or
// its menu (right-click, Shift+F10): Move to top / up / down. Esc cancels a drag. A thin line shows where
// it would land; near the list's top or bottom edge the list scrolls.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type Session } from '../api'
import { useApp } from '../lib/app'

/** agents (most recently active first) in the person's order. */
export function placedOrder(agents: Session[]): Session[] {
  const key = (s: Session) => (s.sidebar_pos == null ? -Infinity : s.sidebar_pos)
  return agents
    .map((s, i) => ({ s, i }))
    .sort((a, b) => key(a.s) - key(b.s) || a.i - b.i)
    .map((x) => x.s)
}

/** The order shown (the server's, or the one just set until the server's list has it) and the moves. */
export function useAgentOrder(agents: Session[]) {
  const { reloadSessions, error } = useApp()
  const [local, setLocal] = useState<string[] | null>(null)
  const [said, setSaid] = useState('')
  const ordered = useMemo(() => {
    const base = placedOrder(agents)
    if (!local) return base
    const byId = new Map(base.map((s) => [s.id, s]))
    const out = local.map((id) => byId.get(id)).filter((s): s is Session => !!s)
    // An agent the local order does not know (started meanwhile): on top, as the server puts it.
    return [...base.filter((s) => !local.includes(s.id)), ...out]
  }, [agents, local])
  const seq = useRef(0)
  const save = useCallback(
    (ids: string[]) => {
      const n = ++seq.current
      setLocal(ids)
      api
        .setAgentOrder(ids)
        .then(() => reloadSessions())
        .then(() => n === seq.current && setLocal(null))
        .catch((e) => {
          if (n === seq.current) setLocal(null)
          error(e)
        })
    },
    [reloadSessions, error],
  )
  /** Puts the agent at index (among the others, as shown). */
  const move = useCallback(
    (id: string, index: number) => {
      const ids = ordered.map((s) => s.id)
      const from = ids.indexOf(id)
      if (from < 0) return
      const rest = ids.filter((x) => x !== id)
      const to = Math.max(0, Math.min(index, rest.length))
      rest.splice(to, 0, id)
      if (rest.join() === ids.join()) return
      save(rest)
      const s = ordered[from]
      const name = s.role === 'chief' ? 'Chief' : s.name
      setSaid(`Moved ${name} to position ${to + 1} of ${rest.length}`)
    },
    [ordered, save],
  )
  return { ordered, move, said }
}

/** A drag in progress: the agent, where the pointer went down, whether it has started (moved far enough,
 *  or held long enough on touch), and the index among the other agents it would land at. */
export type AgentDrag = { id: string; pointerId: number; touch: boolean; x: number; y: number; active: boolean; over: number }

const HOLD_MS = 400
const SLOP = 8
const MOUSE_START = 5
const EDGE = 36

/** The nearest scrolling box around el (the sidebar's list, the phone's Agents tab). */
function scroller(el: HTMLElement | null): HTMLElement | null {
  for (let n = el; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY
    if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n
  }
  return null
}

/** Pointer dragging of the agents in list (each a [data-agent-group] element with data-session). */
export function useAgentDrag(list: React.RefObject<HTMLElement | null>, onDrop: (id: string, index: number) => void) {
  const [drag, setDragState] = useState<AgentDrag | null>(null)
  const ref = useRef<AgentDrag | null>(null)
  const set = (d: AgentDrag | null) => {
    ref.current = d
    setDragState(d)
  }
  const swallow = useRef(false)
  const dropRef = useRef(onDrop)
  dropRef.current = onDrop
  const overIndex = (d: AgentDrag, y: number) => {
    const groups = [...(list.current?.querySelectorAll<HTMLElement>('[data-agent-group]') ?? [])].filter((el) => el.dataset.session !== d.id)
    return groups.filter((el) => {
      const r = el.getBoundingClientRect()
      return r.top + Math.min(r.height, 28) / 2 < y
    }).length
  }
  const start = (id: string, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || e.isPrimary === false) return
    if ((e.target as HTMLElement).closest('.sb-fold, .sb-new')) return
    set({ id, pointerId: e.pointerId, touch: e.pointerType !== 'mouse', x: e.clientX, y: e.clientY, active: false, over: 0 })
  }
  useEffect(() => {
    if (!drag) return
    const d0 = ref.current!
    let lastY = d0.y
    let raf = 0
    const box = scroller(list.current)
    const activate = (d: AgentDrag, y: number) => {
      const next = { ...d, active: true, over: overIndex(d, y) }
      set(next)
      if (d.touch) {
        try {
          navigator.vibrate?.(10)
        } catch {
          /* not allowed */
        }
      }
    }
    const hold = d0.touch ? setTimeout(() => ref.current && !ref.current.active && activate(ref.current, lastY), HOLD_MS) : undefined
    // Near the scrolling box's top or bottom edge: scroll it, faster the closer.
    const tick = () => {
      raf = 0
      const d = ref.current
      if (!d?.active || !box) return
      const r = box.getBoundingClientRect()
      const v = lastY < r.top + EDGE ? -(r.top + EDGE - lastY) : lastY > r.bottom - EDGE ? lastY - (r.bottom - EDGE) : 0
      if (!v) return
      box.scrollTop += Math.max(-14, Math.min(14, v / 3))
      const over = overIndex(d, lastY)
      if (over !== d.over) set({ ...d, over })
      raf = requestAnimationFrame(tick)
    }
    const move = (e: PointerEvent) => {
      const d = ref.current
      if (!d || e.pointerId !== d.pointerId) return
      lastY = e.clientY
      if (!d.active) {
        const far = Math.hypot(e.clientX - d.x, e.clientY - d.y)
        // A finger that moves before the hold is a scroll; a mouse starts after a few pixels.
        if (d.touch) return void (far > SLOP && set(null))
        if (Math.abs(e.clientY - d.y) < MOUSE_START) return
        e.preventDefault()
        return activate(d, e.clientY)
      }
      e.preventDefault()
      const over = overIndex(d, e.clientY)
      if (over !== d.over) set({ ...d, over })
      if (!raf) raf = requestAnimationFrame(tick)
    }
    // While a finger drags, the page does not scroll under it.
    const touchmove = (e: TouchEvent) => {
      if (ref.current?.active) e.preventDefault()
    }
    const up = (e: PointerEvent) => {
      const d = ref.current
      if (!d || e.pointerId !== d.pointerId) return
      set(null)
      if (!d.active) return
      swallow.current = true
      setTimeout(() => (swallow.current = false), 0)
      dropRef.current(d.id, overIndex(d, e.clientY))
    }
    const cancel = (e: PointerEvent) => {
      if (ref.current && e.pointerId === ref.current.pointerId) set(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !ref.current) return
      e.preventDefault()
      e.stopPropagation()
      set(null)
    }
    // The menu a held finger would open (iOS, Android) is not wanted while dragging.
    const menu = (e: Event) => ref.current && e.preventDefault()
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('touchmove', touchmove, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key, true)
    window.addEventListener('contextmenu', menu, true)
    return () => {
      clearTimeout(hold)
      cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('touchmove', touchmove)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('contextmenu', menu, true)
    }
  }, [!!drag]) // eslint-disable-line react-hooks/exhaustive-deps
  /** The click that ends a drag does not also open the agent. */
  const clickCapture = (e: React.MouseEvent) => {
    if (swallow.current) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
  return { drag: drag?.active ? drag : null, pending: drag, start, clickCapture }
}
