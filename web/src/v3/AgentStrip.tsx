// The agent strip (owner request, 2026-12-02): every agent side by side at the top of the sidebar, under the
// row of the summary / density / filter and above the list, when the list is grouped by Status or None (by
// Agent the list's own agent rows already are the agents: no strip). One item per agent (not archived, not
// Chief, not a shell) in the person's order (agentOrder.ts: placedOrder), each a round mark with the
// agent's initials and its name under it, cut with an ellipsis. A click (a tap) opens the agent's stream,
// as its row does; the open agent's item (its stream or one of its tasks) is the selected one, the only
// one with a fill. A small dot on the mark says what the agent's row says with its dot: blue while it
// works, amber while something waits on the person; nothing when idle (no status words, no counts).
//
// It scrolls sideways when the agents do not fit: a trackpad's two-finger swipe, a finger's swipe and
// Shift + the mouse wheel; no visible scrollbar; items snap. overscroll-behavior-x: contain keeps a swipe
// at either end from becoming the browser's back / forward. One Tab stop (the selected item, else the
// first), ← → Home End move along it (roving tabindex), and the focused item is brought into view.
// Turned off in the filter menu ("Agents across the top") or the sidebar chooser (layout v3SbNoStrip).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../api'
import { useApp } from '../lib/app'
import { initials } from '../lib/format'
import type { Board } from './data'
import { useAgentLists } from './AgentNav'
import { placedOrder } from './agentOrder'
import { needsYouOf } from './taskState'
import { needsYouTitle, type NeedsYou } from './needsYou'
import { taskOwner, useNav } from './parts'

export function AgentStrip({ board }: { board: Board | null }) {
  const { sessions, route } = useApp()
  const nav = useNav()
  const { agents } = useAgentLists()
  const list = useMemo(() => placedOrder(agents), [agents])
  const ny = useMemo(() => needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent, [board, sessions])
  const sel = route.view === 'agent' && route.s ? route.s : null
  const ref = useRef<HTMLDivElement>(null)
  // The roving Tab stop: the item last focused, else the selected one, else the first.
  const [stop, setStop] = useState<string | null>(null)
  const tabId = list.some((a) => a.id === stop) ? stop : list.some((a) => a.id === sel) ? sel : (list[0]?.id ?? null)

  // Shift + a mouse wheel scrolls it sideways (where the browser does not already turn it into deltaX).
  // Non-passive: the page must not scroll too.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const on = (e: WheelEvent) => {
      if (!e.shiftKey || e.deltaX !== 0 || e.deltaY === 0 || el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  }, [])

  // Which ends have more past them (data-more: l, r, both): the edge fades there, the only sign that it
  // scrolls (no scrollbar).
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const set = () => {
      const l = el.scrollLeft > 1
      const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      const v = l && r ? 'both' : l ? 'l' : r ? 'r' : ''
      if ((el.dataset.more ?? '') !== v) {
        if (v) el.dataset.more = v
        else delete el.dataset.more
      }
    }
    set()
    el.addEventListener('scroll', set, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(set) : null
    ro?.observe(el)
    return () => {
      el.removeEventListener('scroll', set)
      ro?.disconnect()
    }
  }, [list.length])

  // The selected agent's item in view (only along the strip: never scrolls the page or the list).
  useEffect(() => {
    if (sel) reveal(ref.current, sel, false)
  }, [sel, list.length])

  if (!list.length) return null
  const focusAt = (i: number) => {
    const a = list[Math.max(0, Math.min(list.length - 1, i))]
    if (!a) return
    setStop(a.id)
    const b = ref.current?.querySelector<HTMLElement>(`[data-session="${CSS.escape(a.id)}"]`)
    b?.focus({ preventScroll: true })
    reveal(ref.current, a.id, true)
  }
  return (
    <nav className="sb-strip" data-testid="sb-strip" aria-label="Agents">
      <div ref={ref} className="sb-strip-in" data-testid="sb-strip-scroll">
        {list.map((a, i) => (
          <Item
            key={a.id}
            a={a}
            sel={sel === a.id}
            tab={tabId === a.id}
            asks={ny.get(a.id)}
            onOpen={() => nav.agent(a.id)}
            onFocus={() => setStop(a.id)}
            onKey={(e) => {
              const k = e.key
              if (e.altKey || e.metaKey || e.ctrlKey) return
              const to = k === 'ArrowRight' ? i + 1 : k === 'ArrowLeft' ? i - 1 : k === 'Home' ? 0 : k === 'End' ? list.length - 1 : null
              if (to == null) return
              e.preventDefault()
              focusAt(to)
            }}
          />
        ))}
      </div>
    </nav>
  )
}

/** Scrolls the strip so the agent's item is whole in view (smooth for a key press). */
function reveal(el: HTMLElement | null, id: string, smooth: boolean) {
  const it = el?.querySelector<HTMLElement>(`[data-session="${CSS.escape(id)}"]`)
  if (!el || !it) return
  const pad = 8
  const l = it.offsetLeft - el.offsetLeft
  const r = l + it.offsetWidth
  const to = l - pad < el.scrollLeft ? l - pad : r + pad > el.scrollLeft + el.clientWidth ? r + pad - el.clientWidth : null
  if (to == null) return
  const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollTo({ left: Math.max(0, to), behavior: smooth && !reduce ? 'smooth' : 'auto' })
}

function Item({ a, sel, tab, asks, onOpen, onFocus, onKey }: { a: Session; sel: boolean; tab: boolean; asks?: NeedsYou; onOpen: () => void; onFocus: () => void; onKey: (e: React.KeyboardEvent) => void }) {
  const waits = (asks?.total ?? 0) > 0
  const working = a.status === 'working'
  // The agent row's dot, but only when it says something: working, or waiting on the person.
  const dot = working ? 'd-work v-live' : waits ? 'd-wait' : ''
  const state = working ? 'Working' : waits ? needsYouTitle(asks!) : ''
  return (
    <button
      type="button"
      className={'sb-strip-it' + (sel ? ' sel' : '')}
      data-testid="sb-strip-agent"
      data-session={a.id}
      data-state={working ? 'working' : waits ? 'needs' : undefined}
      aria-current={sel || undefined}
      aria-label={state ? `${a.name}, ${state}` : a.name}
      title={a.name}
      tabIndex={tab ? 0 : -1}
      onClick={onOpen}
      onFocus={onFocus}
      onKeyDown={onKey}
    >
      <span className="sb-strip-av" aria-hidden="true">
        {initials(a.name) || '?'}
        {dot && <span className={'v-dot sb-strip-dot ' + dot} data-testid="sb-strip-dot" />}
      </span>
      <span className="sb-strip-nm" aria-hidden="true">
        {a.name}
      </span>
    </button>
  )
}
