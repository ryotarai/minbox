// The Catch up / Actions for an agent's stream (target: that session) or a task (target: that task), in
// one of two hosts, the same sections and cards in both (no screen has its own):
//  - the pane (CatchupPane) between the sidebar and the conversation, where there is room for it (a
//    desktop; a tablet with room beside its Tasks pane);
//  - the dock (ActionsDock, CatchupLine) where there is not (a phone, a narrow tablet): the Catch up as
//    one line at the top of the conversation, the Actions as a sheet attached to the reply box. The dock
//    shows only this target's requests ("N waiting elsewhere ›" for the rest), folds to a pill while the
//    person types, and its cards are compact (choices past three behind "+N more", the reasons behind
//    "Why?", a long body folded to its first line with Details). The phone's home has the same sheet for
//    every open request (scope all).
//  - Catch up: the helper agent's 1-4 bullets on where it stands (GET /api/v3/catchup), refetched on
//    the server's "catchup" events for this target; while the pane shows, it is watched (POST
//    /api/v3/catchup/watch on mount and every 30 s), so the server keeps it current. Refresh asks now.
//  - Actions: the target's open requests from useOpenActions (never a list of its own): questions
//    answered by a click on a choice (multi: ticks + Send; text: a box + Send), the rest to confirm
//    (an action: Done, an approval: Approve, a command: Allow / Deny, never allowed by itself). A
//    one-click answer is held 5 s ("Sent · Undo") before it goes, sent at once if the card goes away
//    first. "Add note" adds a note for the agent to any answer (a pick-one choice then waits for Send).
//    Every answer names the version it saw; one that changed meanwhile (409) reloads the list and says so.
//    An auto question counts down to when minbox answers it with the recommended choice, unless
//    "Wait for me" stops it. "Snooze" (Snooze.tsx) hides one until a time (its countdown paused); the
//    snoozed ones are listed at the end of the list button's menu ("Snoozed (N)", with Unsnooze).
// While it shows, the conversation has no answer bar of its own (the requests are answered here).
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError, call } from '../api'
import { renderMarkdown } from '../lib/markdown'
import { useApp } from '../lib/app'
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconList, IconRefresh } from '../components/icons'
import { isTyping } from '../lib/hotkeys'
import { useSwipePager, type SwipeDir } from './useSwipePager'
import { ago, v3, type Board } from './data'
import { needsYouOf } from './taskState'
import { needsYouTitle } from './needsYou'
import { taskOwner, useNav } from './parts'
import { useOpenActions } from './openActions'
import { ChiefProposalBar } from './ChiefProposal'
import { autoAtMs, requestsApi, type Request } from './requestData'
import { backWords, SnoozeButton, useSnooze } from './Snooze'
import { openRef } from './refs'
import './catchup.css'

export type CatchupTarget = { kind: 'session' | 'task'; id: string }
/** Whose requests the Actions show: a target's, or every open one (the phone's home). */
export type ActionsScope = CatchupTarget | { kind: 'all' }

export type CatchupState = {
  target: CatchupTarget
  bullets: string[]
  status: 'fresh' | 'stale' | 'generating' | 'unavailable' | 'error'
  stale: boolean
  generating: boolean
  error?: string
  updated_at: string | null
  checked_at: string | null
}

const q = (t: CatchupTarget) => `${t.kind === 'session' ? 'session' : 'task'}=${encodeURIComponent(t.id)}`
export const catchupApi = {
  get: (t: CatchupTarget) => call<CatchupState>('GET', '/api/v3/catchup?' + q(t)),
  watch: (t: CatchupTarget) => call<CatchupState>('POST', '/api/v3/catchup/watch?' + q(t)),
  refresh: (t: CatchupTarget) => call<CatchupState>('POST', '/api/v3/catchup/refresh?' + q(t)),
}

/** The pane's width (the design's 340–380). */
export const CATCHUP_W = 360
/** Its edge drags between these. */
export const CATCHUP_MIN = 280
export const CATCHUP_MAX = 560
/** The conversation keeps at least this much beside it, else the pane does not show. */
export const CATCHUP_MIN_CONV = 480

/** The target's Catch up: loaded, watched every 30 s while shown, reloaded on its "catchup" events. */
export function useCatchup(t: CatchupTarget) {
  const [st, setSt] = useState<CatchupState | null>(null)
  const [failed, setFailed] = useState(false)
  const key = t.kind + ':' + t.id
  const seq = useRef(0)
  const take = useCallback(
    (p: Promise<CatchupState>) => {
      const n = ++seq.current
      p.then((v) => {
        if (n !== seq.current) return
        setSt(v)
        setFailed(false)
      }).catch(() => n === seq.current && setFailed(true))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )
  useEffect(() => {
    setSt(null)
    setFailed(false)
    take(catchupApi.watch(t))
    const iv = setInterval(() => document.visibilityState === 'visible' && take(catchupApi.watch(t)), 30_000)
    let timer: ReturnType<typeof setTimeout> | null = null
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ session_id?: string; thread_id?: string }>).detail ?? {}
      const mine = t.kind === 'session' ? d.session_id === t.id : d.thread_id === 'task:' + t.id
      if (!mine) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => take(catchupApi.get(t)), 80)
    }
    window.addEventListener('minbox:catchup', on)
    return () => {
      clearInterval(iv)
      if (timer) clearTimeout(timer)
      window.removeEventListener('minbox:catchup', on)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const refresh = () => take(catchupApi.refresh(t))
  return { st, failed, refresh }
}

/** Only **bold** of Markdown: the rest is the text as written. */
export function BoldText({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g)
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <Fragment key={i}>{p}</Fragment>))}
    </>
  )
}

/** "This changed — refreshed": an answer refused as stale (409), the list loaded again (for 4 s). */
export function useChangedNote(reload: () => void) {
  const [note, setNote] = useState('')
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(noteTimer.current), [])
  const changed = () => {
    reload()
    setNote('This changed — refreshed')
    clearTimeout(noteTimer.current)
    noteTimer.current = setTimeout(() => setNote(''), 4000)
  }
  return { note, changed }
}

export function CatchupPane({ target, name, board }: { target: CatchupTarget; /** The agent's name or the task's title (the heading's note). */ name: string; /** For the head's count (Needs you, in its one unit). */ board?: Board | null }) {
  const actions = useOpenActions()
  const { sessions } = useApp()
  // Oldest first: the one that has waited longest comes first (the pager opens on it).
  const isMine = (r: Request) => (target.kind === 'session' ? r.session_id === target.id : r.task_id === target.id)
  const mine = (actions.requests ?? []).filter(isMine).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
  const snoozed = actions.snoozed.filter(isMine)
  const { note, changed } = useChangedNote(actions.reload)
  // The head counts what waits on the person here as the sidebar does (needsYou.ts).
  const ny = board ? (target.kind === 'session' ? needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent : needsYouOf(board).byTask).get(target.id) : undefined
  const count = ny ? ny.total : mine.length
  return (
    <aside className="cu-pane" data-testid="catchup-pane" data-target-kind={target.kind} data-target={target.id} aria-label={`Catch up and actions for ${name}`}>
      <CatchupSection key={target.kind + target.id} target={target} name={name} />
      <section className="cu-sec cu-actions" aria-label="Actions" data-testid="cu-actions">
        <div className="cu-h">
          <span>ACTIONS</span>
          <span className="cu-hn" data-testid="cu-actions-count" data-n={count} title={ny ? needsYouTitle(ny) : undefined}>
            {actions.requests && count ? count : ''}
          </span>
        </div>
        {note && (
          <div className="cu-note" role="status" data-testid="cu-changed">
            {note}
          </div>
        )}
        <ActionsPager key={target.kind + ':' + target.id} loaded={actions.requests !== null} requests={mine} snoozed={snoozed} scope={target} onDone={actions.reload} onConflict={changed} />
      </section>
    </aside>
  )
}

