// The sidebar's list (desktop and tablet, every screen with the sidebar): a view switch on two rows, then
// the list. Row 1 picks what it lists: Agent (each agent with its tasks beneath), Status (the tasks under
// Needs you / Working / Done · unread / Blocked / Done / Later headings) or Actions (every agent's
// open requests: Questions, and To confirm: commands, actions, approvals). Row 2: what waits on the
// person in a few words, the density (Compact: a line per task; Rich: two, the second "agent · doing
// now") and the filter (which task states show, and the order of the tasks; not in Actions). Grouping,
// density, filter, order and folds are kept in this browser (the layout, lib/app.tsx).
// A task's status has four names, the same everywhere: Needs you, Working, Blocked, Done (data.ts:
// STATUS_LABEL). Unread is not a status but a mark on one (the ● and the heavier title); Later is where
// the person set a task aside. What waits on the person is counted in one unit (needsYou.ts).
// A task's state is its column (taskState.ts: columnOf), so a task is in the same place here and
// there. The row of the open agent (its stream) or of the open task is the selected one.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../api'
import { useApp } from '../lib/app'
import { Kbd, MenuItem, Popover } from '../components/ui'
import { ContextMenu, useListContextMenu } from '../components/ContextMenu'
import { IconChevronRight, IconGoal } from '../components/icons'
import IconFilter from 'lucide-react/icons/list-filter'
import IconCompose from 'lucide-react/icons/square-pen'
import IconClock from 'lucide-react/icons/clock'
import { ago, standing, type Board, type BoardTask } from './data'
import { attentionCounts, baseColumnOf, columnOf, columns, doneAt, laterOf, needsYouOf, useTaskStateOverrides, WEEK, type Col } from './taskState'
import { NONE, needsYouTitle, type NeedsYou } from './needsYou'
import { taskOwner, useNav } from './parts'
import { TaskMenu } from './TaskMenu'
import { gotItAnswer, useOpenActions, type OpenActions } from './openActions'
import { openRef } from './refs'
import { autoAtMs, type Request } from './requestData'
import { RequestRowMenu, SnoozedList } from './Snooze'
import { useAgentLists } from './AgentNav'
import { useAgentDrag, useAgentOrder } from './agentOrder'
import { ProgressRing, progressOf } from './ProgressRing'
import { ChiefProposalsBatch } from './ChiefProposal'
import { TaskHoverCard } from './TaskHoverCard'
import { WorkRing } from './WorkRing'
import { unreadText } from '../components/ProjectMenu'
import './sidebar.css'

export type SbGroup = 'agent' | 'status' | 'actions'
export type SbDensity = 'compact' | 'rich'
/** The filter's task states. */
export type SbState = 'needs' | 'working' | 'unread' | 'recent' | 'waiting' | 'later' | 'done'

/** The four statuses first; then the three that are not a status: Unread (a task with something unread, in
 *  any status), Recent (a task with something in the last 7 days, in any status, Later too: recentAt) and
 *  Later (set aside). */
export const SB_STATES: { id: SbState; label: string; icon: string; tone: string; mark?: boolean }[] = [
  { id: 'needs', label: 'Needs you', icon: '?', tone: 'wait' },
  { id: 'working', label: 'Working', icon: '◌', tone: 'work' },
  { id: 'waiting', label: 'Blocked', icon: '⏸', tone: 'bad' },
  { id: 'done', label: 'Done', icon: '✓', tone: 'ok' },
  { id: 'unread', label: 'Unread, any status', icon: '●', tone: 'work', mark: true },
  { id: 'recent', label: 'Recent, any status', icon: 'clock', tone: 'subtle', mark: true },
  { id: 'later', label: 'Later (set aside)', icon: '↧', tone: 'subtle', mark: true },
]
export const SB_DEFAULT_FILTER: SbState[] = ['needs', 'working', 'unread', 'recent']
const ALL_STATES = SB_STATES.map((s) => s.id)

/** The order of the tasks within an agent (Agent view) and within a heading (Status view); the agents
 *  keep the person's own order (agentOrder.ts). Status is the order the sidebar always had: attention
 *  first (Needs you, Done · unread, Working, Blocked, Later, Done), then the most recent. */
export type SbSort = 'status' | 'updated' | 'newest' | 'oldest' | 'title'
export const SB_SORTS: { id: SbSort; label: string }[] = [
  { id: 'status', label: 'Status' },
  { id: 'updated', label: 'Recently updated' },
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'title', label: 'Title A–Z' },
]
export const SB_DEFAULT_SORT: SbSort = 'status'

/** The sidebar's choices, kept in the layout (this browser). */
export function useSidebarPrefs() {
  const { layout, setLayout } = useApp()
  const group: SbGroup = layout.v3SbGroup ?? 'agent'
  const density: SbDensity = layout.v3SbDensity ?? 'rich'
  // Recent is kept on its own key (v3SbNoRecent: on unless turned off), so a filter kept from before it
  // existed starts with it on.
  const filter = new Set<SbState>(((layout.v3SbFilter as SbState[] | undefined) ?? SB_DEFAULT_FILTER).filter((x) => ALL_STATES.includes(x) && x !== 'recent'))
  if (!layout.v3SbNoRecent) filter.add('recent')
  const sort: SbSort = SB_SORTS.find((x) => x.id === layout.v3SbSort)?.id ?? SB_DEFAULT_SORT
  return {
    group,
    density,
    filter,
    sort,
    setSort: (o: SbSort) => setLayout({ v3SbSort: o }),
    /** Reset to default: the filter and the order. */
    reset: () => setLayout({ v3SbFilter: SB_DEFAULT_FILTER.filter((x) => x !== 'recent'), v3SbNoRecent: false, v3SbSort: SB_DEFAULT_SORT }),
    setGroup: (g: SbGroup) => setLayout({ v3SbGroup: g }),
    setDensity: (d: SbDensity) => setLayout({ v3SbDensity: d }),
    setFilter: (f: SbState[]) => setLayout({ v3SbFilter: ALL_STATES.filter((x) => x !== 'recent' && f.includes(x)), v3SbNoRecent: !f.includes('recent') }),
    agentFolds: layout.v3SbFold ?? {},
    setAgentFold: (id: string, fold: boolean, empty: boolean) => setLayout({ v3SbFold: { ...layout.v3SbFold, [id]: { fold, empty } } }),
    statusFolds: layout.v3SbStatusFold ?? {},
    setStatusFold: (col: string, fold: boolean) => setLayout({ v3SbStatusFold: { ...layout.v3SbStatusFold, [col]: fold } }),
    recentOpen: layout.v3SbRecent ?? {},
    setRecentOpen: (id: string, open: boolean) => setLayout({ v3SbRecent: { ...layout.v3SbRecent, [id]: open } }),
  }
}

