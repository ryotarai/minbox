// The sidebar's list (every size: beside the content, or a phone's home at full width): one row above the list, then
// the list. The row: what waits on the person in a few words, the density (Compact: a line per task;
// Rich: two, the second "agent · doing now") and the filter menu: which task states show, how the list
// is grouped and the order of the tasks. Group by: Agent (each agent with its tasks beneath, the
// default), Status (the tasks under Needs you / Working / Done · unread / Blocked / Done / Later headings)
// or None (every agent's tasks in one list, no headings: each row names its agent; stored as 'all').
// Grouped by Status or None, the agent strip (AgentStrip.tsx) sits between the row and the list: every
// agent side by side, a tap away (off in the filter menu: Agents across the top).
// Owner decision, 2026-12-01: the segmented Agent | Status | All switch is gone, Group by is in the menu.
// Grouping, density, filter, order and folds are kept in this browser (the layout, lib/app.tsx). The open requests are answered
// in the Catch up / Actions pane beside an agent or a task (where there is no room for it: the dock); the sidebar
// lists tasks only (owner decision, 2026-12-01: the Actions view is gone).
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
import IconClock from 'lucide-react/icons/clock'
import { ago, standing, type Board, type BoardTask } from './data'
import { attentionCounts, baseColumnOf, columnOf, columns, DAY, doneAt, laterOf, needsYouOf, useTaskStateOverrides, type Col } from './taskState'
import { NONE, needsYouTitle, type NeedsYou } from './needsYou'
import { taskOwner, useNav } from './parts'
import { TaskMenu } from './TaskMenu'
import { useAgentLists } from './AgentNav'
import { useAgentDrag, useAgentOrder } from './agentOrder'
import { ProgressRing, progressOf } from './ProgressRing'
import { TaskHoverCard } from './TaskHoverCard'
import { WorkRing } from './WorkRing'
import { unreadText } from '../components/ProjectMenu'
import { AgentStrip } from './AgentStrip'
import './sidebar.css'

export type SbGroup = 'agent' | 'status' | 'all'
export type SbDensity = 'compact' | 'rich'
/** The filter's task states. */
export type SbState = 'needs' | 'working' | 'unread' | 'recent' | 'waiting' | 'later' | 'done'

/** The four statuses first; then the three that are not a status: Unread (a task with something unread, in
 *  any status), Recent (a task with something in the last 24 hours, in any status, Later too: recentAt;
 *  older ones a page at a time with "Show older") and Later (set aside). */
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

/** The filter menu's Group by choices, in order (Agent, the default, first). None, the flat list, keeps
 *  the id of the All view it was (the stored value stays 'all', so a choice made before still holds). */
export const SB_GROUPS: { id: SbGroup; label: string }[] = [
  { id: 'agent', label: 'Agent' },
  { id: 'status', label: 'Status' },
  { id: 'all', label: 'None' },
]
export const SB_DEFAULT_GROUP: SbGroup = 'agent'
/** The stored grouping, as one of today's: the Actions view (gone, 2026-12-01) reads as None, the flat
 *  list that puts what needs the person first (its default order); anything unknown as Agent. */
export function groupOf(v: string | undefined): SbGroup {
  if (v === 'actions') return 'all'
  return SB_GROUPS.find((g) => g.id === v)?.id ?? SB_DEFAULT_GROUP
}

/** The order of the tasks within an agent (Agent view), within a heading (Status view) and in All; the agents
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
  const group = groupOf(layout.v3SbGroup)
  const density: SbDensity = layout.v3SbDensity ?? 'rich'
  // Recent is kept on its own key (v3SbNoRecent: on unless turned off), so a filter kept from before it
  // existed starts with it on.
  const filter = new Set<SbState>(((layout.v3SbFilter as SbState[] | undefined) ?? SB_DEFAULT_FILTER).filter((x) => ALL_STATES.includes(x) && x !== 'recent'))
  if (!layout.v3SbNoRecent) filter.add('recent')
  const sort: SbSort = SB_SORTS.find((x) => x.id === layout.v3SbSort)?.id ?? SB_DEFAULT_SORT
  return {
    group,
    /** The agent strip across the top (Status and None only: AgentStrip.tsx); on unless turned off. */
    strip: !layout.v3SbNoStrip,
    setStrip: (on: boolean) => setLayout({ v3SbNoStrip: !on }),
    density,
    filter,
    sort,
    setSort: (o: SbSort) => setLayout({ v3SbSort: o }),
    /** Reset to default: the filter, the grouping and the order. */
    reset: () => setLayout({ v3SbFilter: SB_DEFAULT_FILTER.filter((x) => x !== 'recent'), v3SbNoRecent: false, v3SbNoStrip: false, v3SbGroup: SB_DEFAULT_GROUP, v3SbSort: SB_DEFAULT_SORT }),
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