const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Whether the person is typing in a reply box (the dock folds to a pill then). */
function useComposerFocus(): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const check = () => setOn(!!(document.activeElement as HTMLElement | null)?.matches?.('textarea[data-composer]'))
    const later = () => setTimeout(check, 0)
    document.addEventListener('focusin', check)
    document.addEventListener('focusout', later)
    return () => {
      document.removeEventListener('focusin', check)
      document.removeEventListener('focusout', later)
    }
  }, [])
  return on
}

/**
 * The Actions in the dock host (see the top of this file): a sheet at the bottom of the conversation, above
 * the reply box, with the pane's pager and cards (compact). Only the scope's requests: with none left here,
 * no card, only "N waiting elsewhere ›" while something waits elsewhere (a tap opens the phone's home,
 * where every one is; on a tablet the next one, where it is), and nothing when nothing waits anywhere. It
 * never moves on to another agent's request by itself. While the person types it folds to a pill.
 * prefer: a request to show first (a link to it).
 */
export function ActionsDock({ scope, prefer = null }: { scope: ActionsScope; prefer?: string | null }) {
  const app = useApp()
  const nav = useNav()
  const actions = useOpenActions()
  const { note, changed } = useChangedNote(actions.reload)
  const isMine = (r: Request) => (scope.kind === 'all' ? true : scope.kind === 'session' ? r.session_id === scope.id : r.task_id === scope.id)
  const open = (actions.requests ?? []).filter((r) => r.status === 'open')
  // Oldest first, as the pane: the one that has waited longest comes first.
  const mine = open.filter(isMine).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
  const away = open.filter((r) => !isMine(r))
  const snoozed = actions.snoozed.filter(isMine)
  const [shown, setShown] = useState<string | null>(null)
  const typing = useComposerFocus()
  const [peek, setPeek] = useState(false)
  useEffect(() => setPeek(false), [typing])
  // A link to a request (the history's "Open", #r=…): unfolded to show it.
  useEffect(() => {
    const on = () => setPeek(true)
    window.addEventListener('minbox:reveal-request', on)
    return () => window.removeEventListener('minbox:reveal-request', on)
  }, [])
  const dock = useMemo(() => ({ away: away.length, prefer, onShow: setShown }), [away.length, prefer])
  if (!mine.length) {
    if (!away.length && !note) return null
    return (
      <div className="cu-dock" data-testid="action-dock" data-empty data-away={away.length || undefined}>
        {away.length > 0 && (
          <button type="button" className="cu-away" data-testid="dock-elsewhere" onClick={() => (app.isPhone ? nav.home() : void openRef(away[0]!.id, app, true))}>
            <span className="cu-awayn">{away.length} waiting</span> elsewhere
            <IconChevronRight size={12} aria-hidden />
          </button>
        )}
        {note && (
          <div className="cu-note" role="status" data-testid="cu-changed">
            {note}
          </div>
        )}
      </div>
    )
  }
  const pill = typing && !peek
  return (
    <div className={'cu-dock' + (pill ? ' pill' : '')} data-testid="action-dock" data-scope={scope.kind} data-request={pill ? undefined : (shown ?? undefined)} data-folded={pill || undefined}>
      {pill && (
        <button type="button" className="cu-pill" data-testid="dock-pill" onPointerDown={(e) => e.preventDefault()} onClick={() => setPeek(true)}>
          <span className="cu-pillmark">?</span> {mine.length} waiting <IconChevronDown size={12} style={{ transform: 'rotate(180deg)' }} aria-hidden />
        </button>
      )}
      <div className="cu-dockbody" hidden={pill}>
        {note && (
          <div className="cu-note" role="status" data-testid="cu-changed">
            {note}
          </div>
        )}
        <ActionsPager key={scope.kind === 'all' ? 'all' : scope.kind + ':' + scope.id} loaded={actions.requests !== null} requests={mine} snoozed={snoozed} scope={scope} onDone={actions.reload} onConflict={changed} dock={dock} />
      </div>
    </div>
  )
}

const CU_LINE_KEY = 'minbox:v3-phone-catchup'

/** The Catch up in the dock host: at the top of the conversation, folded to its first line (the default)
 *  or its bullets, as the person last left it. Watched while it shows, as the pane's. */