// ---- a task's state ----

const COL_STATE: Record<Col, Exclude<SbState, 'recent'>> = { needs: 'needs', work: 'working', read: 'unread', wait: 'waiting', later: 'later', done: 'done' }
/** A row's status mark (Working: the turning ring, WorkRing.tsx). */
export const COL_ICON: Record<Col, { icon: string; tone: string }> = {
  needs: { icon: '?', tone: 'wait' },
  read: { icon: '●', tone: 'work' },
  work: { icon: '◌', tone: 'work' },
  wait: { icon: '⏸', tone: 'bad' },
  later: { icon: '↧', tone: 'subtle' },
  done: { icon: '✓', tone: 'ok' },
}
/** A status in its word: one of the four (Done · unread is Done; a task in Later says the status it has
 *  there). A row shows its status by its mark alone (COL_ICON); the word is the mark's accessible name and
 *  tooltip (markLabel), and its tone colours the progress ring. */
export const COL_WORD: Record<Exclude<Col, 'later'>, { label: string; tone: string }> = {
  needs: { label: 'Needs you', tone: 'wait' },
  read: { label: 'Done', tone: 'ok' },
  work: { label: 'Working', tone: 'work' },
  wait: { label: 'Blocked', tone: 'bad' },
  done: { label: 'Done', tone: 'ok' },
}
/** The task's status word (a task set aside: the status it has in Later). */
export function wordOf(t: BoardTask, col: Col): { label: string; tone: string } {
  if (col !== 'later') return COL_WORD[col]
  const base = baseColumnOf(t)
  return COL_WORD[base && base !== 'later' ? base : 'work']
}
/** The row mark's name (screen readers, its tooltip): the status word, plus unread, plus Later. */
function markLabel(t: BoardTask, col: Col, unread: boolean): string {
  const w = wordOf(t, col).label
  if (col === 'later') return 'Later, ' + w
  if (col === 'read') return 'Done, unread'
  return unread && col !== 'needs' ? w + ', unread' : w
}
/** Attention first: Needs you, Done · unread, Working, Blocked, Later, Done. */
const COL_RANK: Record<Col, number> = { needs: 0, read: 1, work: 2, wait: 3, later: 4, done: 5 }

const ms = (s: string | null | undefined) => (s ? Date.parse(s) || 0 : 0)
const byTitle = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
/** Rows in the chosen order, stable (equal rows keep the order they came in). Recently updated: the
 *  task's last activity (its update or its newest message, the time a rich row shows). */
function sortRows<R extends Row>(rows: R[], sort: SbSort): R[] {
  const recent = (r: Row) => ms(r.t.last_activity ?? r.t.updated_at)
  const cmp: Record<SbSort, (a: Row, z: Row) => number> = {
    status: (a, z) => COL_RANK[a.col] - COL_RANK[z.col] || recent(z) - recent(a),
    updated: (a, z) => recent(z) - recent(a),
    newest: (a, z) => ms(z.t.created_at) - ms(a.t.created_at),
    oldest: (a, z) => ms(a.t.created_at) - ms(z.t.created_at),
    title: (a, z) => byTitle.compare(a.t.title, z.t.title) || recent(z) - recent(a),
  }
  return [...rows].sort(cmp[sort])
}

const isUnread = (t: BoardTask, col: Col) => col === 'read' || (t.unread ?? 0) > 0

/** Whether the filter shows the task: its state is checked, or it is unread and Unread is (not in Later:
 *  set aside is set aside), or it had something in the last 7 days and Recent is (any status, Later too:
 *  the "Recent (N)" fold's rule, recentAt; inline, no cap: the list's own order and filter decide, and the
 *  fold then has nothing left in its week). */
export function shown(t: BoardTask, col: Col, filter: Set<SbState>, now = Date.now()): boolean {
  if (filter.has(COL_STATE[col])) return true
  if (col !== 'later' && filter.has('unread') && isUnread(t, col)) return true
  return filter.has('recent') && recentAt({ t, col }, now) >= now - WEEK
}

/** A task's note at the right of its row: its checklist's progress (a goal: its criteria) as a ring
 *  (ProgressRing.tsx; "2 of 10 steps" in its label), never its status again (the status word and the
 *  mark say it). */
function Note({ t, tone }: { t: BoardTask; tone: string }) {
  const p = progressOf(t)
  if (!p) return null
  return (
    <span className="sb-note sb-ring" data-testid="sb-task-note">
      <ProgressRing done={p.done} all={p.all} tone={tone} goal={t.kind === 'goal' && !!t.criteria?.length} testid="sb-task-ring" />
    </span>
  )
}

// ---- the list ----

type Row = { t: BoardTask; col: Col }