/** Recent's window: a task with something in the last 24 hours. Older ones come a page at a time (at most
 *  OLDER_PAGE, newest first) with the list's "Show older" row (ShowOlder), not kept across a reload. */
const RECENT_MS = DAY
const OLDER_PAGE = 10

/** Whether the filter's states show the task, Recent aside: its state is checked, or it is unread and
 *  Unread is (not in Later: set aside is set aside). */
function byState(t: BoardTask, col: Col, filter: Set<SbState>): boolean {
  if (filter.has(COL_STATE[col])) return true
  return col !== 'later' && filter.has('unread') && isUnread(t, col)
}

/** Whether the filter shows the task: by its state (byState), or Recent is on and it had something in the
 *  last 24 hours (any status, Later too: the "Recent" fold's rule, recentAt; inline, no cap: the list's
 *  own order and filter decide, and the fold then has nothing left) or "Show older" brought it in (older:
 *  their ids, recentPage). */
export function shown(t: BoardTask, col: Col, filter: Set<SbState>, now = Date.now(), older?: Set<string>): boolean {
  if (byState(t, col, filter)) return true
  return filter.has('recent') && (recentAt({ t, col }, now) >= now - RECENT_MS || !!older?.has(t.id))
}

/** Recent's page of some rows (an agent's, or a whole list's): of the ones the filter's states hide, any
 *  status, newest first (recentAt), the ones of the last 24 hours (at most cap: the fold's RECENT_MAX)
 *  and then `more` older ones ("Show older", OLDER_PAGE a press); older: whether any is left past them. */
function recentPage(rows: Row[], filter: Set<SbState>, more: number, now: number, cap = Infinity): { rows: Row[]; ids: Set<string>; older: boolean } {
  const all = rows
    .filter((r) => !byState(r.t, r.col, filter))
    .map((r) => ({ r, at: recentAt(r, now) }))
    .sort((x, z) => z.at - x.at)
  const n = Math.min(all.filter((x) => x.at >= now - RECENT_MS).length, cap) + more
  const page = all.slice(0, n).map((x) => x.r)
  return { rows: page, ids: new Set(page.map((r) => r.t.id)), older: all.length > n }
}

/** The quiet row at the end of a list (or of an agent's tasks, or of its open Recent fold) that brings in
 *  the next OLDER_PAGE older tasks; gone when none is left. No count (it says what it does, not how many
 *  are hidden). flat: in a list with no indent (Status, All). */
