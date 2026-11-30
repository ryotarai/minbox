// The sidebar's list (desktop and tablet, every screen with the sidebar): a view switch on two rows, then
// the list. Row 1 picks what it lists: Agent (each agent with its tasks beneath), Status (the tasks under
// Needs you / Working / Done · unread / Blocked / Done / Later headings) or Actions (every agent's
// open requests: Questions, and To confirm: commands, actions, approvals). Row 2: what waits on the
// person in a few words, the density (Compact: a line per task; Rich: two, the second "agent · doing
// now") and the filter (which task states show; not in Actions). Grouping, density, filter and folds are
// kept in this browser (the layout, lib/app.tsx).
// A task's status has four names, the same everywhere: Needs you, Working, Blocked, Done (data.ts:
// STATUS_LABEL). Unread is not a status but a mark on one (the ● and the heavier title); Later is where
// the person set a task aside. What waits on the person is counted in one unit (needsYou.ts).
// A task's state is its column (taskState.ts: columnOf), so a task is in the same place here and
// there. The row of the open agent (its stream) or of the open task is the selected one.
import { useEffect, useMemo, useState } from 'react'
import type { Session } from '../api'
import { useApp } from '../lib/app'
import { Popover } from '../components/ui'
import { useListContextMenu } from '../components/ContextMenu'
import { IconChevronRight, IconGoal } from '../components/icons'
import IconFilter from 'lucide-react/icons/list-filter'
import IconCompose from 'lucide-react/icons/square-pen'
import { ago, leaves, standing, type Board, type BoardTask } from './data'
import { attentionCounts, baseColumnOf, columnOf, columns, needsYouOf, useTaskStateOverrides, type Col } from './taskState'
import { NONE, needsYouTitle, type NeedsYou } from './needsYou'
import { taskOwner, useNav } from './parts'
import { TaskMenu } from './TaskMenu'
import { gotItAnswer, useOpenActions, type OpenActions } from './openActions'
import { openRef } from './refs'
import { autoAtMs, type Request } from './requestData'
import { useAgentLists } from './AgentNav'
import { ChiefProposalsBatch } from './ChiefProposal'
import { unreadText } from '../components/ProjectMenu'
import './sidebar.css'

export type SbGroup = 'agent' | 'status' | 'actions'
export type SbDensity = 'compact' | 'rich'
/** The filter's task states. */
export type SbState = 'needs' | 'working' | 'unread' | 'waiting' | 'later' | 'done'

/** The four statuses first; then the two that are not a status: Unread (a task with something unread, in
 *  any status) and Later (set aside). */
export const SB_STATES: { id: SbState; label: string; icon: string; tone: string; mark?: boolean }[] = [
  { id: 'needs', label: 'Needs you', icon: '?', tone: 'wait' },
  { id: 'working', label: 'Working', icon: '◌', tone: 'work' },
  { id: 'waiting', label: 'Blocked', icon: '⏸', tone: 'bad' },
  { id: 'done', label: 'Done', icon: '✓', tone: 'ok' },
  { id: 'unread', label: 'Unread, any status', icon: '●', tone: 'work', mark: true },
  { id: 'later', label: 'Later (set aside)', icon: '↧', tone: 'subtle', mark: true },
]
export const SB_DEFAULT_FILTER: SbState[] = ['needs', 'working', 'unread']
const ALL_STATES = SB_STATES.map((s) => s.id)