/** The view switch and the list. board: V3App's (or the standalone sidebar's). */
export function SidebarTree({ board }: { board: Board | null }) {
  const { group } = useSidebarPrefs()
  const { sessions } = useApp()
  // A task set aside (its menu's Later) moves at once.
  useTaskStateOverrides()
  const att = attentionCounts(board)
  // Chief is not listed in the Agent and Status views, but what it waits on still counts: said in the title.
  const chief = (sessions ?? []).find((s) => s.role === 'chief')
  const fromChief = useMemo(() => (chief ? (needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent.get(chief.id)?.total ?? 0) : 0), [board, sessions, chief])
  const needsLabel = needsYouTitle(att.needsYou) + (fromChief && group !== 'actions' ? ` (${fromChief} from Chief, in Actions)` : '')
  const needs: Mark = { n: att.needs, icon: '?', tone: 'wait', label: needsLabel, testid: 'sb-summary-needs' }
  if (group === 'actions') return <ActionsMode needs={needs} />
  const marks: Mark[] = [needs, { n: att.read, icon: '●', tone: 'work', label: `${att.read} done, unread`, testid: 'sb-summary-unread' }]
  return (
    <>
      <Frame marks={marks} none="Nothing waits on you">{group === 'agent' ? <AgentView board={board} /> : <StatusView board={board} />}</Frame>
      <TaskHoverCard board={board} />
    </>
  )
}

/** The Actions view owns the open requests (loaded only while it shows): its summary and its list. */
function ActionsMode({ needs }: { needs: Mark }) {
  const actions = useOpenActions()
  return (
    <Frame marks={[needs]} none="Nothing to answer">
      <ActionsView actions={actions} />
    </Frame>
  )
}

/** The switch's two rows, the filter's menu, and the list under them. */
/** A count in the summary: shown as its icon and number (one line at any sidebar width), said in full
 *  (label, with its number) in its title. */
type Mark = { n: number; icon: string; tone: string; label: string; testid?: string }