export function CatchupLine({ target }: { target: CatchupTarget }) {
  const { st, refresh } = useCatchup(target)
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(CU_LINE_KEY) === 'open'
    } catch {
      return false
    }
  })
  const toggle = () => {
    setOpen(!open)
    try {
      localStorage.setItem(CU_LINE_KEY, open ? 'folded' : 'open')
    } catch {
      /* storage off */
    }
  }
  const bullets = st?.bullets ?? []
  const status = st?.status
  if (!bullets.length || status === 'unavailable') return null
  const when = st?.updated_at ? ago(st.updated_at) : ''
  return (
    <section className={'cu-line' + (open ? ' open' : '')} data-testid="catchup-line" data-status={status} aria-label="Catch up">
      <div className="cu-lineh">
        <button type="button" className="cu-linet" data-testid="catchup-line-toggle" aria-expanded={open} onClick={toggle}>
          <span className="cu-linel">CATCH UP</span>
          {!open && (
            <span className="cu-lineone" data-testid="catchup-line-text">
              <BoldText text={bullets[0]!} />
            </span>
          )}
          {open && when && <span className="cu-linew">{when === 'now' ? 'just now' : when + ' ago'}</span>}
          {status === 'generating' && <span className="cu-spin" role="status" aria-label="Writing the catch-up" />}
          <IconChevronDown size={14} className={'cu-linechev' + (open ? ' open' : '')} aria-hidden />
        </button>
        {open && (
          <button type="button" className="cu-iconbtn" data-testid="catchup-line-refresh" aria-label="Refresh the catch-up" disabled={status === 'generating'} onClick={refresh}>
            <IconRefresh size={12} />
          </button>
        )}
      </div>
      {open && (
        <ul className={'cu-bullets' + (status === 'stale' || status === 'generating' ? ' old' : '')} data-testid="cu-bullets">
          {bullets.map((b, i) => (
            <li key={i} data-testid="cu-bullet">
              <BoldText text={b} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The kind as the cards' meta line words it. */
const kindWord = (r: Pick<Request, 'kind'>) => (r.kind === 'question' ? 'Question' : r.kind === 'command' ? 'Command' : r.kind === 'approval' ? 'Approval' : 'To confirm')

/**
 * The target's open requests one at a time: ‹ / › (and [ / ], ← / → while the pane has focus and no
 * text field does; a sideways two-finger trackpad swipe or finger swipe, useSwipePager.ts) step through them, "2 of 5" says where; the list button lists them all to jump to one.
 * No wrap: at the ends the arrow is off, so "1 of 5" is always the oldest. It opens on the first (the
 * oldest: it has waited longest). An answer from here moves on (the one after it, else the one before;
 * none: "Nothing to answer."); one closed elsewhere does the same and says "Answered elsewhere". New
 * requests join the end without moving the one shown.
 */
function ActionsPager({
  loaded,
  requests,
  snoozed,
  scope,
  onDone,
  onConflict,
  dock,
}: {
  loaded: boolean
  requests: Request[]
  /** Snoozed here: at the end of the list button's menu. */ snoozed: Request[]
  scope: ActionsScope
  onDone: () => void
  onConflict: () => void
  /** The dock host: its head line ("Needs you", "2 of 3 here · 1 more elsewhere"), compact cards, a request
   *  to show first (a link to it), and the one shown told back (the dock's data-request). */
  dock?: { away: number; prefer: string | null; onShow: (id: string | null) => void }
}) {
  const { sessions } = useApp()
  // Answered here: hidden at once (before the list reloads), so the next one shows without a beat.
  const [mineDone, setMineDone] = useState<ReadonlySet<string>>(() => new Set())
  const list = useMemo(() => requests.filter((r) => !mineDone.has(r.id)), [requests, mineDone])
  // One answered or snoozed here is hidden only until the list no longer has it: snoozed, it comes back
  // with its time (or Unsnooze) and shows again.
  useEffect(() => {
    if ([...mineDone].some((id) => !requests.some((r) => r.id === id))) setMineDone((s) => new Set([...s].filter((id) => requests.some((r) => r.id === id))))
  }, [requests, mineDone])
  const [cur, setCur] = useState<string | null>(dock?.prefer ?? null)
  useEffect(() => {
    if (dock?.prefer) setCur(dock.prefer)
  }, [dock?.prefer])
  const lastIdx = useRef(0)
  let idx = cur ? list.findIndex((r) => r.id === cur) : 0
  if (idx < 0) idx = Math.min(lastIdx.current, list.length - 1)
  const r = idx >= 0 ? list[idx] : undefined
  const [gone, setGone] = useState(false)
  const goneTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(goneTimer.current), [])
  // The one shown is kept by its id: found, remember where; gone, take its neighbour (and say why when
  // it was not answered here).
  useEffect(() => {
    if (!loaded) return
    if (cur && list.some((x) => x.id === cur)) {
      lastIdx.current = idx
      return
    }
    // Gone because it was snoozed (here or elsewhere): not "answered".
    if (cur && !mineDone.has(cur) && !snoozed.some((x) => x.id === cur)) {
      setGone(true)
      clearTimeout(goneTimer.current)
      goneTimer.current = setTimeout(() => setGone(false), 4000)
    }
    setCur(r?.id ?? null)
    if (r) lastIdx.current = idx
  }, [loaded, cur, list, idx, r, mineDone, snoozed])
  // A step with ‹ / ›, the keys or a swipe: the next card comes in from the side it was asked from.
  const enter = useRef<SwipeDir | 0>(0)
  const go = (i: number) => {
    const next = list[Math.max(0, Math.min(list.length - 1, i))]
    if (!next) return
    if (next.id !== r?.id) enter.current = i > idx ? 1 : -1
    setGone(false)
    setCur(next.id)
  }
  const [open, setOpen] = useState(false)
  const pane = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const cardEl = () => scroller.current?.firstElementChild as HTMLElement | null | undefined
  // Another item starts at its top (and slides in when it was stepped to).
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
    const dir = enter.current
    enter.current = 0
    const el = cardEl()
    if (dir && el?.animate) el.animate(reduced() ? [{ opacity: 0.4 }, { opacity: 1 }] : [{ opacity: 0, transform: `translateX(${dir * 20}px)` }, { opacity: 1, transform: 'none' }], { duration: reduced() ? 120 : 180, easing: EASE_OUT })
  }, [r?.id])
  // At an end (no wrap) a swipe gets a small rubber-band nudge, and the arrow that is off pulses.
  const nudge = (dir: SwipeDir) => {
    const el = cardEl()
    if (el?.animate && !reduced()) el.animate([{ transform: 'none' }, { transform: `translateX(${-dir * 10}px)` }, { transform: 'none' }], { duration: 240, easing: EASE_OUT })
    pane.current?.querySelector<HTMLElement>(`[data-testid="${dir > 0 ? 'cu-next' : 'cu-prev'}"]`)?.animate?.([{ opacity: 0.35 }, { opacity: 0.9 }, { opacity: 0.35 }], { duration: 300 })
  }
  // A finger's sideways drag: the card follows it (damped, more so at an end), and springs back when let go.
  const drag = (dx: number | null) => {
    const el = cardEl()
    if (!el) return
    if (dx !== null) {
      const edge = dx < 0 ? idx >= list.length - 1 : idx <= 0
      el.style.transform = `translateX(${dx * (edge ? 0.15 : 0.4)}px)`
      return
    }
    const from = el.style.transform
    el.style.transform = ''
    if (from && el.animate && !reduced()) el.animate([{ transform: from }, { transform: 'none' }], { duration: 160, easing: EASE_OUT })
  }
  useSwipePager(pane, { enabled: list.length > 1 && !open, canPrev: idx > 0, canNext: idx < list.length - 1, onStep: (d) => go(idx + d), onEdge: nudge, onDrag: drag })
  // The history's "Open" on an asking message: that one shown here, flashed.
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null)
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      if (!list.some((x) => x.id === id)) return
      setOpen(false)
      setGone(false)
      setCur(id)
      setFlash({ id, n: Date.now() })
    }
    window.addEventListener('minbox:reveal-request', on)
    return () => window.removeEventListener('minbox:reveal-request', on)
  }, [list])
  useEffect(() => {
    if (!flash) return
    const el = pane.current?.querySelector<HTMLElement>(`.cu-card[data-request="${CSS.escape(flash.id)}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'nearest' })
    el.classList.remove('cu-flash')
    void el.offsetWidth
    el.classList.add('cu-flash')
  }, [flash])
  const onKey = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || (e.target as Element).closest?.('[role="menu"]')) return
    if (e.key === '[' || e.key === 'ArrowLeft') {
      if (idx > 0) go(idx - 1)
      e.preventDefault()
    } else if (e.key === ']' || e.key === 'ArrowRight') {
      if (idx < list.length - 1) go(idx + 1)
      e.preventDefault()
    }
  }
  const answered = (id: string) => setMineDone((s) => new Set(s).add(id))
  const atFirst = idx <= 0
  const atLast = idx >= list.length - 1
  const agentOf = (x: Request) => {
    const s = sessions?.find((s) => s.id === x.session_id)
    return s ? (s.role === 'chief' ? 'Chief' : s.name) : ''
  }
  const who = (x: Request) => (scope.kind === 'task' ? agentOf(x) : scope.kind === 'all' ? [agentOf(x), x.task_title].filter(Boolean).join(' › ') : (x.task_title ?? ''))
  const onShow = dock?.onShow
  useEffect(() => onShow?.(r?.id ?? null), [r?.id, onShow])
  const compact = !!dock
  const card = (r: Request) => {
    const p = { r, onDone, onConflict, compact, agent: scope.kind === 'all' ? agentOf(r) : undefined, onAnswered: () => answered(r.id), onSnoozed: () => answered(r.id) }
    return r.kind === 'question' ? <QuestionCard key={r.id + ':' + (r.version ?? 0)} {...p} /> : <ConfirmCard key={r.id + ':' + (r.version ?? 0)} {...p} />
  }
  // The dock: nothing to show here, nothing at all (ActionsDock says what waits elsewhere).
  if (dock && !r) return null
  const here = scope.kind === 'all' ? '' : ' here'
  const bar = (list.length > 1 || snoozed.length > 0) && (
    <div className="cu-pagerbar">
      {list.length > 1 && (
        <>
          <button type="button" className="cu-iconbtn cu-step" data-testid="cu-prev" aria-label="Previous request" title="Previous ([)" aria-disabled={atFirst} onClick={() => !atFirst && go(idx - 1)}>
            <IconChevronLeft size={15} />
          </button>
          <span className="cu-pos" data-testid="cu-pos">
            {idx + 1} of {list.length}
          </span>
          <button type="button" className="cu-iconbtn cu-step" data-testid="cu-next" aria-label="Next request" title="Next (])" aria-disabled={atLast} onClick={() => !atLast && go(idx + 1)}>
            <IconChevronRight size={15} />
          </button>
        </>
      )}
      {list.length <= 1 && !dock && (
        <span className="cu-pos cu-pos-sz" data-testid="cu-snoozed-count">
          {snoozed.length} snoozed
        </span>
      )}
      <RequestList
        items={list}
        snoozed={snoozed}
        cur={r?.id ?? null}
        open={open}
        setOpen={setOpen}
        who={who}
        linkTask={scope.kind !== 'task'}
        onPick={(id) => {
          setGone(false)
          setCur(id)
        }}
      />
    </div>
  )
  return (
    <div className={'cu-pager' + (dock ? ' cu-dockpager' : '')} ref={pane} data-testid="cu-pager" onKeyDown={onKey} aria-keyshortcuts="[ ] ArrowLeft ArrowRight">
      {dock ? (
        <div className="cu-dockh">
          <span className="cu-needs">Needs you</span>
          <span className="cu-count" data-testid="dock-count">
            {list.length > 1 ? `${idx + 1} of ${list.length}${here}` : '1' + here}
            {dock.away > 0 ? ` · ${dock.away} more elsewhere` : ''}
          </span>
          {bar}
        </div>
      ) : (
        bar
      )}
      {gone && (
        <div className="cu-gone" role="status" data-testid="cu-gone">
          Answered elsewhere
        </div>
      )}
      <div className="cu-scroll" ref={scroller} data-testid="cu-actions-scroll">
        {loaded && !r && (
          <div className="cu-empty" data-testid="cu-actions-empty">
            Nothing to answer.
          </div>
        )}
        {r && card(r)}
      </div>
    </div>
  )
}

/** The list button and its menu: every open request (its title; the kind, its task or agent, how long
 *  it has waited), the one shown checked; picking one shows it. At the end, "Snoozed (N)" folds the
 *  snoozed ones (each: when it comes back, Unsnooze). ↑/↓ walk it, Esc closes it. */
function RequestList({ items, snoozed, cur, open, setOpen, who, linkTask, onPick }: { items: Request[]; snoozed: Request[]; cur: string | null; open: boolean; setOpen: (v: boolean) => void; who: (r: Request) => string; /** who names the task (an agent's pane): it links to the task. */ linkTask: boolean; onPick: (id: string) => void }) {
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const { unsnooze } = useSnooze()
  // Folded until opened (open at once when nothing else is listed).
  const [szOpen, setSzOpen] = useState(false)
  const showSz = szOpen || items.length === 0
  useEffect(() => {
    if (!open) return
    ;(menu.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu.current?.querySelector<HTMLElement>('[role^="menuitem"]'))?.focus()
    const away = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open, setOpen])
  const close = () => {
    setOpen(false)
    btn.current?.focus()
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const all = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"],[role="menuitem"]') ?? [])]
    const at = all.indexOf(document.activeElement as HTMLElement)
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : e.key === 'ArrowDown' ? Math.min(all.length - 1, at + 1) : Math.max(0, at - 1)
    all[to]?.focus()
  }
  return (
    <>
      <button ref={btn} type="button" className={'cu-iconbtn cu-listbtn' + (open ? ' on' : '')} data-testid="cu-list" aria-label={snoozed.length ? `All open requests, ${snoozed.length} snoozed` : 'All open requests'} title="All open requests" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <IconList size={15} />
      </button>
      {open && (
        <div ref={menu} className="cu-menu" role="menu" aria-label="Open requests" data-testid="cu-list-menu" onKeyDown={onKey}>
          {items.map((x) => {
            const on = x.id === cur
            const sub = who(x)
            // The row picks it (its button stretches over the row); the task's name in the meta line is
            // its own link above that, to the task (a button cannot hold a link).
            return (
              <div key={x.id} className={'cu-mi cu-mrow' + (on ? ' on' : '')} data-testid="cu-list-row" data-request={x.id}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  aria-describedby={'cu-mm-' + x.id}
                  className="cu-mib"
                  data-testid="cu-list-item"
                  data-request={x.id}
                  onClick={() => {
                    onPick(x.id)
                    close()
                  }}
                >
                  <span className="cu-mit">{x.kind === 'command' ? x.title || x.command || 'Run this command?' : x.title}</span>
                </button>
                <span className="cu-ch" id={'cu-mm-' + x.id}>
                  <span className={'cu-kind ' + (x.kind === 'question' ? 'wait' : 'work')}>{kindWord(x)}</span>
                  {sub && (linkTask ? <TaskLink r={x} role="menuitem" onGo={() => setOpen(false)} /> : <span className="cu-task">{sub}</span>)}
                  <span>{ago(x.created_at)}</span>
                </span>
              </div>
            )
          })}
          {snoozed.length > 0 && (
            <>
              {items.length > 0 && <div className="cu-msep" aria-hidden="true" />}
              <button type="button" role="menuitem" className="cu-mi cu-szhead" data-testid="cu-snoozed-head" aria-expanded={showSz} onClick={() => setSzOpen(!showSz)}>
                <span className="cu-szh">
                  Snoozed ({snoozed.length})
                  <IconChevronRight size={11} className={'sb-chev' + (showSz ? ' open' : '')} aria-hidden />
                </span>
              </button>
              {showSz &&
                snoozed.map((x) => {
                  const title = x.kind === 'command' ? x.title || x.command || 'Run this command?' : x.title
                  const sub = who(x)
                  return (
                    <div key={x.id} className="cu-szrow" data-testid="cu-snoozed-item" data-request={x.id}>
                      <span className="cu-szt">
                        <span className="cu-mit">{title}</span>
                        <span className="cu-ch">
                          <span className={'cu-kind ' + (x.kind === 'question' ? 'wait' : 'work')}>{kindWord(x)}</span>
                          {sub && (linkTask ? <TaskLink r={x} role="menuitem" onGo={() => setOpen(false)} /> : <span className="cu-task">{sub}</span>)}
                          <span data-testid="cu-snoozed-when">{backWords(x)}</span>
                        </span>
                      </span>
                      <button type="button" role="menuitem" className="cu-btn cu-unsnooze" data-testid="cu-unsnooze" aria-label={`Unsnooze: ${title}`} onClick={() => unsnooze(x)}>
                        Unsnooze
                      </button>
                    </div>
                  )
                })}
            </>
          )}
        </div>
      )}
    </>
  )
}

function CatchupSection({ target, name }: { target: CatchupTarget; name: string }) {
  const { st, failed, refresh } = useCatchup(target)
  // "updated 3m ago" stays current.
  const [, tick] = useState(0)
  useEffect(() => {
    const iv = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(iv)
  }, [])
  const status = st?.status ?? (failed ? 'error' : 'loading')
  const bullets = st?.bullets ?? []
  // It stays put above the Actions: shown whole, unless it would take more than 40% of the pane's height
  // (a short window): then it is clamped there and More shows it all (catchup.css: 40cqh), so the
  // request below always keeps the larger part. Measured again as the pane grows or shrinks.
  const [more, setMore] = useState(false)
  const [over, setOver] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    const el = list.current
    const measure = () => setOver(!!el && !more && el.scrollHeight > el.clientHeight + 1)
    measure()
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    if (el.closest('.cu-pane')) ro.observe(el.closest('.cu-pane')!)
    return () => ro.disconnect()
  }, [bullets.join('\n'), more])
  const when = st?.updated_at ? (ago(st.updated_at) === 'now' ? 'updated just now' : `updated ${ago(st.updated_at)} ago`) : ''
  let body: ReactNode = null
  if (!st && !failed) body = <div className="cu-empty">Loading…</div>
  else if (status === 'unavailable')
    body = (
      <div className="cu-empty" data-testid="cu-unavailable">
        Catch up needs a coding agent on this computer (the claude CLI, Pi or OpenCode).
      </div>
    )
  else if (!bullets.length && status !== 'generating' && status !== 'error')
    body = (
      <div className="cu-empty" data-testid="cu-empty">
        {status === 'stale' ? 'Not written yet: it is written once the conversation settles.' : 'Nothing to catch up on yet.'}
      </div>
    )
  return (
    <section className="cu-sec cu-catchup" aria-label="Catch up" data-testid="cu-catchup" data-status={status}>
      <div className="cu-h">
        <span>CATCH UP</span>
        <span className="cu-hn cu-hname" data-testid="cu-updated">
          {name}
          {when ? ' · ' + when : ''}
        </span>
        {status === 'generating' && <span className="cu-spin" data-testid="cu-generating" role="status" aria-label="Writing the catch-up" />}
        <button type="button" className="cu-iconbtn" data-testid="cu-refresh" aria-label="Refresh the catch-up" title="Rewrite it now (it also rewrites itself as new messages arrive)" disabled={status === 'generating' || status === 'unavailable'} onClick={refresh}>
          <IconRefresh size={12} />
        </button>
      </div>
      {body}
      {bullets.length > 0 && status !== 'unavailable' && (
        <ul ref={list} className={'cu-bullets' + (status === 'stale' || status === 'generating' ? ' old' : '') + (more ? '' : ' clamp')} data-testid="cu-bullets">
          {bullets.map((b, i) => (
            <li key={i} data-testid="cu-bullet">
              <BoldText text={b} />
            </li>
          ))}
        </ul>
      )}
      {(over || more) && bullets.length > 0 && status !== 'unavailable' && (
        <button type="button" className="cu-linkbtn cu-cumore" data-testid="cu-more" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? 'Less' : 'More'}
        </button>
      )}
      {status === 'stale' && bullets.length > 0 && (
        <div className="cu-small" data-testid="cu-stale">
          New messages since: it rewrites itself shortly.
        </div>
      )}
      {status === 'error' && (
        <div className="cu-small cu-err" data-testid="cu-error" title={st?.error}>
          {st ? `Could not update it${st.error ? ': ' + st.error : ''}` : 'Could not load it'}
        </div>
      )}
    </section>
  )
}

/** The answer, sent with the version this card shows; a 409 is the request changed meanwhile. failed:
 *  also told when it did not go (to undo what the card showed). */
function useAnswer(onDone: () => void, onConflict: () => void) {
  const app = useApp()
  const [busy, setBusy] = useState(false)
  const run = (p: () => Promise<unknown>, after?: () => void, failed?: () => void) => {
    if (busy) return
    setBusy(true)
    p()
      .then(() => {
        after?.()
        onDone()
      })
      .catch((e) => {
        failed?.()
        if (e instanceof ApiError && e.status === 409) onConflict()
        else app.error(e)
      })
      .finally(() => setBusy(false))
  }
  return { busy, run }
}

/** How long a one-click answer waits before it goes, so Undo can take it back (the server has no undo). */
export const HOLD_MS = 5000

type Held = { label: string; at: number; timer: ReturnType<typeof setTimeout> | null }

/**
 * A one-click answer (a pick-one choice), held HOLD_MS before it is sent: the card shows it picked with
 * "Sent · Undo"; Undo takes it back. The card going away first (the pane closed, the person moved on,
 * the page hidden) sends it at once, so it is never lost; a request that changed or closed meanwhile
 * refuses it (409) and the list says "This changed — refreshed".
 */
function useHeldAnswer(r: Request, send: (label: string) => void, sendNow: (label: string) => void) {
  const [held, setHeld] = useState<Held | null>(null)
  const ref = useRef<Held | null>(null)
  const nowRef = useRef(sendNow)
  nowRef.current = sendNow
  const sendRef = useRef(send)
  sendRef.current = send
  const hold = (label: string) => {
    if (ref.current) return
    const h: Held = { label, at: Date.now(), timer: null }
    h.timer = setTimeout(() => {
      ref.current = null
      // Sending: still shown picked, no more Undo.
      setHeld({ ...h, timer: null })
      sendRef.current(label)
    }, HOLD_MS)
    ref.current = h
    setHeld(h)
  }
  const undo = () => {
    const h = ref.current
    if (!h) return
    if (h.timer) clearTimeout(h.timer)
    ref.current = null
    setHeld(null)
  }
  /** Drops what is shown as held (it went, or failed). */
  const clear = () => setHeld(null)
  useEffect(() => {
    const flush = () => {
      const h = ref.current
      if (!h || !h.timer) return
      clearTimeout(h.timer)
      h.timer = null
      ref.current = null
      nowRef.current(h.label)
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [r.id])
  return { held, hold, undo, clear }
}

/** "Sent · Undo" under a held answer, with what is left of the window drawn as a bar. */
function SentUndo({ held, onUndo }: { held: Held; onUndo: () => void }) {
  const undoRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    undoRef.current?.focus({ preventScroll: true })
  }, [])
  return (
    <div className="cu-sent" data-testid="cu-sent">
      <div className="cu-row">
        <span role="status" className="cu-sentt">
          Sent <span className="cu-sr">: {held.label}. Undo within 5 seconds</span>
        </span>
        {held.timer && (
          <>
            <span aria-hidden="true">·</span>
            <button ref={undoRef} type="button" className="cu-linkbtn cu-undo" data-testid="cu-undo" onClick={onUndo}>
              Undo
            </button>
          </>
        )}
      </div>
      {held.timer && (
        <div className="cu-prog cu-holdbar" aria-hidden="true">
          <span style={{ animationDuration: HOLD_MS + 'ms' }} />
        </div>
      )}
    </div>
  )
}

/** An optional note for the agent, behind "Add note": it goes with the answer (the agent reads it under
 *  the answer). ⌘↵ / Ctrl+↵ in it sends. */
function NoteField({ open, value, onOpen, onChange, onSubmit, disabled }: { open: boolean; value: string; onOpen: () => void; onChange: (v: string) => void; onSubmit: () => void; disabled?: boolean }) {
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (open) ta.current?.focus()
  }, [open])
  if (!open)
    return (
      <button type="button" className="cu-linkbtn cu-addnote" data-testid="cu-add-note" disabled={disabled} onClick={onOpen}>
        Add note
      </button>
    )
  return (
    <label className="cu-notel">
      <span className="cu-notelt">Note for the agent</span>
      <textarea
        ref={ta}
        className="cu-text cu-notet"
        data-testid="cu-note"
        rows={2}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            onSubmit()
          }
        }}
      />
    </label>
  )
}

/** What a card is told by its host. compact: the dock's (a phone, a narrow tablet): the choices past the
 *  first three and the pros and cons behind "+N more" / "Why?", a long body folded to its first line with
 *  Details. Touch targets come from the pointer (catchup.css: pointer: coarse), not from the host. */
export type CardOpts = {
  compact?: boolean
  onAnswered?: (said: string) => void
  /** Under its row (Now): without its head and title (the row shows them). */ bare?: boolean
  /** Snoozed from its card (it leaves at once). */ onSnoozed?: () => void
  /** Its agent's name in the meta line (a list of every agent's requests). */ agent?: string
}

/** An item's meta line, under its title (never a label above it): what kind, its task, when. */
function CardHead({ label, r, tone, agent }: { label: string; r: Request; tone: 'wait' | 'work'; agent?: string }) {
  const app = useApp()
  return (
    <div className="cu-ch">
      <span className={'cu-kind ' + tone}>{label}</span>
      {agent && (
        // Every agent's requests (the phone's home): its agent's name opens it where it is (its task, or the
        // agent's stream), shown there first.
        <button type="button" className="cu-agent" data-testid="request-open" title={`Open it in ${agent}`} onClick={() => void openRef(r.id, app, true)}>
          {agent}
        </button>
      )}
      {r.source === 'chief' && (
        <span className="cu-chief" data-testid="request-chief-confirm" title="minbox asks you to confirm an action of Chief's; it runs only if you approve">
          Chief wants to…
        </span>
      )}
      <TaskLink r={r} />
      <span>{ago(r.created_at)}</span>
    </div>
  )
}

/** Where a request's task opens: #v=task&k=… (V3App looks it up and opens it in its agent's page), so a
 *  ⌘/Ctrl-click or a middle click opens it in a new tab. */
const taskHref = (id: string) => '#' + new URLSearchParams({ v: 'task', k: id }).toString()

/**
 * A request's task in its meta line: a link to the task (its agent's page with the task open; on the
 * phone, the task's screen), distinct from the card or row around it. Plain text where it would lead
 * nowhere new: on that task's own page, or with no task (an agent-level request shows no task at all).
 * The full name is its tooltip; it keeps the meta line's ellipsis.
 */
export function TaskLink({ r, role, onGo }: { r: Pick<Request, 'task_id' | 'task_title'>; /** In a menu: a menuitem, walked with ↑/↓. */ role?: 'menuitem'; /** After it navigates (a menu closes). */ onGo?: () => void }) {
  const { route } = useApp()
  const nav = useNav()
  const name = r.task_title ?? ''
  const here = (route.view === 'agent' || route.view === 'task') && !!route.k && route.k === r.task_id
  if (!name || !r.task_id || here) return <span className="cu-task" title={name || undefined}>{name}</span>
  return (
    <span className="cu-task">
      <a
        className="cu-tasklink"
        href={taskHref(r.task_id)}
        role={role}
        title={name}
        data-testid="request-task-link"
        data-task={r.task_id}
        onClick={(e) => {
          e.stopPropagation()
          // A new tab (⌘/Ctrl, Shift, a middle click): the browser's own.
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
          e.preventDefault()
          onGo?.()
          nav.task(r.task_id)
        }}
      >
        {name}
      </a>
    </span>
  )
}

const isMacKeys = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

export function QuestionCard({ r, onDone, onConflict, compact, onAnswered, bare, onSnoozed, agent }: { r: Request; onDone: () => void; onConflict: () => void } & CardOpts) {
  const app = useApp()
  const { busy, run } = useAnswer(onDone, onConflict)
  // A compact card (the dock): the first three choices (the recommended one among them), the rest and
  // every choice's pros and cons behind "+N more" / "Why?".
  const [more, setMore] = useState(false)
  const [why, setWhy] = useState(false)
  const style = r.style ?? (r.multi ? 'multi' : 'single')
  const recLabel = r.choices.find((c) => c.recommended)?.label ?? (r.recommended && r.choices.some((c) => c.label === r.recommended) ? r.recommended : undefined)
  const [picked, setPicked] = useState<string[]>([])
  const [text, setText] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState('')
  // "Other…": an answer of the person's own instead of (pick-one) or beside (multi) the choices; it is
  // the answer itself (sent as `other`), where a note only goes with one. Always sent with Send (⌘↵).
  const [otherOpen, setOtherOpen] = useState(false)
  const [other, setOther] = useState('')
  const otherRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (otherOpen) otherRef.current?.focus()
  }, [otherOpen])
  type Ans = { selected?: string[]; text?: string; other?: string }
  const said = (a: Ans) => a.text ?? [...(a.selected ?? []), ...(a.other ? [a.other] : [])].join(', ')
  const body = (a: Ans) => ({ id: r.id, ...a, ...(note.trim() ? { note: note.trim() } : {}), version: r.version })
  const answer = (a: Ans, failed?: () => void) =>
    run(
      () => requestsApi.answer([body(a)]),
      onAnswered && (() => onAnswered(said(a))),
      failed,
    )
  // A pick-one choice without a note: held, then sent (Undo in between); sent at once when the card goes.
  const held = useHeldAnswer(
    r,
    (label) => answer({ selected: [label] }, () => held.clear()),
    (label) => {
      requestsApi.answer([{ id: r.id, selected: [label], version: r.version }]).then(
        () => {
          onAnswered?.(label)
          onDone()
        },
        (e) => (e instanceof ApiError && e.status === 409 ? onConflict() : app.error(e)),
      )
    },
  )
  const holding = !!held.held
  const autoAt = autoAtMs(r)
  const PH_MAX = 3
  const choices = compact && !more && r.choices.length > PH_MAX + 1 ? r.choices.slice(0, PH_MAX) : r.choices
  const hidden = r.choices.length - choices.length
  const hasWhy = !!compact && (!!r.body?.trim() || !!r.recommended_reason || r.choices.some((c) => (c.pros?.length ?? 0) > 0 || (c.cons?.length ?? 0) > 0 || !!c.description))
  const showWhy = !compact || why
  // With the note open a pick-one choice only selects; Send (or ⌘↵) sends it with the note.
  // With "Other…" open (pick-one) the answer is the typed text, sent with Send.
  const explicit = style === 'multi' || style === 'text' || noteOpen || otherOpen
  const own = otherOpen ? other.trim() : ''
  const canSend = !busy && !holding && (style === 'text' ? !!text.trim() : style === 'single' && otherOpen ? !!own : picked.length > 0 || !!own)
  const send = () => {
    if (!canSend) return
    if (style === 'text') return answer({ text: text.trim() })
    if (style === 'single' && otherOpen) return answer({ other: own })
    answer({ selected: picked, ...(own ? { other: own } : {}) })
  }
  const pick = (label: string) => {
    if (style === 'multi') return setPicked((p) => (p.includes(label) ? p.filter((x) => x !== label) : [...p, label]))
    // A choice instead of the own answer: back to one click (or, with the note open, a pick for Send).
    if (otherOpen) setOtherOpen(false)
    if (noteOpen) return setPicked([label])
    held.hold(label)
  }
  const toggleOther = () => {
    if (style === 'single') setPicked([])
    setOtherOpen(!otherOpen)
  }
  const undo = () => {
    const label = held.held?.label
    held.undo()
    // Focus back on the choice it took, so the keyboard picks up where it was.
    if (label) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.cu-card[data-request="${CSS.escape(r.id)}"] [data-testid="cu-choice"][data-label="${CSS.escape(label)}"]`)?.focus())
  }
  const sendKey = isMacKeys ? '⌘↵' : 'Ctrl+↵'
  return (
    <article className={'cu-card' + (compact ? ' compact' : '') + (bare ? ' bare' : '')} data-testid="cu-question" data-request={r.id} data-version={r.version ?? ''} data-style={style} data-held={holding || undefined} aria-label={`Question: ${r.title}`}>
      {!bare && <h3 className="cu-title">{r.title}</h3>}
      {!bare && <CardHead label="Question" r={r} tone="wait" agent={agent} />}
      {r.chief_proposal && <ChiefProposalBar r={r} onDone={onDone} />}
      {r.body?.trim() && showWhy && (
        <p className="cu-body">
          <BoldText text={r.body.trim()} />
        </p>
      )}
      {style !== 'text' &&
        choices.map((c) => {
          const rec = c.label === recLabel
          const on = held.held ? held.held.label === c.label : picked.includes(c.label)
          const inner = (
            <>
              <span className="cu-cl">
                {style === 'multi' && <input type="checkbox" tabIndex={-1} readOnly checked={on} aria-hidden="true" />}
                <span className="cu-clt">{c.label}</span>
                {rec && (
                  <span className="cu-rec" data-testid="cu-recommended">
                    Recommended
                  </span>
                )}
              </span>
              {c.description && showWhy && <span className="cu-why">{c.description}</span>}
              {rec && r.recommended_reason && showWhy && (
                <span className="cu-why" data-testid="cu-recommended-reason">
                  Why: {r.recommended_reason}
                </span>
              )}
              {showWhy && ((c.pros?.length ?? 0) > 0 || (c.cons?.length ?? 0) > 0) && (
                <span className="cu-pc">
                  {c.pros?.slice(0, 1).map((p, i) => (
                    <Fragment key={'p' + i}>
                      <span aria-hidden="true" className="cu-pro">
                        +
                      </span>
                      <span>
                        <span className="cu-sr">Pro: </span>
                        {p}
                      </span>
                    </Fragment>
                  ))}
                  {c.cons?.slice(0, 1).map((p, i) => (
                    <Fragment key={'c' + i}>
                      <span aria-hidden="true" className="cu-con">
                        −
                      </span>
                      <span>
                        <span className="cu-sr">Con: </span>
                        {p}
                      </span>
                    </Fragment>
                  ))}
                </span>
              )}
            </>
          )
          return (
            <button
              key={c.label}
              type="button"
              className={'cu-choice' + (rec ? ' rec' : '') + (on ? ' on' : '')}
              data-testid="cu-choice"
              data-label={c.label}
              role={style === 'multi' ? 'checkbox' : undefined}
              aria-checked={style === 'multi' ? on : undefined}
              aria-pressed={style !== 'multi' ? on : undefined}
              disabled={busy || (holding && !on)}
              title={style === 'multi' ? 'Tick it, then Send' : noteOpen ? 'Pick it, then Send' : 'Answer with this option (Undo for 5 seconds)'}
              onClick={() => !holding && pick(c.label)}
            >
              {inner}
            </button>
          )
        })}
      {(hidden > 0 || hasWhy) && (
        <div className="cu-row cu-more">
          {hidden > 0 && (
            <button type="button" className="cu-linkbtn" data-testid="cu-more-choices" onClick={() => setMore(true)}>
              +{hidden} more
            </button>
          )}
          {hasWhy && (
            <button type="button" className="cu-linkbtn" data-testid="cu-why" aria-expanded={why} onClick={() => setWhy(!why)}>
              {why ? 'Less' : 'Why?'}
            </button>
          )}
        </div>
      )}
      {style !== 'text' && !holding && (
        <button
          type="button"
          className={'cu-choice cu-otherbtn' + (otherOpen ? ' on' : '')}
          data-testid="cu-other-open"
          role={style === 'multi' ? 'checkbox' : undefined}
          aria-checked={style === 'multi' ? otherOpen : undefined}
          aria-pressed={style !== 'multi' ? otherOpen : undefined}
          aria-expanded={otherOpen}
          disabled={busy}
          title={style === 'multi' ? 'Add an answer of your own' : 'Answer in your own words instead, then Send'}
          onClick={toggleOther}
        >
          <span className="cu-cl">
            {style === 'multi' && <input type="checkbox" tabIndex={-1} readOnly checked={otherOpen} aria-hidden="true" />}
            <span className="cu-clt">Other…</span>
          </span>
        </button>
      )}
      {style !== 'text' && otherOpen && !holding && (
        <textarea
          ref={otherRef}
          className="cu-text"
          data-testid="cu-other"
          aria-label="Your own answer"
          rows={2}
          placeholder="Your own answer…"
          value={other}
          disabled={busy}
          onChange={(e) => setOther(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              send()
            }
          }}
        />
      )}
      {style === 'text' && <textarea className="cu-text" data-testid="cu-text" aria-label="Your answer" rows={3} placeholder="Your answer…" value={text} onChange={(e) => setText(e.target.value)} />}
      {held.held && <SentUndo held={held.held} onUndo={undo} />}
      {!holding && style !== 'text' && noteOpen && <NoteField open value={note} disabled={busy} onOpen={() => {}} onChange={setNote} onSubmit={send} />}
      {!holding && (
        <div className="cu-row cu-foot">
          {style !== 'text' && !noteOpen && <NoteField open={false} value="" disabled={busy} onOpen={() => setNoteOpen(true)} onChange={() => {}} onSubmit={() => {}} />}
          <SnoozeButton r={r} disabled={busy} onSnoozed={onSnoozed} />
        </div>
      )}
      {!holding && explicit && (
        <div className="cu-row">
          <button type="button" className="cu-btn pri" data-testid="cu-send" disabled={!canSend} title={`Send (${sendKey} in the text)`} onClick={send}>
            Send
          </button>
          {style === 'single' && !picked.length && !otherOpen && <span className="cu-hint">Pick an option, then Send</span>}
          {style === 'single' && otherOpen && !own && <span className="cu-hint">Type your answer, then Send</span>}
        </div>
      )}
      {autoAt !== null && recLabel && !holding && <AutoBar r={r} at={autoAt} label={recLabel} onDone={onDone} onConflict={onConflict} />}
    </article>
  )
}