/** The sidebar's choices, kept in the layout (this browser). */
export function useSidebarPrefs() {
  const { layout, setLayout } = useApp()
  const group: SbGroup = layout.v3SbGroup ?? 'agent'
  const density: SbDensity = layout.v3SbDensity ?? 'rich'
  const filter = new Set<SbState>(((layout.v3SbFilter as SbState[] | undefined) ?? SB_DEFAULT_FILTER).filter((x) => ALL_STATES.includes(x)))
  return {
    group,
    density,
    filter,
    setGroup: (g: SbGroup) => setLayout({ v3SbGroup: g }),
    setDensity: (d: SbDensity) => setLayout({ v3SbDensity: d }),
    setFilter: (f: SbState[]) => setLayout({ v3SbFilter: ALL_STATES.filter((x) => f.includes(x)) }),
    agentFolds: layout.v3SbFold ?? {},
    setAgentFold: (id: string, fold: boolean, empty: boolean) => setLayout({ v3SbFold: { ...layout.v3SbFold, [id]: { fold, empty } } }),
    statusFolds: layout.v3SbStatusFold ?? {},
    setStatusFold: (col: string, fold: boolean) => setLayout({ v3SbStatusFold: { ...layout.v3SbStatusFold, [col]: fold } }),
  }
}

// ---- a task's state ----

const COL_STATE: Record<Col, SbState> = { needs: 'needs', work: 'working', read: 'unread', wait: 'waiting', later: 'later', done: 'done' }
const COL_ICON: Record<Col, { icon: string; tone: string; label: string }> = {
  needs: { icon: '?', tone: 'wait', label: 'Needs you' },
  read: { icon: '●', tone: 'work', label: 'Unread' },
  work: { icon: '◌', tone: 'work', label: 'Working' },
  wait: { icon: '⏸', tone: 'bad', label: 'Blocked' },
  later: { icon: '↧', tone: 'subtle', label: 'Later' },
  done: { icon: '✓', tone: 'ok', label: 'Done' },
}
/** A status in its word, coloured (a rich row's second line, before what it is doing): one of the four
 *  (Done · unread is Done; a task in Later says the status it has there). */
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
/** Attention first: Needs you, Done · unread, Working, Blocked, Later, Done. */
const COL_RANK: Record<Col, number> = { needs: 0, read: 1, work: 2, wait: 3, later: 4, done: 5 }

const isUnread = (t: BoardTask, col: Col) => col === 'read' || (t.unread ?? 0) > 0

/** Whether the filter shows the task: its state is checked, or it is unread and Unread is (not in Later:
 *  set aside is set aside). */
export function shown(t: BoardTask, col: Col, filter: Set<SbState>): boolean {
  if (filter.has(COL_STATE[col])) return true
  return col !== 'later' && filter.has('unread') && isUnread(t, col)
}

/** A task's note at the right of its row: its checklist's progress (a goal: its criteria) as done / all,
 *  never its status again (the status word and the mark say it). */
function noteOf(t: BoardTask): string {
  const items = t.kind === 'goal' && t.criteria?.length ? t.criteria : leaves(t.steps ?? [])
  return items.length ? `${items.filter((s) => s.done).length}/${items.length}` : ''
}

/** The selected task's chip: its checklist (a goal: its criteria) as done / all. */
function chipOf(t: BoardTask): string {
  if (t.kind === 'goal' && t.criteria?.length) return `Criteria ${t.criteria.filter((s) => s.done).length}/${t.criteria.length}`
  const items = leaves(t.steps ?? [])
  return items.length ? `Checklist ${items.filter((s) => s.done).length}/${items.length}` : ''
}

// ---- the list ----

type Row = { t: BoardTask; col: Col }

