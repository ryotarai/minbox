// A task's details in a floating card beside its sidebar row (desktop with a mouse only: never on a touch
// screen or the phone). Hovering a task row (or focusing it from the keyboard) for 400 ms opens it to the
// right of the sidebar (flipped left / shifted to stay on screen); the pointer can move into it; leaving
// both closes it after 150 ms; Esc, a press, a context menu, a drag (HTML5 or the agent reorder's pointer drag) or a scroll close it. One at a time.
//
// It reads what the sidebar already has (the Board: title, status, agent, project, summary, checklist, the
// newest agent line) plus two things fetched once per task and kept for the session, refetched on their
// events: the task's cached Catch up (GET /api/v3/catchup: never /watch or /refresh, so a hover never
// starts a summary; none yet says so) and, when it has any, its open requests (for the first one's title).
//
// The card is a tooltip (role tooltip, aria-describedby on the row while it shows): it holds no controls
// and never takes focus, so there is nothing to trap and Tab moves on through the sidebar.
//
// Mounted once by the sidebar (SidebarTree), it finds rows by event delegation ([data-testid=sb-task]
// with data-task in .sb-tree-wrap), so the rows themselves carry no handlers of their own.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../lib/app'
import { IconGoal } from '../components/icons'
import { ago, leaves, plainText, STATUS_LABEL, type Board, type BoardTask, type TaskStatus } from './data'
import { taskOwner } from './parts'
import { BoldText, catchupApi, type CatchupState } from './CatchupPane'
import { requestsApi, type Request } from './requestData'
import './hovercard.css'

const OPEN_MS = 400
/** Moving on to another row while a card shows: it follows sooner. */
const SWITCH_MS = 200
const CLOSE_MS = 150
const ROW = '.sb-tree-wrap [data-testid="sb-task"][data-task]'
const FINE = '(hover: hover) and (pointer: fine)'

const TONE: Record<TaskStatus, string> = { needs_you: 'wait', working: 'work', blocked: 'bad', done: 'ok' }

// ---- what is fetched: per task, for the session ----

type Extra = { catchup?: CatchupState | null; requests?: Request[] }
const cache = new Map<string, Extra>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((f) => f())
const inflight = new Set<string>()

function load(id: string, what: 'catchup' | 'requests') {
  const key = what + ':' + id
  if (inflight.has(key)) return
  inflight.add(key)
  const p: Promise<Partial<Extra>> =
    what === 'catchup'
      ? catchupApi.get({ kind: 'task', id }).then((c) => ({ catchup: c }), () => ({ catchup: null }))
      : requestsApi.list({ task: id, status: 'open' }).then((r) => ({ requests: (r.requests ?? []).sort((a, b) => (a.created_at < b.created_at ? -1 : 1)) }), () => ({ requests: [] }))
  void p.then((v) => {
    inflight.delete(key)
    cache.set(id, { ...cache.get(id), ...v })
    changed()
  })
}

/** The task's catch up and open requests: from the cache, loaded when missing (requests only when the
 *  Board counts any), dropped and loaded again on their events. */
function useExtra(id: string, requests: number): Extra {
  const [, bump] = useState(0)
  useEffect(() => {
    const f = () => bump((n) => n + 1)
    listeners.add(f)
    return () => void listeners.delete(f)
  }, [])
  const x = cache.get(id)
  useEffect(() => {
    if (x?.catchup === undefined) load(id, 'catchup')
    if (requests > 0 && x?.requests === undefined) load(id, 'requests')
  })
  return x ?? {}
}

let watching = false
/** The events that make a cached entry old (registered once, for the session). */
function watchEvents() {
  if (watching) return
  watching = true
  window.addEventListener('minbox:catchup', (e) => {
    const th = (e as CustomEvent<{ thread_id?: string }>).detail?.thread_id ?? ''
    if (!th.startsWith('task:')) return
    const x = cache.get(th.slice(5))
    if (x) delete x.catchup
    changed()
  })
  window.addEventListener('minbox:requests', () => {
    for (const x of cache.values()) delete x.requests
    changed()
  })
}

// ---- open and close ----

type Open = { id: string; el: HTMLElement }

