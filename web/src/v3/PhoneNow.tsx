// The phone (and a tablet too narrow for the Catch up / Actions pane), design option A "Now":
//  - NowHome, the Home tab: a row for everything waiting on the person, across every agent and task
//    (the sidebar's rows: apart by whitespace, no cards): each open request (a question answered by
//    tapping a choice; a command, an action or an approval to confirm) and each task set to Needs you
//    with nothing to answer (a tap opens it). The first question shows its answers under its row (one
//    tap answers it); a tap on another row unfolds its own. More than four fold behind "+N more". The
//    snoozed requests (a card's Snooze, Snooze.tsx) fold under "Snoozed (N)" after them, each with
//    Unsnooze. Under them, the tasks in progress (To read, Working); the Agents tab has the whole sidebar.
//  - ActionDock: in an agent's stream or a task, pinned above the reply box, the open requests of that
//    agent (a stream) or of that task (a task, as the desktop's Actions pane), never another agent's.
//    With none left here it shows no card: only "N waiting elsewhere ›" while something waits elsewhere
//    (a tap opens Now on the phone, else the next one where it is), and nothing when nothing waits
//    anywhere. It never moves on to another agent's request by itself. While the person types it folds
//    to a pill. A link to a request (#r=…, a notification) shows that one.
//  - CatchupCard: the Catch up at the top of the conversation, folding to one line (watched while it
//    shows, as the desktop's pane: the server writes it only for what is watched).
// Every card is the pane's (CatchupPane.tsx: QuestionCard, ConfirmCard: answers name the version they
// saw; a 409 reloads and says so; an auto question counts down with "Wait for me"). The list is always
// the server's open requests (useOpenActions: reloaded on the "requests" events), so nothing stale stays.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useApp } from '../lib/app'
import { usePullToRefresh } from '../lib/reload'
import { IconChevronDown, IconChevronRight, IconCommand, IconRefresh, IconSearch } from '../components/icons'
import IconPlus from 'lucide-react/icons/plus'
import { ago, standing, type Board, type BoardTask } from './data'
import { useOpenActions } from './openActions'
import { autoAtMs, type Request } from './requestData'
import { BoldText, ConfirmCard, QuestionCard, TaskLink, useCatchup, useChangedNote, type CatchupTarget } from './CatchupPane'
import { columnOf, laterOf, needsYouOf, useTaskStateOverrides } from './taskState'
import { needsYouTitle, needsYouWords } from './needsYou'
import { NoAgents, useAgentLists } from './AgentNav'
import { SnoozedList } from './Snooze'
import { TaskRows } from './SidebarTree'
import { taskOwner, useNav } from './parts'
import { openRef } from './refs'
import './phone.css'

/** More than this many cards on Now: the rest behind "+N more". */
export const NOW_MAX = 4

/** The open requests waiting on the person, in the order Now lists them (and the dock moves on in): the
 *  ones counting down to an automatic answer first (soonest first), then the newest. Those set aside
 *  (Later) are not among them, as the counts leave them out. */
export function useNowRequests() {
  const actions = useOpenActions()
  useTaskStateOverrides()
  const now = Date.now()
  const list = (actions.requests ?? [])
    .filter((r) => r.status === 'open' && !laterOf(r.id, r, now))
    .sort((a, b) => {
      const x = autoAtMs(a)
      const y = autoAtMs(b)
      if (x !== null || y !== null) return (x ?? Infinity) - (y ?? Infinity)
      return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0
    })
  return { actions, list }
}

function agentName(sessions: { id: string; name: string; role?: string }[] | null, id: string): string {
  const s = sessions?.find((x) => x.id === id)
  return s ? (s.role === 'chief' ? 'Chief' : s.name) : ''
}

/** Open its request where it is (its task in its agent's page). */
function OpenLink({ r }: { r: Request }) {
  const app = useApp()
  return (
    <button type="button" className="pd-link" data-testid="now-open" onClick={() => void openRef(r.id, app, true)}>
      Open <IconChevronRight size={12} aria-hidden />
    </button>
  )
}