/** The view switch and the list. board: V3App's (or the standalone sidebar's). */
export function SidebarTree({ board }: { board: Board | null }) {
  const { group } = useSidebarPrefs()
  // A task set aside (its menu's Later) moves at once.
  useTaskStateOverrides()
  const att = attentionCounts(board)
  const needs: Mark = { n: att.needs, icon: '?', tone: 'wait', label: needsYouTitle(att.needsYou), testid: 'sb-summary-needs' }
  if (group === 'actions') return <ActionsMode needs={needs} />
  const marks: Mark[] = [needs, { n: att.read, icon: '●', tone: 'work', label: `${att.read} done, unread`, testid: 'sb-summary-unread' }]
  return <Frame marks={marks} none="Nothing waits on you">{group === 'agent' ? <AgentView board={board} /> : <StatusView board={board} />}</Frame>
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
              aria-label={`Filter tasks: ${SB_STATES.filter((s) => filter.has(s.id))
                .map((s) => s.label)
                .join(', ') || 'none'}`}
              title="Filter tasks"
              onClick={(e) => setFilterEl(filterEl ? null : e.currentTarget)}
            >
              <IconFilter size={12} aria-hidden />
              <span data-testid="sb-filter-count">{filter.size}</span>
            </button>
          )}
        </div>
      </div>
      <Popover anchor={filterEl} open={!!filterEl && group !== 'actions'} onClose={() => setFilterEl(null)} align="end" className="w-[200px]" testid="sb-filter-menu">
        <div role="group" aria-label="Show tasks" className="sb-fmenu">
          {SB_STATES.map((s, i) => (
            <label key={s.id} className={'sb-fopt' + (s.mark && !SB_STATES[i - 1]?.mark ? ' sep' : '')}>
              <input
                type="checkbox"
                data-testid={'sb-filter-' + s.id}
                checked={filter.has(s.id)}
                onChange={(e) => prefs.setFilter(e.target.checked ? [...filter, s.id] : [...filter].filter((x) => x !== s.id))}
              />
              <span aria-hidden="true" className={'sb-ic t-' + s.tone}>
                {s.icon}
              </span>
              <span>{s.label}</span>
            </label>
          ))}
          <div className="sb-ffoot">
            <button type="button" data-testid="sb-filter-reset" onClick={() => prefs.setFilter(SB_DEFAULT_FILTER)}>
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

/** Agent view: each agent (attention first), its shown tasks beneath; one with none shown is folded ("N hidden"). */
function AgentView({ board }: { board: Board | null }) {
  const { sessions } = useApp()
  const prefs = useSidebarPrefs()
  const { agents } = useAgentLists()
  const rows = useRows(board)
  const sel = useSelection()
  const chief = (sessions ?? []).find((s) => s.role === 'chief' && !s.archived_at)
  // Needs you per agent, in the summary's unit, its tasks counted under the agent that shows them.
  const ny = useMemo(() => needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent, [board, sessions, rows])
  const list = useMemo(() => {
    const by = new Map<string, Row[]>()
    for (const r of rows) {
      const s = taskOwner(r.t, sessions ?? [])
      if (!s) continue
      if (!by.has(s)) by.set(s, [])
      by.get(s)!.push(r)
    }
    // Chief is listed only while it has a task (its own entry is the float).
    const all: Session[] = [...agents, ...(chief && by.has(chief.id) ? [chief] : [])]
    const counts = board?.agents ?? {}
    const out = all.map((a) => {
      const mine = (by.get(a.id) ?? []).sort((x, z) => COL_RANK[x.col] - COL_RANK[z.col] || ((x.t.last_activity ?? '') < (z.t.last_activity ?? '') ? 1 : -1))
      const visible = mine.filter((r) => shown(r.t, r.col, prefs.filter))
      const c = counts[a.id]
      const needs = (ny.get(a.id)?.total ?? 0) > 0 || mine.some((r) => r.col === 'needs')
      const unread = (c?.unread ?? 0) > 0 || mine.some((r) => r.col === 'read')
      return { a, mine, visible, rank: needs ? 0 : unread ? 1 : 2 }
    })
    // Stable: attention first, else as useAgentLists has them (most recently active first).
    return out.map((x, i) => ({ ...x, i })).sort((x, z) => x.rank - z.rank || x.i - z.i)
  }, [rows, agents, chief, sessions, board, prefs.filter, ny]) // eslint-disable-line react-hooks/exhaustive-deps
  const menu = useListContextMenu<BoardTask>({ key: (t) => t.id })
  if (!list.length) return null
  return (
    <>
      {list.map(({ a, mine, visible }) => {
        const empty = visible.length === 0
        const o = prefs.agentFolds[a.id]
        // A fold by hand holds while the agent's "nothing shown" stays as it was then; else the default.
        const fold = o && o.empty === empty ? o.fold : empty
        // Unfolded with nothing shown: its hidden tasks.
        const tasks = fold ? [] : empty ? mine : visible
        return (
          <div key={a.id} className="sb-agroup" data-testid="sb-agent-group" data-session={a.id}>
            <AgentLine
              a={a}
              counts={board?.agents?.[a.id]}
              needs={ny.get(a.id) ?? NONE}
              sel={sel.agent === a.id}
              fold={fold}
              canFold={mine.length > 0}
              hidden={fold ? mine.length : 0}
              onFold={() => prefs.setAgentFold(a.id, !fold, empty)}
            />
            {tasks.map((r) => (
              <TaskLine key={r.t.id} r={r} indent sel={sel.task === r.t.id} menuProps={menu.props(r.t)} />
            ))}
          </div>
        )
      })}
      {menu.item && <TaskMenu t={board?.tasks.find((x) => x.id === menu.item!.id) ?? menu.item} at={menu.at} onClose={menu.close} />}
    </>
  )
}

