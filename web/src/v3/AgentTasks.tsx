// An agent's tasks: its open ones (each with where it stands), the ones just done (muted, a line each),
// and the rest done this week, folded. A done task with an unread agent message about it stays among the
// open ones (its status says Done) so it is not missed; once read it moves to the done ones only when
// it is no longer looked at (see useStickyDone), never under the person's click.
// On a desktop or tablet they are a pane of their own between the agents list and the stream (its
// width dragged and kept, folded to a strip with ⇧T); on a phone they are the first tab of the agent's
// sheet ("Tasks N ›"). A task picked by its row shows in place of the stream, with the page's one
// message box (which can also send to the agent without the task); the row again closes it.
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/app'
import { ago, standing, STATUS_LABEL, unreadCls, type BoardTask } from './data'
import { Bar, StatusDot, agentHint, taskOwner, useNav } from './parts'
import type { Session } from '../api'
import { IconCheck, IconFoldLeft, IconGoal, IconTasks } from '../components/icons'
import { useListContextMenu } from '../components/ContextMenu'
import { TaskMenu } from './TaskMenu'
import { keyHint } from '../lib/shortcuts'

/** The tasks an agent works on (or any of several agents: the All agents view): open first, then done. */
export function agentTasks(tasks: BoardTask[], sessionId: string | string[]) {
  const ids = new Set(typeof sessionId === 'string' ? [sessionId] : sessionId)
  const mine = tasks.filter((t) => t.agents.some((a) => ids.has(a.session_id)))
  return { open: mine.filter((t) => t.status !== 'done'), done: mine.filter((t) => t.status === 'done') }
}

/**
 * The done tasks the OPEN TASKS list keeps among the open ones: every done task with an unread agent
 * message about it (unless the person set it done by hand: they moved it themselves), and, once read, each one it listed so (sticky), until it is no longer looked at:
 * - it was the selected task (open beside the list) and the selection moved to another task or closed;
 * - the list went away (unmounted: the pane folded, another tab of the phone sheet, another view);
 * - the list shows another agent (scope);
 * - the page was hidden (another browser tab, a minimized window).
 * So reading a task (opening it marks its messages read) never moves its row under the person's click,
 * and a task read elsewhere (the stream) stays where it was seen until the list is left.
 */
/** Set to done by the person (by hand, until the agent sets a status again): nothing moved behind their back. */
const byPerson = (t: BoardTask) => t.manual_status === 'done'

export function useStickyDone(done: BoardTask[], selected: string | null | undefined, scope: string): Set<string> {
  const ref = useRef({ scope, sel: selected ?? null, ids: new Set<string>() })
  const [, bump] = useState(0)
  const s = ref.current
  // Idempotent updates during render (a re-render, or StrictMode's double render, changes nothing more).
  if (s.scope !== scope) Object.assign(s, { scope, sel: selected ?? null, ids: new Set<string>() })
  if (s.sel !== (selected ?? null)) {
    if (s.sel) s.ids.delete(s.sel)
    s.sel = selected ?? null
  }
  for (const t of done) if ((t.unread ?? 0) > 0 && !byPerson(t)) s.ids.add(t.id)
  useEffect(() => {
    const on = () => {
      if (document.visibilityState !== 'hidden' || ref.current.ids.size === 0) return
      ref.current.ids = new Set()
      bump((n) => n + 1)
    }
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  return s.ids
}

/** How long a done task stays in the list as RECENTLY DONE (then it folds into DONE THIS WEEK). */
export const RECENT_DONE_MS = 3 * 3600 * 1000
/** At most this many recently done ones (the newest); older ones fold. */
export const RECENT_DONE_MAX = 5

const doneAt = (t: BoardTask) => new Date(t.done_at ?? t.updated_at).getTime()

/** Splits the done tasks: recent (done in the last RECENT_DONE_MS, newest first, at most RECENT_DONE_MAX)
 *  and the rest (DONE THIS WEEK, folded); each task in one of them only. */
export function splitDone(done: BoardTask[], now: number) {
  const sorted = [...done].sort((a, z) => doneAt(z) - doneAt(a))
  const recent = sorted.filter((t) => now - doneAt(t) < RECENT_DONE_MS).slice(0, RECENT_DONE_MAX)
  const ids = new Set(recent.map((t) => t.id))
  return { recent, older: sorted.filter((t) => !ids.has(t.id)) }
}

/** Whether BLOCKED TASKS is folded (kept in localStorage, for every list). */
const BLOCKED_FOLD_KEY = 'minbox:blocked-tasks-folded'
function useBlockedFolded(): [boolean, (v: boolean) => void] {
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(BLOCKED_FOLD_KEY) === '1'
    } catch {
      return false
    }
  })
  const set = (v: boolean) => {
    setFolded(v)
    try {
      if (v) localStorage.setItem(BLOCKED_FOLD_KEY, '1')
      else localStorage.removeItem(BLOCKED_FOLD_KEY)
    } catch {
      /* storage unavailable: folded for this page only */
    }
  }
  return [folded, set]
}