function Frame({ marks, none, children }: { marks: Mark[]; none: string; children: React.ReactNode }) {
  const on = marks.filter((m) => m.n > 0)
  const summary = on.map((m) => m.label).join(' · ') || none
  const prefs = useSidebarPrefs()
  const { group, density, filter } = prefs
  const [filterEl, setFilterEl] = useState<HTMLElement | null>(null)
  const filterOn = SB_DEFAULT_FILTER.length !== filter.size || SB_DEFAULT_FILTER.some((x) => !filter.has(x))
  return (
    <div className="sb-tree-wrap" data-testid="sb-tree-wrap" data-group={group} data-density={density}>
      <div className="sb-switch">
        <div className="sb-seg" role="radiogroup" aria-label="List" data-testid="sb-group">
          {(
            [
              ['agent', 'Agent'],
              ['status', 'Status'],
              ['actions', 'Actions'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} type="button" role="radio" aria-checked={group === v} data-value={v} className={group === v ? 'on' : ''} onClick={() => prefs.setGroup(v)}>
              {l}
            </button>
          ))}
        </div>
        <div className="sb-row2">
          <span className="sb-summary" data-testid="sb-summary" title={summary} aria-label={summary} data-text={summary}>
            {on.length
              ? on.map((m) => (
                  <span key={m.icon} className="sb-mark" aria-hidden="true" data-testid={m.testid} data-n={m.n}>
                    <span className={'t-' + m.tone}>{m.icon}</span> {m.n}
                  </span>
                ))
              : <span className="sb-none" aria-hidden="true">{none}</span>}
          </span>
          <div className="sb-seg sm" role="radiogroup" aria-label="Density" data-testid="sb-density">
            {(
              [
                ['compact', 'Compact'],
                ['rich', 'Rich'],
              ] as const
            ).map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={density === v} data-value={v} className={density === v ? 'on' : ''} onClick={() => prefs.setDensity(v)}>
                {l}
              </button>
            ))}
          </div>
          {group !== 'actions' && (
            <button
              type="button"
              className={'sb-filter' + (filterOn ? ' on' : '')}
              data-testid="sb-filter"
              aria-haspopup="true"
              aria-expanded={!!filterEl}
              aria-label={`Filter and sort tasks: ${SB_STATES.filter((s) => filter.has(s.id))
                .map((s) => s.label)
                .join(', ') || 'none'}; sorted by ${SB_SORTS.find((x) => x.id === prefs.sort)!.label}`}
              title="Filter and sort tasks"
              onClick={(e) => setFilterEl(filterEl ? null : e.currentTarget)}
            >
              <IconFilter size={12} aria-hidden />
              <span data-testid="sb-filter-count">{filter.size}</span>
            </button>
          )}
        </div>
      </div>
      <Popover anchor={filterEl} open={!!filterEl && group !== 'actions'} onClose={() => setFilterEl(null)} align="end" className="w-[200px]" testid="sb-filter-menu">
        <div className="sb-fmenu">
          <div role="group" aria-label="Show tasks">
            {SB_STATES.map((s, i) => (
              <label key={s.id} className={'sb-fopt' + (s.mark && !SB_STATES[i - 1]?.mark ? ' sep' : '')}>
                <input
                  type="checkbox"
                  data-testid={'sb-filter-' + s.id}
                  checked={filter.has(s.id)}
                  onChange={(e) => prefs.setFilter(e.target.checked ? [...filter, s.id] : [...filter].filter((x) => x !== s.id))}
                />
                <span aria-hidden="true" className={'sb-ic t-' + s.tone}>
                  {s.id === 'working' ? <WorkRing /> : s.id === 'recent' ? <IconClock size={10} strokeWidth={2.25} /> : s.icon}
                </span>
                <span>{s.label}</span>
              </label>
            ))}
          </div>
          {/* The order of the tasks (not of the agents: theirs is the person's). Native radios: the arrow
              keys move the choice, one Tab stop. Not counted in the button's number (that counts states). */}
          <div role="radiogroup" aria-labelledby="sb-sort-head" className="sb-fsort" data-testid="sb-sort">
            <div id="sb-sort-head" className="sb-fhead">
              Sort tasks
            </div>
            {SB_SORTS.map((o) => (
              <label key={o.id} className="sb-fopt">
                <input type="radio" name="sb-sort" value={o.id} data-testid={'sb-sort-' + o.id} checked={prefs.sort === o.id} onChange={() => prefs.setSort(o.id)} />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
          <div className="sb-ffoot">
            <button type="button" data-testid="sb-filter-reset" onClick={prefs.reset}>
              Reset to default
            </button>
            <button type="button" data-testid="sb-filter-all" onClick={() => prefs.setFilter(ALL_STATES)}>
              Show all
            </button>
          </div>
        </div>
      </Popover>
      <div className="sb-tree" data-testid="sb-tree" role="group" aria-label={group === 'actions' ? 'Open requests' : 'Agents and tasks'}>
        {children}
      </div>
    </div>
  )
}

/** The tasks the lists show (their column; not shown: done and read before this week). */
function useRows(board: Board | null): Row[] {
  const later = useTaskStateOverrides()
  return useMemo(() => {
    const now = Date.now()
    const out: Row[] = []
    for (const t of board?.tasks ?? []) {
      const col = columnOf(t, now)
      if (col) out.push({ t, col })
    }
    return out
  }, [board, later])
}

/** The open agent and the open task (in its agent's page): their rows are the selected ones. */
function useSelection() {
  const { route } = useApp()
  const onAgent = route.view === 'agent' && !!route.s
  return { agent: onAgent && !route.k ? route.s : null, task: onAgent && route.k ? route.k : null }
}

/**
 * What the person is looking at stays listed (docs/v3/usecases.md UC12): the open task, and, while an
 * agent's stream is open, each of that agent's tasks the list showed meanwhile, stay in the list though
 * the filter would hide them now (read, so no longer Unread; a done one then goes to Done). They go once
 * the person opens something else (another task, another agent, another screen). What the person did
 * to a stream's task themselves is not undone: set aside (Later) or set done by hand, it goes. Returns,
 * for a row the list keeps so, the column it was listed under (its row stays where it was and shows its
 * state as it is now), else null.
 */
function useLookedAt(rows: Row[], filter: Set<SbState>, owner: (t: BoardTask) => string | null): (r: Row) => Col | null {
  const { route } = useApp()
  const onAgent = route.view === 'agent' && !!route.s
  const open = onAgent ? route.k : null
  const key = onAgent ? route.s + '|' + (route.k ?? '') : ''
  const ref = useRef({ key, cols: new Map<string, Col>() })
  const s = ref.current
  // Idempotent updates during render (a re-render, or StrictMode's double render, changes nothing more).
  if (s.key !== key) Object.assign(s, { key, cols: new Map<string, Col>() })
  if (onAgent)
    for (const r of rows) {
      if (s.cols.has(r.t.id)) continue
      // The open task, even one the filter hides; the stream's: the ones it listed.
      if (open ? r.t.id === open : owner(r.t) === route.s && shown(r.t, r.col, filter)) s.cols.set(r.t.id, r.col)
    }
  const cols = s.cols
  return (r) => {
    const c = cols.get(r.t.id)
    if (!c) return null
    if (r.t.id !== open && (r.col === 'later' || r.t.manual_status === 'done')) return null
    return c
  }
}

/** Agent view: each agent in the person's order (agentOrder.ts: drag a row, Alt+↑ / Alt+↓, or its menu),
 *  its shown tasks beneath; one with none shown has no fold of its own (no hidden count: the filter
 *  hides what it hides; Show all in the filter brings it back; owner decision, 2026-12-01). Last under
 *  each, its tasks of the week the filter hides, any status, in a "Recent (N)" fold (RecentFold; also
 *  right under an agent with none shown). Chief is not listed (its entry is
 *  the float, the phone's Chief tab): its open requests stay in the Actions view and the counts. */
function AgentView({ board }: { board: Board | null }) {
  const { sessions } = useApp()
  const prefs = useSidebarPrefs()
  const { agents } = useAgentLists()
  const rows = useRows(board)
  const sel = useSelection()
  const order = useAgentOrder(agents)
  // Needs you per agent, in the summary's unit, its tasks counted under the agent that shows them.
  const ny = useMemo(() => needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent, [board, sessions, rows])
  const kept = useLookedAt(rows, prefs.filter, (t) => taskOwner(t, sessions ?? []))
  const list = (() => {
    const by = new Map<string, Row[]>()
    for (const r of rows) {
      const s = taskOwner(r.t, sessions ?? [])
      if (!s) continue
      if (!by.has(s)) by.set(s, [])
      by.get(s)!.push(r)
    }
    const now = Date.now()
    // A row kept though the filter hides it now (useLookedAt) sorts where it was listed.
    const col = (r: Row) => (shown(r.t, r.col, prefs.filter) ? r.col : (kept(r) ?? r.col))
    return order.ordered.map((a) => {
      // Sorted as chosen, a kept row by the heading it was listed under.
      const mine = sortRows((by.get(a.id) ?? []).map((r) => ({ ...r, col: col(r), row: r })), prefs.sort).map((x) => x.row)
      // The recent ones the filter hides, any status, go in the agent's "Recent" fold. One the list keeps
      // (the open task: useLookedAt) stays in the fold while it is open (a row opened there does not jump
      // up the list); with the fold closed it is listed with the tasks, as any kept row.
      const hidden = recentHidden(mine.filter((r) => !shown(r.t, r.col, prefs.filter)), now)
      const inFold = new Set(prefs.recentOpen[a.id] ? hidden.map((r) => r.t.id) : [])
      const visible = mine.filter((r) => shown(r.t, r.col, prefs.filter) || (!!kept(r) && !inFold.has(r.t.id)))
      const listed = new Set(visible.map((r) => r.t.id))
      return { a, mine, visible, recent: hidden.filter((r) => !listed.has(r.t.id)) }
    })
  })()
  const menu = useListContextMenu<BoardTask>({ key: (t) => t.id })
  const agentMenu = useListContextMenu<Session>({ key: (a) => a.id, longPress: false })
  const wrap = useRef<HTMLDivElement>(null)
  // After a move from the keyboard or the menu: the moved agent keeps (or gets) the focus.
  const refocus = useRef<string | null>(null)
  const moveTo = (id: string, index: number, focus = false) => {
    if (focus) refocus.current = id
    order.move(id, index)
  }
  useEffect(() => {
    const id = refocus.current
    if (!id) return
    refocus.current = null
    wrap.current?.querySelector<HTMLElement>(`[data-agent-group][data-session="${CSS.escape(id)}"] [data-testid="sb-agent-open"]`)?.focus()
  }, [order.ordered])
  const dnd = useAgentDrag(wrap, (id, index) => moveTo(id, index))
  const ids = list.map((x) => x.a.id)
  // Where the dragged agent would land: a line before the agent at that index among the others (or after the last).
  const dropAt = (id: string): 'before' | 'after' | null => {
    const d = dnd.drag
    if (!d || id === d.id) return null
    const others = ids.filter((x) => x !== d.id)
    const i = others.indexOf(id)
    if (i === d.over) return 'before'
    if (i === others.length - 1 && d.over === others.length) return 'after'
    return null
  }
  const menuAgent = agentMenu.item ? list.find((x) => x.a.id === agentMenu.item!.id)?.a : undefined
  const menuIndex = menuAgent ? ids.indexOf(menuAgent.id) : -1
  if (!list.length) return null
  return (
    <div ref={wrap} className="sb-agents" data-testid="sb-agents" data-dragging={dnd.drag?.id} onClickCapture={dnd.clickCapture}>
      {list.map(({ a, visible, recent }, index) => {
        const empty = visible.length === 0
        const o = prefs.agentFolds[a.id]
        // A fold by hand holds while the agent's "nothing shown" stays as it was then; else the default.
        const fold = o && o.empty === empty ? o.fold : empty
        const tasks = fold || empty ? [] : visible
        const drop = dropAt(a.id)
        return (
          <div
            key={a.id}
            className={'sb-agroup' + (drop ? ' drop-' + drop : '') + (dnd.drag?.id === a.id ? ' dragging' : '')}
            data-testid="sb-agent-group"
            data-agent-group=""
            data-session={a.id}
            data-drop={drop ?? undefined}
          >
            <AgentLine
              a={a}
              counts={board?.agents?.[a.id]}
              needs={ny.get(a.id) ?? NONE}
              sel={sel.agent === a.id}
              fold={fold}
              canFold={!empty}
              onFold={() => prefs.setAgentFold(a.id, !fold, empty)}
              rowProps={{
                ...agentMenu.props(a),
                onPointerDown: (e: React.PointerEvent<HTMLElement>) => dnd.start(a.id, e),
              }}
              onMoveKey={(d) => moveTo(a.id, d === 'top' ? 0 : index + (d === 'up' ? -1 : 1), true)}
            />
            {tasks.map((r) => (
              <TaskLine key={r.t.id} r={r} indent sel={sel.task === r.t.id} menuProps={menu.props(r.t)} />
            ))}
            {/* Under the shown tasks (or right under the agent when none is shown), unless folded by hand. */}
            {(empty || !fold) && recent.length > 0 && (
              <RecentFold agent={a} rows={recent} open={!!prefs.recentOpen[a.id]} onToggle={(o) => prefs.setRecentOpen(a.id, o)} sel={sel.task} menu={menu} />
            )}
          </div>
        )
      })}
      <span className="sr-only" aria-live="polite" data-testid="sb-agent-order-said">
        {order.said}
      </span>
      {menu.item && <TaskMenu t={board?.tasks.find((x) => x.id === menu.item!.id) ?? menu.item} at={menu.at} onClose={menu.close} />}
      <ContextMenu at={menuAgent ? agentMenu.at : null} onClose={agentMenu.close} testid="sb-agent-menu">
        {menuAgent && (
          <>
            <MenuItem testid="sb-agent-move-top" disabled={menuIndex <= 0} hint={<Kbd>{altKey}⇧↑</Kbd>} onClick={() => (agentMenu.close(), moveTo(menuAgent.id, 0, true))}>
              Move to top
            </MenuItem>
            <MenuItem testid="sb-agent-move-up" disabled={menuIndex <= 0} hint={<Kbd>{altKey}↑</Kbd>} onClick={() => (agentMenu.close(), moveTo(menuAgent.id, menuIndex - 1, true))}>
              Move up
            </MenuItem>
            <MenuItem testid="sb-agent-move-down" disabled={menuIndex >= ids.length - 1} hint={<Kbd>{altKey}↓</Kbd>} onClick={() => (agentMenu.close(), moveTo(menuAgent.id, menuIndex + 1, true))}>
              Move down
            </MenuItem>
          </>
        )}
      </ContextMenu>
    </div>
  )
}

/** The "Recent" fold: how far back it looks (a week: the Done scope's, all the server lists of done tasks;
 *  older ones are found with Search or the filter's Show all) and how many it lists at most. */
const RECENT_MAX = 10

/** When something last happened on the task, for the "Recent" fold: a done one, when it was done; one set
 *  aside, the later of its last activity and when it was set aside (setting it aside is recent too); else
 *  its last activity (a message or a status change). */
function recentAt(r: Row, now: number): number {
  if (r.t.status === 'done') return doneAt(r.t)
  const at = Date.parse(r.t.last_activity ?? r.t.updated_at)
  const later = r.col === 'later' ? Date.parse(laterOf(r.t.id, r.t, now)?.at ?? '') : NaN
  return Number.isFinite(later) && !(later <= at) ? later : at
}

/** Of an agent's tasks the filter hides, any status (done read or unread, Working, Blocked, Needs you,
 *  Later: each with its own mark), the ones with something in the last 7 days, newest first, at most
 *  RECENT_MAX. */
function recentHidden(hidden: Row[], now: number): Row[] {
  return hidden
    .map((r) => ({ r, at: recentAt(r, now) }))
    .filter((x) => x.at >= now - WEEK)
    .sort((x, z) => z.at - x.at)
    .slice(0, RECENT_MAX)
    .map((x) => x.r)
}

/** The quiet fold at the end of an agent's tasks: "Recent (N)", folded by default (kept per agent in this
 *  browser: layout v3SbRecent); open, the tasks as the list's own rows (their mark, ring, hover card, menu). */
function RecentFold({ agent, rows, open, onToggle, sel, menu }: { agent: Session; rows: Row[]; open: boolean; onToggle: (open: boolean) => void; sel: string | null; menu: { props: (t: BoardTask) => Record<string, unknown> } }) {
  const id = 'sb-recent-' + agent.id
  const name = agent.role === 'chief' ? 'Chief' : agent.name
  return (
    <>
      <button
        type="button"
        className="sb-recent"
        data-testid="sb-recent"
        data-n={rows.length}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`Recent (${rows.length}), ${name}`}
        onClick={() => onToggle(!open)}
      >
        <span>Recent ({rows.length})</span>
        <IconChevronRight size={10} className={'sb-chev' + (open ? ' open' : '')} aria-hidden />
      </button>
      {open && (
        <div id={id} className="sb-recent-list" role="group" aria-label={`Recent, ${name}`} data-testid="sb-recent-list">
          {rows.map((r) => (
            <TaskLine key={r.t.id} r={r} indent sel={sel === r.t.id} menuProps={menu.props(r.t)} />
          ))}
        </div>
      )}
    </>
  )
}