function AgentLine({ a, counts, needs, sel, fold, canFold, hidden, onFold }: { a: Session; counts?: Board['agents'][string]; needs: NeedsYou; sel: boolean; fold: boolean; canFold: boolean; hidden: number; onFold: () => void }) {
  const { setOverlay, navigate, route } = useApp()
  const nav = useNav()
  const asks = needs.total
  const waits = asks > 0
  const dot = a.status === 'working' ? 'd-work v-live' : waits ? 'd-wait' : a.status === 'ended' ? 'd-done' : 'd-idle'
  const dotTitle = a.status === 'working' ? 'Working' : waits ? 'Needs you' : a.status === 'ended' ? 'Ended' : a.status === 'starting' ? 'Starting' : 'Idle'
  const name = a.role === 'chief' ? 'Chief' : a.name
  const u = counts?.unread ?? 0
  return (
    <div className={'sb-agent' + (sel ? ' sel' : '')} data-testid="sb-agent" data-session={a.id} data-folded={fold || undefined} aria-current={sel || undefined}>
      <button type="button" className="sb-fold" data-testid="sb-agent-fold" aria-label={(fold ? 'Unfold ' : 'Fold ') + name} aria-expanded={!fold} disabled={!canFold} onClick={onFold}>
        <IconChevronRight size={11} className={'sb-chev' + (fold ? '' : ' open')} aria-hidden />
      </button>
      <button type="button" className="sb-aname" data-testid="sb-agent-open" title={`${name}: open its stream`} onClick={() => nav.agent(a.id)}>
        <span className={'v-dot ' + dot} data-testid="sb-agent-dot" data-state={dotTitle} role="img" aria-label={dotTitle} title={dotTitle} />
        <span className="sb-nm">{name}</span>
        {hidden > 0 && (
          <span className="sb-hidden" data-testid="sb-agent-hidden">
            {hidden} hidden
          </span>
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
      </button>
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
  const ic = col === 'work' && unread ? COL_ICON.read : COL_ICON[col]
  const note = noteOf(t)
  const doing = standing(t)?.text ?? ''
  const sub = [agentName, doing].filter(Boolean).join(' · ')
  const chip = sel ? chipOf(t) : ''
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
      title={t.title}
      onClick={() => nav.task(t.id)}
    >
      <span className="sb-l1">
        <span aria-hidden="true" className={'sb-ic t-' + ic.tone} data-testid="sb-task-icon" title={ic.label}>
          {ic.icon}
        </span>
        {t.kind === 'goal' && <IconGoal size={12} className="sb-goal" aria-hidden />}
        <span className="sb-tt">{t.title}</span>
        {note && density !== 'rich' && (
          <span className="sb-note" data-testid="sb-task-note">
            {note}
          </span>
        )}
        {when && (
          <span className="sb-time" data-testid="sb-task-time">
            {when === 'now' ? 'now' : when}
          </span>
        )}
      </span>
      {density === 'rich' && (
        <span className="sb-l2">
          <span className={'sb-st t-' + word.tone} data-testid="sb-task-state">
            {word.label}
          </span>
          {sub && (
            <span className="sb-sub" data-testid="sb-task-sub">
              {sub}
            </span>
          )}
          {note && (
            <span className="sb-note" data-testid="sb-task-note">
              {note}
            </span>
          )}
          {chip && (
            <span className="sb-chip" data-testid="sb-task-chip">
              {chip}
            </span>
          )}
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
  const later = useTaskStateOverrides()
  const cols = useMemo(() => {
    const tasks = (board?.tasks ?? []).filter((t) => {
      const c = columnOf(t)
      return c && shown(t, c, prefs.filter)
    })
    return columns(tasks, Date.now(), 'week')
  }, [board, prefs.filter, later]) // eslint-disable-line react-hooks/exhaustive-deps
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
              <IconChevronRight size={11} className={'sb-chev' + (fold ? '' : ' open')} aria-hidden />
              <span>
                {label} · {list.length}
              </span>
            </button>
            {!fold && list.map((t) => <TaskLine key={t.id} r={{ t, col }} sel={sel.task === t.id} agentName={nameOf(t)} menuProps={menu.props(t)} />)}
          </div>
        )
      })}
      {menu.item && <TaskMenu t={board?.tasks.find((x) => x.id === menu.item!.id) ?? menu.item} at={menu.at} onClose={menu.close} />}
    </>
  )
}