/** A request as a card (the dock: its head and title; under a Now row: bare), the phone's look (big answers). */
export function RequestCard({ r, onDone, onConflict, onAnswered, onSnoozed, bare = false, compact = false }: { r: Request; onDone: () => void; onConflict: () => void; onAnswered?: (said: string) => void; onSnoozed?: () => void; bare?: boolean; compact?: boolean }) {
  return r.kind === 'question' ? (
    <QuestionCard r={r} onDone={onDone} onConflict={onConflict} phone bare={bare} onAnswered={onAnswered} onSnoozed={onSnoozed} />
  ) : (
    <ConfirmCard r={r} onDone={onDone} onConflict={onConflict} phone bare={bare} compact={compact} onAnswered={onAnswered} onSnoozed={onSnoozed} />
  )
}

/** A request's mark's name (screen readers, its tooltip): the row shows the mark alone. */
const KIND_WORD: Record<Request['kind'], string> = { question: 'Needs you', command: 'Allow?', action: 'To do', approval: 'Approve?' }
const KIND_ICON: Record<Request['kind'], string> = { question: '?', command: '$', action: '!', approval: '✓' }

/** A request's row on Now: its mark, its question (or command) and when; where it is from. A tap unfolds its answers under it (the first one shows them unfolded). */
function RequestRow({ r, open, onToggle, onDone, onConflict, onAnswered }: { r: Request; open: boolean; onToggle: () => void; onDone: () => void; onConflict: () => void; onAnswered: (s: string) => void }) {
  const { sessions } = useApp()
  const where = [agentName(sessions, r.session_id), r.task_title].filter(Boolean).join(' › ')
  const title = r.kind === 'command' ? r.title || r.command || 'Run this command?' : r.title
  const at = ago(r.created_at)
  return (
    <div className={'pd-item' + (open ? ' open' : '')} data-testid="now-card" data-for-request={r.id} data-kind={r.kind}>
      <button type="button" className="sb-task pd-row" data-testid="now-row" aria-expanded={open} title={title} onClick={onToggle}>
        <span className="sb-l1">
          <span role="img" aria-label={KIND_WORD[r.kind]} title={KIND_WORD[r.kind]} className={'sb-ic ' + (r.kind === 'question' ? 't-wait' : 't-subtle')} data-testid="now-row-icon">
            {KIND_ICON[r.kind]}
          </span>
          <span className="sb-tt">{title}</span>
          <span className="sb-time">{at}</span>
        </span>
        <span className="sb-l2">
          <span className="sb-sub">{where}</span>
        </span>
      </button>
      {open && (
        <div className="pd-rowbody">
          <RequestCard r={r} bare onDone={onDone} onConflict={onConflict} onAnswered={onAnswered} />
          <div className="pd-rowfoot">
            {/* Its task (the row's own line is part of the row's button): opens the task, where Open opens this request in it. */}
            {r.task_id && r.task_title && (
              <span className="cu-ch pd-rowtask">
                <TaskLink r={r} />
              </span>
            )}
            <OpenLink r={r} />
          </div>
        </div>
      )}
    </div>
  )
}