function ShowOlder({ label, onClick, flat }: { label: string; onClick: () => void; flat?: boolean }) {
  return (
    <button type="button" className={'sb-recent sb-older' + (flat ? ' flat' : '')} data-testid="sb-show-older" aria-label={label} onClick={onClick}>
      <span>Show older</span>
    </button>
  )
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

/** The list (grouped as the filter menu says). board: V3App's (or the standalone sidebar's). preview: drawn as a
 *  picture (SidebarChooser.tsx), without the hover card. */
export function SidebarTree({ board, preview }: { board: Board | null; preview?: boolean }) {
  const { group } = useSidebarPrefs()
  const { sessions } = useApp()
  // A task set aside (its menu's Later) moves at once.
  useTaskStateOverrides()
  const att = attentionCounts(board)
  // Chief is not listed (its tasks are in its float, the phone's Chief row in the sidebar), but what it waits on still
  // counts: said in the title.
  const chief = (sessions ?? []).find((s) => s.role === 'chief')
  const fromChief = useMemo(() => (chief ? (needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent.get(chief.id)?.total ?? 0) : 0), [board, sessions, chief])
  const needsLabel = needsYouTitle(att.needsYou) + (fromChief ? ` (${fromChief} from Chief)` : '')
  const needs: Mark = { n: att.needs, icon: '?', tone: 'wait', label: needsLabel, testid: 'sb-summary-needs' }
  const marks: Mark[] = [needs, { n: att.read, icon: '●', tone: 'work', label: `${att.read} done, unread`, testid: 'sb-summary-unread' }]
  return (
    <>
      <Frame marks={marks} none="Nothing waits on you" board={board}>{group === 'agent' ? <AgentView board={board} /> : group === 'status' ? <StatusView board={board} /> : <AllView board={board} />}</Frame>
      {!preview && <TaskHoverCard board={board} />}
    </>
  )
}

/** A count in the summary: shown as its icon and number (one line at any sidebar width), said in full
 *  (label, with its number) in its title. */
type Mark = { n: number; icon: string; tone: string; label: string; testid?: string }

/** The row above the list (summary, density, the filter button), the filter's menu, and the list. */
function Frame({ marks, none, board, children }: { marks: Mark[]; none: string; board: Board | null; children: React.ReactNode }) {
  const on = marks.filter((m) => m.n > 0)
  const summary = on.map((m) => m.label).join(' · ') || none
  const prefs = useSidebarPrefs()
  const { group, density, filter } = prefs
  const [filterEl, setFilterEl] = useState<HTMLElement | null>(null)
  // The button is lit when the list is not the default one: the states shown or the grouping (the order
  // does not light it; the count is the states').
  const filterOn = SB_DEFAULT_FILTER.length !== filter.size || SB_DEFAULT_FILTER.some((x) => !filter.has(x)) || group !== SB_DEFAULT_GROUP
  return (
    <div className="sb-tree-wrap" data-testid="sb-tree-wrap" data-group={group} data-density={density}>
      <div className="sb-switch">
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
          <button
            type="button"
            className={'sb-filter' + (filterOn ? ' on' : '')}
            data-testid="sb-filter"
            aria-haspopup="true"
            aria-expanded={!!filterEl}
            aria-label={`Filter, group and sort tasks: ${SB_STATES.filter((s) => filter.has(s.id))
              .map((s) => s.label)
              .join(', ') || 'none'}; grouped by ${SB_GROUPS.find((x) => x.id === group)!.label}; sorted by ${SB_SORTS.find((x) => x.id === prefs.sort)!.label}`}
            title="Filter, group and sort tasks"
            onClick={(e) => setFilterEl(filterEl ? null : e.currentTarget)}
          >
            <IconFilter size={12} aria-hidden />
            <span data-testid="sb-filter-count">{filter.size}</span>
          </button>
        </div>
      </div>
      <Popover anchor={filterEl} open={!!filterEl} onClose={() => setFilterEl(null)} align="end" className="w-[200px]" testid="sb-filter-menu">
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
          {/* How the list is grouped (Agent, Status, None: the flat list). Native radios like Sort tasks. */}
          <div role="radiogroup" aria-labelledby="sb-group-head" className="sb-fsort" data-testid="sb-group">
            <div id="sb-group-head" className="sb-fhead">
              Group by
            </div>
            {SB_GROUPS.map((o) => (
              <label key={o.id} className="sb-fopt">
                <input type="radio" name="sb-group" value={o.id} data-testid={'sb-group-' + o.id} checked={group === o.id} onChange={() => prefs.setGroup(o.id)} />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
          {/* The agent strip across the top: only where no agent rows list the agents (Status, None). */}
          <label className="sb-fopt sb-fstrip" title={group === 'agent' ? 'Grouped by agent, the list shows the agents' : undefined}>
            <input type="checkbox" data-testid="sb-strip-toggle" checked={prefs.strip} disabled={group === 'agent'} onChange={(e) => prefs.setStrip(e.target.checked)} />
            <span>Agents across the top</span>
          </label>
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
      {group !== 'agent' && prefs.strip && <AgentStrip board={board} />}
      <div className="sb-tree" data-testid="sb-tree" role="group" aria-label={group === 'all' ? 'Tasks' : 'Agents and tasks'}>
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
function useLookedAt(rows: Row[], isShown: (r: Row) => boolean, owner: (t: BoardTask) => string | null): (r: Row) => Col | null {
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
      if (open ? r.t.id === open : owner(r.t) === route.s && isShown(r)) s.cols.set(r.t.id, r.col)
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
 *  each, its tasks of the last 24 hours the filter hides, any status, in a "Recent" fold (RecentFold; also
 *  right under an agent with none shown). Chief is not listed (its entry is
 *  the float, the phone's Chief row in the sidebar): what it waits on stays in the counts. */
function AgentView({ board }: { board: Board | null }) {
  const { sessions } = useApp()
  const prefs = useSidebarPrefs()
  const { agents } = useAgentLists()
  const rows = useRows(board)
  const sel = useSelection()
  const order = useAgentOrder(agents)
  // Needs you per agent, in the summary's unit, its tasks counted under the agent that shows them.
  const ny = useMemo(() => needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent, [board, sessions, rows])
  // "Show older" presses per agent (this page only: a reload starts at the last 24 hours again).
  const [more, setMore] = useState<Record<string, number>>({})
  const recentOn = prefs.filter.has('recent')
  const by = new Map<string, Row[]>()
  for (const r of rows) {
    const s = taskOwner(r.t, sessions ?? [])
    if (!s) continue
    if (!by.has(s)) by.set(s, [])
    by.get(s)!.push(r)
  }
  const now = Date.now()
  // Each agent's Recent page: inline with Recent on (no cap), else its fold's (at most RECENT_MAX of the
  // last 24 hours), plus what its "Show older" brought in.
  const pages = new Map([...by].map(([id, rs]) => [id, recentPage(rs, prefs.filter, more[id] ?? 0, now, recentOn ? Infinity : RECENT_MAX)]))
  const isShown = (r: Row) => shown(r.t, r.col, prefs.filter, now, pages.get(taskOwner(r.t, sessions ?? []) ?? '')?.ids)
  const kept = useLookedAt(rows, isShown, (t) => taskOwner(t, sessions ?? []))
  const list = (() => {
    // A row kept though the filter hides it now (useLookedAt) sorts where it was listed.
    const col = (r: Row) => (isShown(r) ? r.col : (kept(r) ?? r.col))
    return order.ordered.map((a) => {
      // Sorted as chosen, a kept row by the heading it was listed under.
      const mine = sortRows((by.get(a.id) ?? []).map((r) => ({ ...r, col: col(r), row: r })), prefs.sort).map((x) => x.row)
      // With Recent off, the recent ones the filter hides, any status, go in the agent's "Recent" fold. One
      // the list keeps (the open task: useLookedAt) stays in the fold while it is open (a row opened there
      // does not jump up the list); with the fold closed it is listed with the tasks, as any kept row.
      const page = pages.get(a.id)
      const hidden = recentOn ? [] : (page?.rows ?? [])
      const inFold = new Set(prefs.recentOpen[a.id] ? hidden.map((r) => r.t.id) : [])
      const visible = mine.filter((r) => isShown(r) || (!!kept(r) && !inFold.has(r.t.id)))
      const listed = new Set(visible.map((r) => r.t.id))
      return { a, mine, visible, recent: hidden.filter((r) => !listed.has(r.t.id)), older: !!page?.older }
    })
  })()
  const showOlder = (id: string) => setMore((m) => ({ ...m, [id]: (m[id] ?? 0) + OLDER_PAGE }))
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
      {list.map(({ a, visible, recent, older }, index) => {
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
              <RecentFold agent={a} rows={recent} open={!!prefs.recentOpen[a.id]} onToggle={(o) => prefs.setRecentOpen(a.id, o)} sel={sel.task} menu={menu} onOlder={older ? () => showOlder(a.id) : undefined} />
            )}
            {/* Recent on (inline): older ones, a page a press, at the end of the agent's tasks. */}
            {(empty || !fold) && recentOn && older && <ShowOlder label={`Show older, ${a.role === 'chief' ? 'Chief' : a.name}`} onClick={() => showOlder(a.id)} />}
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

/** The "Recent" fold: how many of the last 24 hours it lists at most (older ones a page at a time with its
 *  "Show older"; more are found with Search or the filter's Show all). */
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

/** The quiet fold at the end of an agent's tasks: "Recent" (no count), folded by default (kept per agent in this
 *  browser: layout v3SbRecent); open, the tasks as the list's own rows (their mark, ring, hover card, menu),
 *  then "Show older" while older ones are left (onOlder). */
function RecentFold({ agent, rows, open, onToggle, sel, menu, onOlder }: { agent: Session; rows: Row[]; open: boolean; onToggle: (open: boolean) => void; sel: string | null; menu: { props: (t: BoardTask) => Record<string, unknown> }; onOlder?: () => void }) {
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
        aria-label={`Recent, ${name}`}
        onClick={() => onToggle(!open)}
      >
        <span>Recent</span>
        <IconChevronRight size={10} className={'sb-chev' + (open ? ' open' : '')} aria-hidden />
      </button>
      {open && (
        <div id={id} className="sb-recent-list" role="group" aria-label={`Recent, ${name}`} data-testid="sb-recent-list">
          {rows.map((r) => (
            <TaskLine key={r.t.id} r={r} indent sel={sel === r.t.id} menuProps={menu.props(r.t)} />
          ))}
          {onOlder && <ShowOlder label={`Show older, ${name}`} onClick={onOlder} />}
        </div>
      )}
    </>
  )
}

/** The Alt key's name on this keyboard. */
const altKey = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt+'

function AgentLine({ a, counts, needs, sel, fold, canFold, onFold, rowProps, onMoveKey }: { a: Session; counts?: Board['agents'][string]; needs: NeedsYou; sel: boolean; fold: boolean; canFold: boolean; onFold: () => void; rowProps: Record<string, unknown>; onMoveKey: (d: 'up' | 'down' | 'top') => void }) {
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
    </div>
  )
}

/** A task's row. agentName: its agent, first on line 2 (Rich); agentTag: also on line 1 in Compact (All
 *  has no agent heading, so every row names its agent in either density). */
function TaskLine({ r, indent, sel, agentName, agentTag, menuProps }: { r: Row; indent?: boolean; sel: boolean; agentName?: string; agentTag?: boolean; menuProps: Record<string, unknown> }) {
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
        {agentTag && agentName && density !== 'rich' && (
          <span className="sb-ag" data-testid="sb-task-agent">
            {agentName}
          </span>
        )}
        {note && density !== 'rich' && <Note t={t} tone={word.tone} />}
        {when && (
          <span className="sb-time" data-testid="sb-task-time">
            {when === 'now' ? 'now' : when}
          </span>
        )}
      </span>
      {density === 'rich' && (
        <span className="sb-l2">
          {(agentName || doing) && (
            <span className="sb-sub" data-testid="sb-task-sub">
              {agentName && <span data-testid="sb-task-agent">{agentName}</span>}
              {agentName && doing ? ' · ' : ''}
              {doing}
            </span>
          )}
          {note && <Note t={t} tone={word.tone} />}
        </span>
      )}
    </button>
  )
}

/** A task's agent as the rows name it (Chief: "Chief"; none: ''). */
function useAgentNameOf(): (t: BoardTask) => string {
  const { sessions } = useApp()
  return (t) => {
    const id = taskOwner(t, sessions ?? [])
    const s = id ? sessions?.find((x) => x.id === id) : undefined
    return s ? (s.role === 'chief' ? 'Chief' : s.name) : ''
  }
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
  // Chief's tasks are not listed (Chief is not one among the agents: its float, the phone's Chief row in the sidebar).
  const chief = new Set((sessions ?? []).filter((s) => s.role === 'chief').map((s) => s.id))
  const listed = rows.filter((r) => !(chief.size && chief.has(taskOwner(r.t, sessions ?? []) ?? '')))
  // Recent: the last 24 hours, and what "Show older" brought in (this page only).
  const [more, setMore] = useState(0)
  const now = Date.now()
  const page = recentPage(listed, prefs.filter, more, now)
  const isShown = (r: Row) => shown(r.t, r.col, prefs.filter, now, page.ids)
  const kept = useLookedAt(rows, isShown, (t) => taskOwner(t, sessions ?? []))
  // A row kept though the filter hides it now (useLookedAt) stays under the heading it was listed under.
  const under = new Map<string, Col>()
  for (const r of listed) if (!isShown(r) && kept(r)) under.set(r.t.id, kept(r)!)
  const cols = columns(
    listed.filter((r) => isShown(r) || under.has(r.t.id)).map((r) => r.t),
    now,
    'week',
    (t) => under.get(t.id),
  )
  // Status (the default): each heading's own order (taskState.ts: columns); else the chosen one, within
  // each heading (a kept row stays under the heading it was listed under).
  if (prefs.sort !== 'status') {
    for (const c of Object.keys(cols) as Col[]) cols[c] = sortRows(cols[c].map((t) => ({ t, col: c })), prefs.sort).map((r) => r.t)
  }
  const nameOf = useAgentNameOf()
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
      {/* Recent on: older ones, a page a press, under their headings. */}
      {prefs.filter.has('recent') && page.older && <ShowOlder flat label="Show older tasks" onClick={() => setMore((n) => n + OLDER_PAGE)} />}
      {menu.item && <TaskMenu t={board?.tasks.find((x) => x.id === menu.item!.id) ?? menu.item} at={menu.at} onClose={menu.close} />}
    </>
  )
}

// ---- All view ----

/** All view: every shown task in one list, no headings (no agent, status or project), in the chosen order
 *  (Status, the default: Needs you, Done · unread, Working, Blocked, Later, Done, then the most recent).
 *  Each row names its agent (Rich: line 2's "agent · doing"; Compact: a faint tag after the title). As
 *  in the Status view, Chief's tasks are not listed and a row the person is looking at stays listed
 *  (useLookedAt) where it was. */
function AllView({ board }: { board: Board | null }) {
  const { sessions } = useApp()
  const prefs = useSidebarPrefs()
  const sel = useSelection()
  const menu = useListContextMenu<BoardTask>({ key: (t) => t.id })
  const rows = useRows(board)
  const owner = (t: BoardTask) => taskOwner(t, sessions ?? [])
  const nameOf = useAgentNameOf()
  const chief = new Set((sessions ?? []).filter((s) => s.role === 'chief').map((s) => s.id))
  const listed = rows.filter((r) => !(chief.size && chief.has(owner(r.t) ?? '')))
  // Recent: the last 24 hours, and what "Show older" brought in (this page only).
  const [more, setMore] = useState(0)
  const now = Date.now()
  const page = recentPage(listed, prefs.filter, more, now)
  const isShown = (r: Row) => shown(r.t, r.col, prefs.filter, now, page.ids)
  const kept = useLookedAt(rows, isShown, owner)
  const older = prefs.filter.has('recent') && page.older
  // A kept row sorts by the column it was listed under, and shows its state as it is now.
  const list = sortRows(
    listed
      .flatMap((r) => {
        if (isShown(r)) return [{ ...r, row: r }]
        const c = kept(r)
        return c ? [{ t: r.t, col: c, row: r }] : []
      }),
    prefs.sort,
  ).map((x) => x.row)
  if (!list.length && !older) return null
  return (
    <div className="sb-all" data-testid="sb-all">
      {list.map((r) => (
        <TaskLine key={r.t.id} r={r} sel={sel.task === r.t.id} agentName={nameOf(r.t)} agentTag menuProps={menu.props(r.t)} />
      ))}
      {older && <ShowOlder flat label="Show older tasks" onClick={() => setMore((n) => n + OLDER_PAGE)} />}
      {menu.item && <TaskMenu t={board?.tasks.find((x) => x.id === menu.item!.id) ?? menu.item} at={menu.at} onClose={menu.close} />}
    </div>
  )
}