/** The design's full countdown (5 minutes from when it was asked). */
const AUTO_SPAN = 300

function AutoBar({ r, at, label, onDone, onConflict }: { r: Request; at: number; label: string; onDone: () => void; onConflict: () => void }) {
  const { busy, run } = useAnswer(onDone, onConflict)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [])
  const left = Math.max(0, Math.round((at - now) / 1000))
  const pct = Math.min(100, Math.round((left / AUTO_SPAN) * 100))
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <div className="cu-auto" data-testid="cu-auto">
      <div className="cu-prog" role="progressbar" aria-label="Time until the recommended option is used" aria-valuemin={0} aria-valuemax={AUTO_SPAN} aria-valuenow={left}>
        <span style={{ width: pct + '%' }} />
      </div>
      <div className="cu-row">
        <span className="cu-autot">
          Goes ahead with <b>{label}</b> in{' '}
          <span className="cu-mono" data-testid="cu-countdown">
            {mmss}
          </span>
        </span>
        <button type="button" className="cu-btn" data-testid="cu-wait" disabled={busy} title="Stop the countdown. The agent waits for your answer" onClick={() => run(() => requestsApi.wait(r.id, r.version))}>
          Wait for me
        </button>
      </div>
    </div>
  )
}

/** A request's body as Markdown, shown whole: the card scrolls inside the Actions pane (or the phone dock). */
function MdBody({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text])
  return <div className="md cu-body cu-md" data-testid="cu-confirm-body" dangerouslySetInnerHTML={{ __html: html }} />
}