/** Rows of the sidebar get the card; it is not mounted on the phone and never opens without a mouse. */
export function TaskHoverCard({ board }: { board: Board | null }) {
  const { isPhone } = useApp()
  const [fine, setFine] = useState(() => typeof matchMedia === 'function' && matchMedia(FINE).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia(FINE)
    const on = () => setFine(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  if (isPhone || !fine) return null
  return <HoverCardHost board={board} />
}

function HoverCardHost({ board }: { board: Board | null }) {
  const [open, setOpen] = useState<Open | null>(null)
  const openRef = useRef<Open | null>(null)
  openRef.current = open
  const cardRef = useRef<HTMLDivElement>(null)
  const id = useId()

  useEffect(() => {
    watchEvents()
    let openT: ReturnType<typeof setTimeout> | undefined
    let closeT: ReturnType<typeof setTimeout> | undefined
    let pending: HTMLElement | null = null
    let pressed = false
    let dragging = false
    /** The row Esc closed the card on: not again until the pointer or focus leaves it. */
    let hushed: HTMLElement | null = null
    const rowOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>(ROW) : null)
    const inCard = (t: EventTarget | null) => t instanceof Node && !!cardRef.current?.contains(t)
    // Agent reorder (agentOrder.ts) drags with pointer events, not HTML5 drag: the Agent view carries
    // data-dragging while an agent is held or dragged, and no card opens then.
    const blocked = () =>
      pressed || dragging || !!document.querySelector('[role="menu"], [data-menu-open], .sb-agents[data-dragging]')
    const cancelOpen = () => {
      clearTimeout(openT)
      pending = null
    }
    const cancelClose = () => clearTimeout(closeT)
    const close = () => {
      cancelOpen()
      cancelClose()
      setOpen(null)
    }
    const later = () => {
      cancelClose()
      if (openRef.current) closeT = setTimeout(() => setOpen(null), CLOSE_MS)
    }
    const want = (row: HTMLElement) => {
      cancelClose()
      if (openRef.current?.el === row || pending === row) return
      cancelOpen()
      if (blocked() || hushed === row) return
      pending = row
      openT = setTimeout(
        () => {
          pending = null
          const tid = row.dataset.task
          if (!tid || !row.isConnected || blocked()) return
          setOpen({ id: tid, el: row })
        },
        openRef.current ? SWITCH_MS : OPEN_MS,
      )
    }
    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      if (inCard(e.target)) return cancelClose()
      const row = rowOf(e.target)
      if (hushed && row !== hushed) hushed = null
      if (row) return want(row)
      cancelOpen()
      later()
    }
    const onOut = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.relatedTarget) return
      // Out of the window.
      hushed = null
      cancelOpen()
      later()
    }
    const onFocusIn = (e: FocusEvent) => {
      const row = rowOf(e.target)
      if (hushed && row !== hushed) hushed = null
      if (row && row.matches(':focus-visible')) return want(row)
      if (!inCard(e.target)) {
        cancelOpen()
        if (openRef.current && document.activeElement !== openRef.current.el) later()
      }
    }
    const onFocusOut = (e: FocusEvent) => {
      // Focus left the page (or went nowhere): a card opened from the keyboard goes.
      if (!e.relatedTarget && rowOf(e.target) && openRef.current?.el === e.target && !openRef.current.el.matches(':hover')) close()
    }
    const onDown = (e: PointerEvent) => {
      pressed = true
      if (inCard(e.target)) return
      // A row pressed (opened): its card waits until the pointer leaves it.
      hushed = rowOf(e.target)
      close()
    }
    const onUp = () => {
      pressed = false
    }
    const onDragStart = () => {
      dragging = true
      close()
    }
    const onDragEnd = () => {
      dragging = false
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') {
        // Shift+F10 / the menu key open the row's menu.
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) close()
        return
      }
      if (!openRef.current && !pending) return
      hushed = openRef.current?.el ?? pending
      if (openRef.current) e.stopPropagation()
      close()
    }
    const onScroll = (e: Event) => {
      if (inCard(e.target)) return
      if (openRef.current || pending) close()
    }
    const onAway = () => close()
    const cap = { capture: true }
    document.addEventListener('pointerover', onOver)
    document.addEventListener('pointerout', onOut)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
    document.addEventListener('pointerdown', onDown, cap)
    document.addEventListener('pointerup', onUp, cap)
    document.addEventListener('pointercancel', onUp, cap)
    document.addEventListener('dragstart', onDragStart, cap)
    document.addEventListener('dragend', onDragEnd, cap)
    document.addEventListener('drop', onDragEnd, cap)
    document.addEventListener('contextmenu', onAway, cap)
    window.addEventListener('keydown', onKey, cap)
    window.addEventListener('scroll', onScroll, cap)
    window.addEventListener('resize', onAway)
    window.addEventListener('blur', onAway)
    return () => {
      cancelOpen()
      cancelClose()
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('pointerout', onOut)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', onFocusOut)
      document.removeEventListener('pointerdown', onDown, cap)
      document.removeEventListener('pointerup', onUp, cap)
      document.removeEventListener('pointercancel', onUp, cap)
      document.removeEventListener('dragstart', onDragStart, cap)
      document.removeEventListener('dragend', onDragEnd, cap)
      document.removeEventListener('drop', onDragEnd, cap)
      document.removeEventListener('contextmenu', onAway, cap)
      window.removeEventListener('keydown', onKey, cap)
      window.removeEventListener('scroll', onScroll, cap)
      window.removeEventListener('resize', onAway)
      window.removeEventListener('blur', onAway)
    }
  }, [])

  // The row says what describes it while the card shows (the row re-rendered: the same task's new row).
  const task = open ? board?.tasks.find((t) => t.id === open.id) : undefined
  let el = open?.el ?? null
  if (open && el && !el.isConnected) el = document.querySelector<HTMLElement>(`${ROW}[data-task="${CSS.escape(open.id)}"]`)
  useEffect(() => {
    if (open && (!el || !task)) setOpen(null)
  }, [open, el, task])
  useEffect(() => {
    if (!el) return
    el.setAttribute('aria-describedby', id)
    return () => el.removeAttribute('aria-describedby')
  }, [el, id])

  if (!open || !el || !task) return null
  return <Card ref={cardRef} id={id} t={task} anchor={el} />
}