/** The time now, again every minute (a recently done task folds once its window has passed). */
function useMinute() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(iv)
  }, [])
  return now
}

/** The list itself (OPEN TASKS, then BLOCKED TASKS foldable, then RECENTLY DONE muted, then DONE THIS WEEK folded). onOpen runs before the task opens.
 *  onSelect: a task opens there (in the
 *  agent's page, selected: the one shown; clicking it again closes it) instead of the task view. */
export function AgentTaskList({ tasks, sessionId, onOpen, onSelect, selected, owner }: { tasks: BoardTask[]; sessionId: string | string[]; onOpen?: () => void; onSelect?: (id: string) => void; selected?: string | null; owner?: (t: BoardTask) => string | null }) {
  const nav = useNav()
  const { open: notDone, done: doneAll } = agentTasks(tasks, sessionId)
  const sticky = useStickyDone(doneAll, selected, typeof sessionId === 'string' ? sessionId : '*all')
  // The open ones, then the done ones kept among them (unread, or read but still looked at), in the
  // Board's order (open first, then done), so a row does not jump when it is read.
  const kept = (t: BoardTask) => sticky.has(t.id) && !byPerson(t)
  // Blocked ones wait on something outside the person: under OPEN TASKS, in their own foldable section.
  const blocked = notDone.filter((t) => t.status === 'blocked')
  const open = [...notDone.filter((t) => t.status !== 'blocked'), ...doneAll.filter(kept)]
  const [blockedFolded, setBlockedFolded] = useBlockedFolded()
  const allDone = doneAll.filter((t) => !kept(t))
  const now = useMinute()
  const { recent, older: done } = splitDone(allDone, now)
  const go = (id: string) => {
    onOpen?.()
    if (onSelect) onSelect(id)
    else nav.task(id)
  }
  // The All agents view: each row names its agent (the one whose page the task opens in).
  const badge = (t: BoardTask) => {
    const name = owner?.(t)
    return name ? (
      <span className="v-agbadge" data-testid="task-agent-badge" title={'Agent: ' + name}>
        {name}
      </span>
    ) : null
  }
  // Right-click / long press / Shift+F10 on a row: the task's menu (the row is not selected by it).
  const menu = useListContextMenu<BoardTask>({ key: (t) => t.id })
  const sel = (t: BoardTask) => ({ ...menu.props(t), ...(selected === t.id ? { 'aria-current': true as const, className: 'v-mt sel' } : { className: 'v-mt' }) })
  const openRow = (t: BoardTask) => (
    <button type="button" key={t.id} {...sel(t)} data-testid="agent-task" data-task={t.id} data-status={t.status} onClick={() => go(t.id)}>
      <div className={'v-a' + unreadCls(t)} data-unread={(t.unread ?? 0) > 0 || undefined}>
        <StatusDot t={t} />
        {t.kind === 'goal' && <IconGoal size={14} className="v-goal" />}
        {t.title}
      </div>
      <TaskSubtitle t={t} />
      <div className="v-b">
        {badge(t)}
        <Bar t={t} />
        <span className="v-cnt2">
          {STATUS_LABEL[t.status]}
          {t.open_questions ? ' · ? ' + t.open_questions : ''} · {ago(t.last_activity)}
        </span>
      </div>
    </button>
  )
  return (
    <div className="v-agtasks" data-testid="agent-tasks">
      <div className="v-sec">
        OPEN TASKS <span className="v-x">{open.length}</span>
      </div>
      {open.map(openRow)}
      {!open.length && !blocked.length && <div className="v-cnt2">No open tasks. Ask for something; the agent makes a task when it is new work.</div>}
      {blocked.length > 0 && (
        <details className="v-blockedlist" data-testid="agent-tasks-blocked" open={!blockedFolded} >
          <summary
            className="v-sec"
            onClick={(e) => {
              // Folded by React state (kept in localStorage), not by the element on its own.
              e.preventDefault()
              setBlockedFolded(!blockedFolded)
            }}
          >
            BLOCKED TASKS <span className="v-x">{blocked.length}</span>
          </summary>
          {blocked.map(openRow)}
        </details>
      )}
      {recent.length > 0 && (
        <div className="v-recentdone" data-testid="agent-tasks-recent">
          <div className="v-sec">
            RECENTLY DONE <span className="v-x">{recent.length}</span>
          </div>
          {recent.map((t) => (
            <button type="button" key={t.id} {...sel(t)} data-testid="agent-task" data-task={t.id} data-recent-done="" title={`${t.title} · done ${ago(t.done_at ?? t.updated_at)}`} onClick={() => go(t.id)}>
              <div className={'v-a' + unreadCls(t)} data-unread={(t.unread ?? 0) > 0 || undefined}>
                <IconCheck size={12} className="v-rd-check" />
                <span className="v-rd-t">{t.title}</span>
                {badge(t)}
                <span className="v-rd-ago">{ago(t.done_at ?? t.updated_at)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      {done.length > 0 && (
        <details className="v-donelist">
          <summary className="v-sec">
            DONE THIS WEEK <span className="v-x">{done.length}</span>
          </summary>
          {done.map((t) => (
            <button type="button" key={t.id} {...sel(t)} data-testid="agent-task" data-task={t.id} onClick={() => go(t.id)}>
              <div className={'v-a' + unreadCls(t)} data-unread={(t.unread ?? 0) > 0 || undefined}>
                <StatusDot t={t} />
                <span className="v-done-t">{t.title}</span>
                {badge(t)}
              </div>
              <TaskSubtitle t={t} />
            </button>
          ))}
        </details>
      )}
      {menu.item && <TaskMenu t={tasks.find((x) => x.id === menu.item!.id) ?? menu.item} at={menu.at} onClose={menu.close} onOpen={() => menu.item!.id !== selected && go(menu.item!.id)} />}
    </div>
  )
}

/** All agents: the name each task row shows (the agent whose stream the task is in; see taskOwner). */
export function useOwnerName(): (t: BoardTask) => string | null {
  const { sessions } = useApp()
  const all = sessions ?? []
  const byId = new Map(all.map((s) => [s.id, s]))
  return (t: BoardTask) => {
    const a = byId.get(taskOwner(t, all) ?? '')
    if (!a) return null
    const hint = agentHint(all, a)
    return a.name + (hint ? ` (${hint})` : '')
  }
}

/** All agents (#v=alltasks): a task picked by its title shows in place of the merged stream (#…&k=: a
 *  first one pushes, another replaces, so ‹ goes back to the stream; the shown one again closes it).
 *  All agents holds every project's tasks, so any task can show there. */
export function useAllTasksSelect(_tasks: BoardTask[]): { detail: string | null; select: (id: string) => void } {
  const { route, navigate } = useApp()
  const k = route.view === 'alltasks' ? route.k : null
  const detail = k || null
  const select = (id: string) => (id === detail ? navigate({ k: null, m: null }, { push: false }) : navigate({ view: 'alltasks', s: null, k: id, m: null, tab: 'inbox' }, { push: !detail }))
  return { detail, select }
}

/**
 * The Tasks pane beside the stream (desktop and tablet). Shown, it lists the tasks under a header with
 * a fold button; folded, a narrow strip with the open count unfolds it. overlay: there is no room for
 * it beside the stream (the stream would get narrower than MIN_STREAM: a narrow window or tablet with
 * the terminal open), so unfolded it lies over
 * the stream and folds again when a task opens, on Esc or a click outside.
 */
function TasksPaneFrame({
  shown,
  overlay,
  onToggle,
  open,
  unread,
  label,
  stripTitle,
  children,
}: {
  shown: boolean
  overlay: boolean
  onToggle: (show: boolean) => void
  open: number
  unread: number
  label: string
  stripTitle: string
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const floating = overlay && shown
  useEffect(() => {
    if (!floating) return
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onToggle(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      e.stopImmediatePropagation()
      onToggle(false)
    }
    document.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [floating, onToggle])
  const strip = (
    <button
      type="button"
      className="v-tasks-strip"
      data-testid="tasks-pane-toggle"
      aria-expanded={shown}
      aria-label={`${shown ? 'Hide' : 'Show'} tasks (${open} open)`}
      title={`${shown ? 'Hide' : 'Show'} ${stripTitle}${keyHint('tasks-pane')}`}
      onClick={() => onToggle(!shown)}
    >
      <IconTasks size={14} />
      <span className="v-tasks-strip-l">Tasks</span>
      <b>{open}</b>
      {unread > 0 && <span className="v-unread" data-testid="tasks-strip-unread" title={`${unread} with unread messages`} />}
    </button>
  )
  return (
    <div ref={ref} className={'v-tasks-wrap' + (overlay ? ' overlay' : '')} data-testid="tasks-pane" data-shown={shown} data-overlay={overlay || undefined}>
      {(!shown || overlay) && strip}
      {shown && (
        <aside className="v-tasks" aria-label={label}>
          <div className="v-tasks-h">
            TASKS
            <button
              type="button"
              className="v-iconbtn"
              data-testid={overlay ? 'tasks-pane-close' : 'tasks-pane-toggle'}
              aria-expanded={true}
              aria-label="Hide tasks"
              title={`Hide the tasks${keyHint('tasks-pane')}`}
              onClick={() => onToggle(false)}
            >
              <IconFoldLeft size={14} />
            </button>
          </div>
          <div className="v-tasks-body">{children}</div>
        </aside>
      )}
    </div>
  )
}

type PaneProps = { tasks: BoardTask[]; shown: boolean; overlay: boolean; onToggle: (show: boolean) => void }

/** An agent's Tasks pane: its tasks; a row shows that task in the agent's page. */
export function TasksPane({ tasks, sessionId, shown, overlay, onToggle }: PaneProps & { sessionId: string }) {
  const { open, done } = agentTasks(tasks, sessionId)
  const unread = [...open, ...done].filter((t) => (t.unread ?? 0) > 0).length
  // A title shows that one task in the agent's page (#…&k=: a first one pushes, another replaces, so ‹
  // goes back to the stream; the shown one again closes it, back to the stream).
  const { route, navigate } = useApp()
  const detail = route.view === 'agent' ? route.k : null
  const select = (id: string) =>
    id === detail ? navigate({ k: null }, { push: false }) : navigate({ view: 'agent', s: sessionId, k: id, m: null, tab: 'inbox' }, { push: !detail })
  return (
    <TasksPaneFrame
      shown={shown}
      overlay={overlay}
      onToggle={onToggle}
      open={open.length}
      unread={unread}
      label="Tasks of the agent"
      stripTitle="the agent's tasks"
    >
      <AgentTaskList tasks={tasks} sessionId={sessionId} onSelect={select} selected={detail} onOpen={overlay ? () => onToggle(false) : undefined} />
    </TasksPaneFrame>
  )
}

/**
 * All agents' Tasks pane: the tasks of every agent listed (the project's live agents), with the agent
 * list's sections and rules, each row naming its agent. A title shows that task in place of the merged
 * stream, staying in All agents.
 */
export function AllTasksPane({ tasks, agents, shown, overlay, onToggle }: PaneProps & { agents: Session[] }) {
  const ids = agents.map((a) => a.id)
  const { open, done } = agentTasks(tasks, ids)
  const unread = [...open, ...done].filter((t) => (t.unread ?? 0) > 0).length
  const owner = useOwnerName()
  const { detail, select } = useAllTasksSelect(tasks)
  return (
    <TasksPaneFrame shown={shown} overlay={overlay} onToggle={onToggle} open={open.length} unread={unread} label="Tasks of every agent" stripTitle="every agent's tasks">
      <AgentTaskList tasks={tasks} sessionId={ids} owner={owner} onSelect={select} selected={detail} onOpen={overlay ? () => onToggle(false) : undefined} />
    </TasksPaneFrame>
  )
}

/** A task's subtitle in the agent's Tasks list: where it stands, in a line or two (see standing). */
function TaskSubtitle({ t }: { t: BoardTask }) {
  const st = standing(t)
  if (!st) return null
  return (
    <div className="v-mt-sub" data-testid="task-standing" data-from={st.from} title={st.text}>
      {st.from === 'step' ? 'now: ' : ''}
      {st.text}
    </div>
  )
}