/** The Alt key's name on this keyboard. */
const altKey = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt+'

function AgentLine({ a, counts, needs, sel, fold, canFold, onFold, rowProps, onMoveKey }: { a: Session; counts?: Board['agents'][string]; needs: NeedsYou; sel: boolean; fold: boolean; canFold: boolean; onFold: () => void; rowProps: Record<string, unknown>; onMoveKey: (d: 'up' | 'down' | 'top') => void }) {
  const { setOverlay, navigate, route } = useApp()
  const nav = useNav()
  const asks = needs.total
  const waits = asks > 0
  const dot = a.status === 'working' ? 'd-work v-live' : waits ? 'd-wait' : a.status === 'ended' ? 'd-done' : 'd-idle'
  const dotTitle = a.status === 'working' ? 'Working' : waits ? 'Needs you' : a.status === 'ended' ? 'Ended' : a.status === 'starting' ? 'Starting' : 'Idle'
  const name = a.role === 'chief' ? 'Chief' : a.name
  const u = counts?.unread ?? 0
  return (
    // Dot, name, then the fold chevron right after the name (no column of its own: it cost the tasks
    // their width); the rest of the row (badges) opens the stream like the name.
    <div
      {...rowProps}
      className={'sb-agent' + (sel ? ' sel' : '')}
      data-testid="sb-agent"
      data-session={a.id}
      data-folded={fold || undefined}
      aria-current={sel || undefined}
      onClick={(e) => {
        if (!(e.target as Element).closest('button')) nav.agent(a.id)
      }}
    >
      <button
        type="button"
        className="sb-aname"
        data-testid="sb-agent-open"
        title={`${name}: open its stream\nDrag to reorder (or ${altKey}↑ / ${altKey}↓)`}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        onClick={() => nav.agent(a.id)}
        onKeyDown={(e) => {
          if (!e.altKey || e.metaKey || e.ctrlKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
          e.preventDefault()
          e.stopPropagation()
          onMoveKey(e.key === 'ArrowUp' ? (e.shiftKey ? 'top' : 'up') : 'down')
        }}
      >
        <span className={'v-dot ' + dot} data-testid="sb-agent-dot" data-state={dotTitle} role="img" aria-label={dotTitle} title={dotTitle} />
        <span className="sb-nm">{name}</span>
      </button>
      {canFold && (
        <button type="button" className="sb-fold" data-testid="sb-agent-fold" aria-label={(fold ? 'Unfold ' : 'Fold ') + name} aria-expanded={!fold} title={fold ? 'Unfold' : 'Fold'} onClick={onFold}>
          <IconChevronRight size={11} className={'sb-chev' + (fold ? '' : ' open')} aria-hidden />
        </button>
      )}
      <span className="sb-badges">
        {asks > 0 && (
          <span className="v-badge w" data-testid="sb-agent-needs" data-n={asks} role="img" title={needsYouTitle(needs)} aria-label={needsYouTitle(needs)}>
            ? {asks}
          </span>
        )}
        {u > 0 && (
          <span className="v-badge u" data-testid="sb-agent-unread" role="img" title={unreadText(u)} aria-label={unreadText(u)}>
            {u}
          </span>
        )}
      </span>
      <button
        type="button"
        className="sb-new"
        data-testid="sb-agent-new"
        aria-label={'New message to ' + name}
        title={'New message to ' + name}
        onClick={() => {
          // The New message dialog is V3App's: from another screen (Slack, My issues), the agent's page first.
          if (!['main', 'agent', 'agents', 'search', 'task'].includes(route.view)) navigate({ view: 'agent', s: a.id, k: null, m: null, tab: 'inbox' }, { push: true })
          setOverlay({ kind: 'v3-new', to: a.id } as never)
        }}
      >
        <IconCompose size={14} aria-hidden />
      </button>
    </div>
  )
}

function TaskLine({ r, indent, sel, agentName, menuProps }: { r: Row; indent?: boolean; sel: boolean; agentName?: string; menuProps: Record<string, unknown> }) {
  const { t, col } = r
  const nav = useNav()
  const { density } = useSidebarPrefs()
  const unread = isUnread(t, col)
  // A working task keeps its ring even with something unread (the 600 weight says unread): without a
  // status word on the row, a ● there would hide that it is working.
  const ic = COL_ICON[col]
  const label = markLabel(t, col, unread)
  const note = !!progressOf(t)
  const doing = standing(t)?.text ?? ''
  const sub = [agentName, doing].filter(Boolean).join(' · ')
  const word = wordOf(t, col)
  const when = density === 'rich' ? ago(t.status_at && col === 'needs' ? t.status_at : (t.last_activity ?? t.updated_at)) : ''
  return (
    <button
      type="button"
      {...menuProps}
      className={'sb-task' + (indent ? ' in' : '') + (col === 'needs' ? ' needs' : '') + (unread && col !== 'needs' ? ' unr' : '') + (sel ? ' sel' : '')}
      data-testid="sb-task"
      data-task={t.id}
      data-state={col}
      data-unread={unread || undefined}
      aria-current={sel || undefined}
      // The full title is in the hover card (TaskHoverCard): no native tooltip over it.
      onClick={() => nav.task(t.id)}
    >
      <span className="sb-l1">
        <span role="img" aria-label={label} className={'sb-ic t-' + ic.tone} data-testid="sb-task-icon" data-state={col} title={label}>
          {col === 'work' ? <WorkRing spin /> : ic.icon}
        </span>
        {t.kind === 'goal' && <IconGoal size={12} className="sb-goal" aria-hidden />}
        <span className="sb-tt">{t.title}</span>
        {note && density !== 'rich' && <Note t={t} tone={word.tone} />}
        {when && (
          <span className="sb-time" data-testid="sb-task-time">
            {when === 'now' ? 'now' : when}
          </span>
        )}
      </span>
      {density === 'rich' && (
        <span className="sb-l2">
          {sub && (
            <span className="sb-sub" data-testid="sb-task-sub">
              {sub}
            </span>
          )}
          {note && <Note t={t} tone={word.tone} />}
        </span>
      )}
    </button>
  )
}

// ---- Status view ----

const STATUS_HEADS: { col: Col; label: string; open: boolean }[] = [
  { col: 'needs', label: 'Needs you', open: true },
  { col: 'work', label: 'Working', open: true },
  { col: 'read', label: 'Done · unread', open: true },
  { col: 'wait', label: 'Blocked', open: false },
  { col: 'done', label: 'Done', open: false },
  { col: 'later', label: 'Later', open: false },
]

/** Status view: the shown tasks under their status's heading (Needs you, Working, Done · unread open; the rest folded). */
function StatusView({ board }: { board: Board | null }) {
  const { sessions } = useApp()
  const prefs = useSidebarPrefs()
  const sel = useSelection()
  const menu = useListContextMenu<BoardTask>({ key: (t) => t.id })
  const rows = useRows(board)
  const kept = useLookedAt(rows, prefs.filter, (t) => taskOwner(t, sessions ?? []))
  // Chief's tasks are not listed (Chief is not one among the agents; its requests are in Actions).
  const chief = new Set((sessions ?? []).filter((s) => s.role === 'chief').map((s) => s.id))
  const listed = rows.filter((r) => !(chief.size && chief.has(taskOwner(r.t, sessions ?? []) ?? '')))
  // A row kept though the filter hides it now (useLookedAt) stays under the heading it was listed under.
  const under = new Map<string, Col>()
  for (const r of listed) if (!shown(r.t, r.col, prefs.filter) && kept(r)) under.set(r.t.id, kept(r)!)
  const cols = columns(
    listed.filter((r) => shown(r.t, r.col, prefs.filter) || under.has(r.t.id)).map((r) => r.t),
    Date.now(),
    'week',
    (t) => under.get(t.id),
  )
  // Status (the default): each heading's own order (taskState.ts: columns); else the chosen one, within
  // each heading (a kept row stays under the heading it was listed under).
  if (prefs.sort !== 'status') {
    for (const c of Object.keys(cols) as Col[]) cols[c] = sortRows(cols[c].map((t) => ({ t, col: c })), prefs.sort).map((r) => r.t)
  }
  const nameOf = (t: BoardTask) => {
    const id = taskOwner(t, sessions ?? [])
    const s = id ? sessions?.find((x) => x.id === id) : undefined
    return s ? (s.role === 'chief' ? 'Chief' : s.name) : ''
  }
  return (
    <>
      {STATUS_HEADS.map(({ col, label, open }) => {
        const list = cols[col]
        if (!list.length) return null
        const fold = prefs.statusFolds[col] ?? !open
        return (
          <div key={col} className="sb-sgroup" data-testid="sb-status-group" data-col={col}>
            <button type="button" className="sb-shead" data-testid="sb-status-head" data-col={col} aria-expanded={!fold} onClick={() => prefs.setStatusFold(col, !fold)}>
              <span>
                {label} · {list.length}
              </span>
              <IconChevronRight size={11} className={'sb-chev' + (fold ? '' : ' open')} aria-hidden />
            </button>
            {!fold && list.map((t) => <TaskLine key={t.id} r={{ t, col: under.has(t.id) ? (columnOf(t) ?? col) : col }} sel={sel.task === t.id} agentName={nameOf(t)} menuProps={menu.props(t)} />)}
          </div>
        )
      })}
      {menu.item && <TaskMenu t={board?.tasks.find((x) => x.id === menu.item!.id) ?? menu.item} at={menu.at} onClose={menu.close} />}
    </>
  )
}

// ---- Actions view ----

/** Actions view: every agent's open requests, Questions then To confirm (Got it answers from here); with
 *  two or more of Chief's proposed answers waiting, a button to review and approve them together. A
 *  row's menu (right-click, long-press, Shift+F10) opens it or snoozes it; the snoozed ones fold under
 *  "Snoozed (N)" at the end, each with Unsnooze. */
function ActionsView({ actions }: { actions: OpenActions }) {
  const app = useApp()
  const { sessions, isPhone } = app
  const menu = useListContextMenu<Request>({ key: (r) => r.id })
  const nameOf = (r: Request) => {
    const s = sessions?.find((x) => x.id === r.session_id)
    return s ? (s.role === 'chief' ? 'Chief' : s.name) : ''
  }
  if (actions.requests === null) return null
  const snoozed = <SnoozedList items={actions.snoozed} where={(r) => [nameOf(r), r.task_title].filter(Boolean).join(' · ')} testid="sb-snoozed" />
  if (!actions.requests.length)
    return (
      <>
        <div className="sb-empty" data-testid="sb-actions-empty">
          No open requests.
        </div>
        {snoozed}
      </>
    )
  return (
    <>
      <div className="sb-batch">
        <ChiefProposalsBatch reqs={actions.requests} agentName={nameOf} onDone={actions.reload} phone={isPhone} />
      </div>
      {actions.questions.length > 0 && (
        <div className="sb-sgroup" data-testid="sb-actions-questions">
          <div className="sb-shead static">Questions · {actions.questions.length}</div>
          {actions.questions.map((r) => (
            <ActionLine key={r.id} r={r} agent={nameOf(r)} menuProps={menu.props(r)} />
          ))}
        </div>
      )}
      {actions.confirms.length > 0 && (
        <div className="sb-sgroup" data-testid="sb-actions-confirm">
          <div className="sb-shead static">To confirm · {actions.confirms.length}</div>
          {actions.confirms.map((r) => (
            <ActionLine key={r.id} r={r} agent={nameOf(r)} onGotIt={actions.gotIt} menuProps={menu.props(r)} />
          ))}
        </div>
      )}
      {snoozed}
      {menu.item && <RequestRowMenu r={menu.item} at={menu.at} onClose={menu.close} onOpen={() => void openRef(menu.item!.id, app, true)} />}
    </>
  )
}

function ActionLine({ r, agent, onGotIt, menuProps }: { r: Request; agent: string; onGotIt?: (r: Request) => Promise<boolean>; menuProps?: Record<string, unknown> }) {
  const app = useApp()
  const { density } = useSidebarPrefs()
  const [busy, setBusy] = useState(false)
  const open = () => void openRef(r.id, app, true)
  const answer = gotItAnswer(r)
  const kindLabel = r.kind === 'command' ? 'Command' : r.kind === 'action' ? 'Action' : r.kind === 'approval' ? 'Approval' : 'Question'
  const sub = [agent, r.task_title].filter(Boolean).join(' · ')
  // The mark alone says what it is (no word on the row): its name for screen readers and its tooltip.
  const mark = r.kind === 'question' ? 'Needs you' : kindLabel
  return (
    <div className="sb-action" data-testid="sb-action" data-request={r.id} data-kind={r.kind}>
      <button type="button" className="sb-action-main" data-testid="sb-action-open" title={`${kindLabel}: ${r.title}`} onClick={open} {...menuProps}>
        <span className="sb-l1">
          <span role="img" aria-label={mark} title={mark} className={'sb-ic ' + (r.kind === 'question' ? 't-wait' : 't-subtle')} data-testid="sb-action-icon">
            {r.kind === 'question' ? '?' : r.kind === 'command' ? '$' : r.kind === 'approval' ? '✓' : '!'}
          </span>
          <span className="sb-tt">{r.title || r.command || kindLabel}</span>
          {r.kind === 'question' && <AutoCountdown at={autoAtMs(r)} />}
        </span>
        {density === 'rich' && (
          <span className="sb-l2">
            <span className="sb-sub">{sub}</span>
          </span>
        )}
      </button>
      {onGotIt &&
        (answer ? (
          <button
            type="button"
            className="sb-gotit"
            data-testid="sb-action-gotit"
            disabled={busy}
            title={`Got it: answers ${answer}`}
            onClick={() => {
              setBusy(true)
              onGotIt(r)
                .catch((e) => app.error(e))
                .finally(() => setBusy(false))
            }}
          >
            Got it
          </button>
        ) : (
          <button type="button" className="sb-gotit" data-testid="sb-action-card" title={r.kind === 'approval' ? 'Open its card to approve or reject it' : 'Open its card to allow or deny it'} onClick={open}>
            Open
          </button>
        ))}
    </div>
  )
}

/** A question that answers itself (auto_at): the time left. Nothing without one. */
function AutoCountdown({ at }: { at: number | null }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!at) return
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [at])
  if (!at) return null
  const s = Math.max(0, Math.round((at - now) / 1000))
  return (
    <span className="sb-note" data-testid="sb-action-countdown" title="Answers itself with the recommended choice then">
      {s >= 60 ? `${Math.floor(s / 60)}m` : `${s}s`}
    </span>
  )
}