/** A body's first line as plain text (a compact card's folded body): no Markdown marks. */
export function firstLine(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l) ?? ''
  return line
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, '')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
}

/** A compact card's body (the dock): folded to its first line with Details, or whole with Less. */
function FoldedBody({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  if (open)
    return (
      <>
        <MdBody text={text} />
        <button type="button" className="cu-linkbtn cu-less" data-testid="cu-body-less" aria-expanded onClick={() => setOpen(false)}>
          Less
        </button>
      </>
    )
  return (
    <button type="button" className="cu-peek" data-testid="cu-body-peek" aria-expanded={false} title="Show the whole text" onClick={() => setOpen(true)}>
      <span className="cu-peekt">{firstLine(text)}</span>
      <span className="cu-peekl">Details</span>
    </button>
  )
}

export function ConfirmCard({ r, onDone, onConflict, compact, onAnswered, bare, onSnoozed, agent }: { r: Request; onDone: () => void; onConflict: () => void } & CardOpts) {
  const app = useApp()
  const { busy, run } = useAnswer(onDone, onConflict)
  const said = (w: string) => (onAnswered ? () => onAnswered(w) : undefined)
  const label = kindWord(r)
  const say = r.kind === 'command' ? r.title || 'Run this command?' : r.title
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState('')
  const n = note.trim()
  // An approval's two answers, as the server names its choices (Approve / Reject); an action's, Done /
  // Can't do it (the agent reads which one, with the note, under "## Actions").
  const approveLabel = r.choices.find((c) => /^approve/i.test(c.label))?.label ?? 'Approve'
  const rejectLabel = r.choices.find((c) => /^reject/i.test(c.label))?.label ?? 'Reject'
  const doneLabel = r.choices.find((c) => /^done$/i.test(c.label))?.label ?? 'Done'
  const cantLabel = r.choices.find((c) => /^can.?t\b/i.test(c.label))?.label ?? "Can't do it"
  const word = (l: string) => (l === approveLabel ? 'Approved' : l === rejectLabel ? 'Rejected' : l)
  const answer = (l: string, failed?: () => void) => run(() => requestsApi.answer([{ id: r.id, selected: [l], ...(n ? { note: n } : {}), version: r.version }]), said(word(l)), failed)
  // An approval or an action without a note is held 5 s (Sent · Undo), as a one-click question choice
  // is; with a note it goes at once.
  const held = useHeldAnswer(
    r,
    (l) => answer(l, () => held.clear()),
    (l) => {
      requestsApi.answer([{ id: r.id, selected: [l], version: r.version }]).then(
        () => {
          onAnswered?.(word(l))
          onDone()
        },
        (e) => (e instanceof ApiError && e.status === 409 ? onConflict() : app.error(e)),
      )
    },
  )
  const holding = !!held.held
  const decideApproval = (l: string) => (n ? answer(l) : held.hold(l))
  // A command is decided on its message (no note there): the note follows as the person's message on its task.
  const decide = (allow: boolean) =>
    run(async () => {
      await v3.decideCommands(r.message_id, allow ? { allow: [r.command_id!] } : { deny: [r.command_id!] })
      if (n) await v3.send(r.session_id, { words: n, task_id: r.task_id || undefined }, r.thread_id || undefined)
    }, said(allow ? 'Allowed' : 'Denied'))
  const undo = () => {
    const l = held.held?.label
    held.undo()
    if (l) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.cu-card[data-request="${CSS.escape(r.id)}"] [data-label="${CSS.escape(l)}"]`)?.focus())
  }
  const pressed = (l: string) => held.held?.label === l
  return (
    <article className={'cu-card' + (compact ? ' compact' : '') + (bare ? ' bare' : '')} data-testid="cu-confirm" data-request={r.id} data-kind={r.kind} data-version={r.version ?? ''} data-held={holding || undefined} aria-label={`${label}: ${say}`}>
      {!bare && (
        <p className="cu-body cu-say" data-testid="cu-say">
          <BoldText text={say} />
        </p>
      )}
      {!bare && <CardHead label={label} r={r} tone="work" agent={agent} />}
      {r.chief_proposal && <ChiefProposalBar r={r} onDone={onDone} />}
      {r.kind !== 'command' && r.body?.trim() && (compact ? <FoldedBody key={r.id} text={r.body.trim()} /> : <MdBody text={r.body.trim()} />)}
      {r.kind === 'command' && r.command && (
        <pre className="cu-cmd" data-testid="cu-command">
          {r.command}
        </pre>
      )}
      {noteOpen && !holding && <NoteField open value={note} disabled={busy} onOpen={() => {}} onChange={setNote} onSubmit={() => {}} />}
      {held.held && <SentUndo held={held.held} onUndo={undo} />}
      <div className="cu-row end cu-fill">
        {!holding && (
          <span className="cu-foot cu-footl">
            {!noteOpen && <NoteField open={false} value="" disabled={busy} onOpen={() => setNoteOpen(true)} onChange={() => {}} onSubmit={() => {}} />}
            <SnoozeButton r={r} disabled={busy} onSnoozed={onSnoozed} />
          </span>
        )}
        {r.kind === 'command' ? (
          <>
            <button type="button" className="cu-btn bad" data-testid="cu-deny" disabled={busy || !r.command_id} onClick={() => decide(false)}>
              Deny
            </button>
            <button type="button" className="cu-btn pri" data-testid="cu-allow" disabled={busy || !r.command_id} onClick={() => decide(true)}>
              Allow
            </button>
          </>
        ) : r.kind === 'approval' ? (
          <>
            <button type="button" className={'cu-btn bad' + (pressed(rejectLabel) ? ' on' : '')} data-testid="cu-reject" data-label={rejectLabel} aria-pressed={pressed(rejectLabel)} disabled={busy || (holding && !pressed(rejectLabel))} title={n ? 'Reject, with your note' : 'Reject (Undo for 5 seconds)'} onClick={() => !holding && decideApproval(rejectLabel)}>
              {rejectLabel}
            </button>
            <button type="button" className={'cu-btn pri' + (pressed(approveLabel) ? ' on' : '')} data-testid="cu-approve" data-label={approveLabel} aria-pressed={pressed(approveLabel)} disabled={busy || (holding && !pressed(approveLabel))} title={n ? 'Approve, with your note' : 'Approve (Undo for 5 seconds)'} onClick={() => !holding && decideApproval(approveLabel)}>
              {approveLabel}
            </button>
          </>
        ) : (
          <>
            <button type="button" className={'cu-btn' + (pressed(cantLabel) ? ' on' : '')} data-testid="cu-cant" data-label={cantLabel} aria-pressed={pressed(cantLabel)} disabled={busy || (holding && !pressed(cantLabel))} title={n ? "Can't do it, with your note" : "Can't do it (Undo for 5 seconds). Add a note first to say why"} onClick={() => !holding && decideApproval(cantLabel)}>
              {cantLabel}
            </button>
            <button type="button" className={'cu-btn pri' + (pressed(doneLabel) ? ' on' : '')} data-testid="cu-done" data-label={doneLabel} aria-pressed={pressed(doneLabel)} disabled={busy || (holding && !pressed(doneLabel))} title={n ? 'Done, with your note' : 'Done (Undo for 5 seconds)'} onClick={() => !holding && decideApproval(doneLabel)}>
              {doneLabel}
            </button>
          </>
        )}
      </div>
    </article>
  )
}