// ---- Actions view ----

/** Actions view: every agent's open requests, Questions then To confirm (Got it answers from here); with
 *  two or more of Chief's proposed answers waiting, a button to review and approve them together. */
function ActionsView({ actions }: { actions: OpenActions }) {
  const { sessions, isPhone } = useApp()
  const nameOf = (r: Request) => {
    const s = sessions?.find((x) => x.id === r.session_id)
    return s ? (s.role === 'chief' ? 'Chief' : s.name) : ''
  }
  if (actions.requests === null) return null
  if (!actions.requests.length)
    return (
      <div className="sb-empty" data-testid="sb-actions-empty">
        No open requests.
      </div>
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
            <ActionLine key={r.id} r={r} agent={nameOf(r)} />
          ))}
        </div>
      )}
      {actions.confirms.length > 0 && (
        <div className="sb-sgroup" data-testid="sb-actions-confirm">
          <div className="sb-shead static">To confirm · {actions.confirms.length}</div>
          {actions.confirms.map((r) => (
            <ActionLine key={r.id} r={r} agent={nameOf(r)} onGotIt={actions.gotIt} />
          ))}
        </div>
      )}
    </>
  )
}

function ActionLine({ r, agent, onGotIt }: { r: Request; agent: string; onGotIt?: (r: Request) => Promise<boolean> }) {
  const app = useApp()
  const { density } = useSidebarPrefs()
  const [busy, setBusy] = useState(false)
  const open = () => void openRef(r.id, app, true)
  const answer = gotItAnswer(r)
  const kindLabel = r.kind === 'command' ? 'Command' : r.kind === 'action' ? 'Action' : r.kind === 'approval' ? 'Approval' : 'Question'
  const sub = [agent, r.task_title].filter(Boolean).join(' · ')
  return (
    <div className="sb-action" data-testid="sb-action" data-request={r.id} data-kind={r.kind}>
      <button type="button" className="sb-action-main" data-testid="sb-action-open" title={`${kindLabel}: ${r.title}`} onClick={open}>
        <span className="sb-l1">
          <span aria-hidden="true" className={'sb-ic ' + (r.kind === 'question' ? 't-wait' : 't-subtle')}>
            {r.kind === 'question' ? '?' : r.kind === 'command' ? '$' : r.kind === 'approval' ? '✓' : '!'}
          </span>
          <span className="sb-tt">{r.title || r.command || kindLabel}</span>
          {r.kind === 'question' && <AutoCountdown at={autoAtMs(r)} />}
        </span>
        {density === 'rich' && (
          <span className="sb-l2">
            <span className={'sb-st ' + (r.kind === 'question' ? 't-wait' : 't-subtle')}>{r.kind === 'question' ? 'Needs you' : kindLabel}</span>
            {sub && <span className="sb-sub">{sub}</span>}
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