// ---- the card ----

const NEXT_STEPS = 4

function Card({ ref, id, t, anchor }: { ref: React.RefObject<HTMLDivElement | null>; id: string; t: BoardTask; anchor: HTMLElement }) {
  const { sessions, projects } = useApp()
  const extra = useExtra(t.id, t.requests ?? 0)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number; side: 'right' | 'left' } | null>(null)
  const zoom = (document.getElementById('root') as HTMLElement | null)?.style.zoom || ''

  const owner = taskOwner(t, sessions ?? [])
  const s = owner ? sessions?.find((x) => x.id === owner) : undefined
  const agent = s ? (s.role === 'chief' ? 'Chief' : s.name) : ''
  const project = projects?.find((p) => p.id === t.project_id)?.name ?? ''
  const when = ago(t.last_activity || t.updated_at)
  const summary = plainText(t.summary ?? '') || plainText(t.report ?? '')
  // What it needs or waits on; with open requests, those say what it needs (the reason is often the first one's title).
  const reason = t.status === 'blocked' || (t.status === 'needs_you' && !(t.requests ?? 0)) ? (t.reason ?? '') : ''
  const last = plainText(t.last_line ?? '')
  const goal = t.kind === 'goal' && (t.criteria?.length ?? 0) > 0
  const items = goal ? t.criteria : leaves(t.steps ?? [])
  const doneN = items.filter((x) => x.done).length
  const todo = items.filter((x) => !x.done)
  const nReq = t.requests ?? 0
  const firstReq = extra.requests?.[0]
  const cu = extra.catchup
  const bullets = cu?.bullets ?? []

  useLayoutEffect(() => {
    const place = () => {
      const card = ref.current
      if (!card || !anchor.isConnected) return
      const z = parseFloat(zoom || '1') || 1
      const vw = window.innerWidth / z
      const vh = window.innerHeight / z
      const m = 8
      const gap = 6
      const r = anchor.getBoundingClientRect()
      const edge = (anchor.closest('.sb-tree-wrap') ?? anchor).getBoundingClientRect()
      const w = card.offsetWidth
      const h = Math.min(card.scrollHeight, vh - 2 * m)
      let left = edge.right / z + gap
      let side: 'right' | 'left' = 'right'
      if (left + w > vw - m) {
        // No room beside the sidebar: before the row, else over it at the screen's edge.
        side = 'left'
        left = Math.max(m, r.left / z - gap - w)
      }
      // The card's title level with the row's (its padding above it).
      let top = r.top / z - 10
      top = Math.max(m, Math.min(top, vh - m - h))
      setPos((p) => (p && p.left === left && p.top === top && p.maxHeight === vh - 2 * m && p.side === side ? p : { left, top, maxHeight: vh - 2 * m, side }))
    }
    place()
  })

  const word = { label: STATUS_LABEL[t.status], tone: TONE[t.status] }
  return createPortal(
    <div
      ref={ref}
      id={id}
      role="tooltip"
      className="thc"
      data-testid="task-hovercard"
      data-task={t.id}
      data-side={pos?.side}
      data-shown={pos ? '' : undefined}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, maxHeight: pos?.maxHeight, zoom: zoom || undefined }}
    >
      <div className="thc-title" data-testid="thc-title">
        {t.kind === 'goal' && <IconGoal size={13} className="thc-goal" aria-hidden />}
        <span>{t.title}</span>
      </div>
      <div className="thc-meta" data-testid="thc-meta">
        <span className={'thc-st thc-' + word.tone + (t.status === 'working' ? ' shimmer-work' : '')} data-testid="thc-status">
          {word.label}
        </span>
        {agent && <span>{agent}</span>}
        {project && <span>{project}</span>}
        {when && <span data-testid="thc-when">{when === 'now' ? 'updated just now' : `updated ${when} ago`}</span>}
      </div>
      {(reason || summary) && (
        <div className="thc-lead">
          {reason && (
            <p className="thc-reason" data-testid="thc-reason">
              {reason}
            </p>
          )}
          {summary && summary !== reason && (
            <p className="thc-sum" data-testid="thc-summary">
              {summary}
            </p>
          )}
        </div>
      )}
      {nReq > 0 && (
        <section className="thc-sec" data-testid="thc-requests">
          <h3 className="thc-h">
            <span className="thc-wait">Open requests</span>
            <span className="thc-n">{nReq}</span>
          </h3>
          {firstReq && <p className="thc-req">{firstReq.title || firstReq.command}</p>}
        </section>
      )}
      {items.length > 0 && (
        <section className="thc-sec" data-testid="thc-checklist">
          <h3 className="thc-h">
            <span>{goal ? 'Criteria' : 'Checklist'}</span>
            <span className="thc-n" data-testid="thc-progress">
              {doneN}/{items.length}
            </span>
          </h3>
          {todo.length === 0 ? (
            <p className="thc-quiet">All done</p>
          ) : (
            <ul className="thc-steps">
              {todo.slice(0, NEXT_STEPS).map((x, i) => (
                <li key={i} className={i === 0 && !goal && t.status !== 'done' ? 'doing' : ''} data-testid="thc-step">
                  <span className="thc-ck" aria-hidden />
                  <span>{x.text}</span>
                </li>
              ))}
              {todo.length > NEXT_STEPS && <li className="thc-more">{todo.length - NEXT_STEPS} more to do</li>}
            </ul>
          )}
        </section>
      )}
      <section className="thc-sec" data-testid="thc-catchup" data-status={cu === undefined ? 'loading' : bullets.length ? (cu?.status ?? '') : 'none'}>
        <h3 className="thc-h">
          <span>Catch up</span>
          {bullets.length > 0 && cu?.updated_at && <span className="thc-n">{ago(cu.updated_at) === 'now' ? 'just now' : ago(cu.updated_at) + ' ago'}</span>}
        </h3>
        {bullets.length > 0 ? (
          <ul className="thc-cu">
            {bullets.map((b, i) => (
              <li key={i}>
                <BoldText text={b} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="thc-quiet">{cu === undefined ? 'Loading…' : 'No catch up yet'}</p>
        )}
      </section>
      {last && last !== summary && (
        <section className="thc-sec" data-testid="thc-last">
          <h3 className="thc-h">
            <span>Last message</span>
          </h3>
          <p className="thc-lastline">{last}</p>
        </section>
      )}
    </div>,
    document.body,
  )
}