/** A task set to Needs you with nothing to answer: its row opens it. */
function NeedsTaskRow({ t, agent }: { t: BoardTask; agent: string }) {
  const nav = useNav()
  const doing = standing(t)?.text ?? ''
  return (
    <div className="pd-item" data-testid="now-card" data-for-task={t.id}>
      <button type="button" className="sb-task pd-row needs" data-testid="now-task-open" data-task={t.id} title={t.title} onClick={() => nav.task(t.id)}>
        <span className="sb-l1">
          <span role="img" aria-label="Needs you" title="Needs you" className="sb-ic t-wait" data-testid="now-row-icon">
            ?
          </span>
          <span className="sb-tt">{t.title}</span>
          <span className="sb-time">{ago(t.status_at ?? t.last_activity)}</span>
        </span>
        <span className="sb-l2">
          <span className="sb-sub">{[agent, doing].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
    </div>
  )
}

/** The phone's Home tab ("Now"). */
export function NowHome({ board }: { board: Board | null }) {
  const app = useApp()
  const { setOverlay, projects, sessions } = app
  const nav = useNav()
  const { agents, shells } = useAgentLists()
  const col = useRef<HTMLDivElement>(null)
  usePullToRefresh(col)
  const { actions, list } = useNowRequests()
  const { note, changed } = useChangedNote(actions.reload)
  const [all, setAll] = useState(false)
  // Unfolded rows by hand (the first question shows its answers unless folded).
  const [unfold, setUnfold] = useState<Record<string, boolean>>({})
  // A task with an open request is counted by its requests (set aside in Later: not at all), as
  // everywhere Needs you is counted (needsYou.ts).
  const asking = new Set([...(actions.requests ?? []), ...(board?.requests ?? [])].filter((r) => r.status === 'open').map((r) => r.task_id))
  const now = Date.now()
  const needsTasks = (board?.tasks ?? []).filter((t) => columnOf(t, now) === 'needs' && !asking.has(t.id))
  const items: ({ r: Request } | { t: BoardTask })[] = [...list.map((r) => ({ r })), ...needsTasks.map((t) => ({ t }))]
  const shown = !all && items.length > NOW_MAX ? items.slice(0, NOW_MAX) : items
  const top = items[0] && 'r' in items[0] ? items[0].r.id : null
  const working = (board?.tasks ?? []).filter((t) => columnOf(t, now) === 'work').length
  const none = agents.length === 0 && shells.length === 0
  const said = (s: string) => app.toast(s ? `Answered: ${s}` : 'Answered')
  const ny = needsYouOf(board).all
  const summary = [ny.total ? needsYouWords(ny.total) : 'Nothing waiting on you', working ? `${working} working` : ''].filter(Boolean).join(' · ')
  return (
    <div className="v-col v-home pd-now" data-testid="phone-home" ref={col}>
      <div className="v-head">
        <div className="v-r1">
          <h1>Now</h1>
          <button type="button" className="v-btn" data-testid="new-message" aria-label="New message" onClick={() => setOverlay({ kind: 'v3-new' } as never)}>
            <IconPlus size={14} /> New
          </button>
          <button type="button" className="v-btn" data-testid="phone-search" aria-label="Search" onClick={nav.search}>
            <IconSearch size={14} />
          </button>
          <button type="button" className="v-btn" data-testid="open-palette" aria-label="Quick actions" onClick={() => setOverlay({ kind: 'palette' })}>
            <IconCommand size={14} />
          </button>
        </div>
        {!none && (
          <div className="pd-sum" data-testid="now-summary" data-n={ny.total} title={ny.total ? needsYouTitle(ny) : undefined}>
            {summary}
          </div>
        )}
      </div>
      <div className="v-scroll v-home-scroll">
        {none ? (
          <NoAgents noProjects={!projects?.length} onNewAgent={() => setOverlay({ kind: 'new-session' })} />
        ) : (
          <>
            {note && (
              <div className="cu-note pd-note" role="status" data-testid="cu-changed">
                {note}
              </div>
            )}
            {actions.requests !== null && items.length === 0 && (
              <div className="pd-empty" data-testid="now-empty">
                Nothing waiting on you
              </div>
            )}
            {items.length > 0 && (
              <div className="sb-tree pd-rows" data-testid="now-cards" data-count={items.length}>
                {shown.map((x) =>
                  'r' in x ? (
                    <RequestRow
                      key={x.r.id + ':' + (x.r.version ?? 0)}
                      r={x.r}
                      open={unfold[x.r.id] ?? x.r.id === top}
                      onToggle={() => setUnfold((u) => ({ ...u, [x.r.id]: !(u[x.r.id] ?? x.r.id === top) }))}
                      onDone={actions.reload}
                      onConflict={changed}
                      onAnswered={said}
                    />
                  ) : (
                    <NeedsTaskRow key={x.t.id} t={x.t} agent={agentName(sessions, taskOwner(x.t, sessions ?? []) ?? '')} />
                  ),
                )}
                {items.length > shown.length && (
                  <button type="button" className="pd-link pd-morerows" data-testid="now-more" onClick={() => setAll(true)}>
                    +{items.length - shown.length} more
                  </button>
                )}
                {all && items.length > NOW_MAX && (
                  <button type="button" className="pd-link pd-morerows" data-testid="now-less" onClick={() => setAll(false)}>
                    Show fewer
                  </button>
                )}
              </div>
            )}
            {actions.snoozed.length > 0 && (
              <div className="sb-tree pd-rows pd-snoozed">
                <SnoozedList items={actions.snoozed} where={(r) => [agentName(sessions, r.session_id), r.task_title].filter(Boolean).join(' › ')} testid="now-snoozed" />
              </div>
            )}
            <div className="pd-listhead">
              <span>In progress</span>
              <button type="button" className="pd-link" data-testid="now-agents" onClick={nav.agents}>
                Agents <IconChevronRight size={12} aria-hidden />
              </button>
            </div>
            <TaskRows board={board} cols={['read', 'work']} testid="now-list" />
          </>
        )}
      </div>
    </div>
  )
}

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

/** The dock above the reply box (see the top of this file). target: the stream's agent, or the task;
 *  prefer: a request to show first (a link to it). */
export function ActionDock({ target, prefer = null }: { target: CatchupTarget; prefer?: string | null }) {
  const app = useApp()
  const nav = useNav()
  const { list, actions } = useNowRequests()
  const { note, changed } = useChangedNote(actions.reload)
  // Only this stream's (an agent's) or this task's requests: another agent's never shows here.
  const mine = (r: Request) => (target.kind === 'session' ? r.session_id === target.id : r.task_id === target.id)
  const here = list.filter(mine)
  const away = list.filter((r) => !mine(r))
  const [pin, setPin] = useState<string | null>(prefer)
  useEffect(() => {
    if (prefer) setPin(prefer)
  }, [prefer])
  const box = useRef<HTMLDivElement>(null)
  // The history's "Open" on an asking message (and #r= links): that request here, flashed.
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      setPin(id)
      setPeek(true)
      requestAnimationFrame(() => {
        const el = box.current?.querySelector<HTMLElement>(`[data-request="${CSS.escape(id)}"] .cu-card, .cu-card[data-request="${CSS.escape(id)}"]`)
        if (!el) return
        el.classList.remove('cu-flash')
        void el.offsetWidth
        el.classList.add('cu-flash')
      })
    }
    window.addEventListener('minbox:reveal-request', on)
    return () => window.removeEventListener('minbox:reveal-request', on)
  }, [])
  const typing = useComposerFocus()
  const [peek, setPeek] = useState(false)
  useEffect(() => {
    setPeek(false)
  }, [typing])
  const curIdx = Math.max(0, here.findIndex((r) => r.id === pin))
  const r = here[curIdx]
  // Phone: the question's title shows two lines; "More" (only when it is cut) shows the rest.
  const [titleFull, setTitleFull] = useState(false)
  const [titleCut, setTitleCut] = useState(false)
  useEffect(() => setTitleFull(false), [r?.id])
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('.cu-card.ph:not(.bare) > .cu-title, .cu-card.ph:not(.bare) > .cu-say')
    setTitleCut(!!el && el.scrollHeight > el.clientHeight + 1)
  })
  if (!r) {
    // Nothing here: no card. What waits elsewhere is one line, opened only on a tap (Now on the
    // phone, where it all is; a tablet has no Now: the next one, where it is).
    if (!away.length && !note) return null
    return (
      <div className="pd-dock" data-testid="action-dock" data-empty data-away={away.length || undefined}>
        {away.length > 0 && (
          <button type="button" className="pd-origin pd-away" data-testid="dock-elsewhere" onClick={() => (app.isPhone ? nav.home() : void openRef(away[0]!.id, app, true))}>
            <span className="pd-next">{away.length} waiting</span> <span className="pd-origin-t">elsewhere</span>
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
  if (typing && !peek)
    return (
      <div className="pd-dock pill" data-testid="action-dock" data-folded>
        <button type="button" className="pd-pill" data-testid="dock-pill" onPointerDown={(e) => e.preventDefault()} onClick={() => setPeek(true)}>
          <span className="t-wait">?</span> {here.length} waiting <IconChevronDown size={12} style={{ transform: 'rotate(180deg)' }} aria-hidden />
        </button>
      </div>
    )
  // Answered or snoozed here: the next one here, if any (the snooze says its own toast); never another agent's.
  const onAnswered = (s: string) => {
    setPin(null)
    app.toast(s ? `Answered: ${s}` : 'Answered')
  }
  const onSnoozed = () => setPin(null)
  return (
    <div className="pd-dock" ref={box} data-testid="action-dock" data-request={r.id} data-title-full={titleFull || undefined}>
      <div className="pd-dockh">
        <span className="pd-needs">Needs you</span>
        <span className="pd-count" data-testid="dock-count">
          {here.length > 1 ? `${curIdx + 1} of ${here.length} here` : '1 here'}
          {away.length > 0 ? ` · ${away.length} more elsewhere` : ''}
        </span>
        {here.length > 1 && (
          <button type="button" className="pd-link" data-testid="dock-next-here" onClick={() => setPin(here[(curIdx + 1) % here.length]!.id)}>
            Next <IconChevronRight size={12} aria-hidden />
          </button>
        )}
        {(titleCut || titleFull) && (
          <button type="button" className="pd-link" data-testid="dock-title-more" aria-expanded={titleFull} onClick={() => setTitleFull(!titleFull)}>
            {titleFull ? 'Less' : 'More'}
          </button>
        )}
      </div>
      {note && (
        <div className="cu-note" role="status" data-testid="cu-changed">
          {note}
        </div>
      )}
      <RequestCard key={r.id + ':' + (r.version ?? 0)} r={r} compact onDone={actions.reload} onConflict={changed} onAnswered={onAnswered} onSnoozed={onSnoozed} />
    </div>
  )
}

const CU_KEY = 'minbox:v3-phone-catchup'

/** The Catch up at the top of the conversation (phone): folded to its first line (the default), or its bullets. */
export function CatchupCard({ target }: { target: CatchupTarget }) {
  const { st, refresh } = useCatchup(target)
  // Folded to one line until the person opens it (and then as they last left it): the conversation and
  // the dock keep the screen.
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(CU_KEY) === 'open'
    } catch {
      return false
    }
  })
  const toggle = () => {
    setOpen(!open)
    try {
      localStorage.setItem(CU_KEY, open ? 'folded' : 'open')
    } catch {
      /* storage off */
    }
  }
  const bullets = st?.bullets ?? []
  const status = st?.status
  if (!bullets.length || status === 'unavailable') return null
  const when = st?.updated_at ? ago(st.updated_at) : ''
  return (
    <section className={'pd-cu' + (open ? ' open' : '')} data-testid="phone-catchup" data-status={status} aria-label="Catch up">
      <div className="pd-cuh">
        <button type="button" className="pd-cut" data-testid="phone-catchup-toggle" aria-expanded={open} onClick={toggle}>
          <span className="pd-cul">CATCH UP</span>
          {!open && (
            <span className="pd-cuone" data-testid="phone-catchup-line">
              <BoldText text={bullets[0]!} />
            </span>
          )}
          {open && when && <span className="pd-cuw">{when === 'now' ? 'just now' : when + ' ago'}</span>}
          {status === 'generating' && <span className="cu-spin" role="status" aria-label="Writing the catch-up" />}
          <IconChevronDown size={14} className={'pd-cuchev' + (open ? ' open' : '')} aria-hidden />
        </button>
        {open && (
          <button type="button" className="cu-iconbtn" data-testid="phone-catchup-refresh" aria-label="Refresh the catch-up" disabled={status === 'generating'} onClick={refresh}>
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