/** The phone's Now, under its cards: a flat list of tasks (their agent named under each title) as the
 *  sidebar's rows, attention first (To read, then Working), most recent first. */
export function TaskRows({ board, cols, testid }: { board: Board | null; cols: Col[]; testid: string }) {
  const { sessions } = useApp()
  const sel = useSelection()
  const menu = useListContextMenu<BoardTask>({ key: (t) => t.id })
  const rows = useRows(board)
    .filter((r) => cols.includes(r.col))
    .sort((x, z) => COL_RANK[x.col] - COL_RANK[z.col] || ((x.t.last_activity ?? '') < (z.t.last_activity ?? '') ? 1 : -1))
  const nameOf = (t: BoardTask) => {
    const id = taskOwner(t, sessions ?? [])
    const s = id ? sessions?.find((x) => x.id === id) : undefined
    return s ? (s.role === 'chief' ? 'Chief' : s.name) : ''
  }
  if (!rows.length) return null
  return (
    <div className="sb-tree" data-testid={testid} role="group" aria-label="Tasks">
      {rows.map((r) => (
        <TaskLine key={r.t.id} r={r} sel={sel.task === r.t.id} agentName={nameOf(r.t)} menuProps={menu.props(r.t)} />
      ))}
      {menu.item && <TaskMenu t={board?.tasks.find((x) => x.id === menu.item!.id) ?? menu.item} at={menu.at} onClose={menu.close} />}
    </div>
  )
}
