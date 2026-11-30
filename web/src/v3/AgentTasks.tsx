// An agent's tasks, on its page: its open ones (each with where it stands), the ones done today (muted, a
// line each), its quiet ones (read, nothing new for 24 hours) and the rest done this week, folded. Done
// today / this week and quiet are the shared rules (taskState.ts: isDoneIn, isQuiet), so a task is in
// the same place here and in the sidebar. A done task with an unread agent message about it stays among the open ones (its
// status says Done) so it is not missed; once read it moves to the done ones only when it is no longer
// looked at (see useStickyDone), never under the person's click.
// On a desktop or tablet they are a pane of their own between the sidebar and the stream (its width
// dragged and kept, folded to a strip with ⇧T); on a phone they are the first tab of the agent's sheet
// ("Tasks N ›"). A task picked by its row shows in place of the stream, with the page's one message box
// (which can also send to the agent without the task); the row again closes it. Every agent's tasks
// together are in the sidebar (SidebarTree.tsx).
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/app'
import { ago, standing, STATUS_LABEL, unreadCls, type BoardTask } from './data'
import { Bar, StatusDot, useNav } from './parts'
import { IconCheck, IconFoldLeft, IconGoal, IconTasks } from '../components/icons'
import { useListContextMenu } from '../components/ContextMenu'
import { TaskMenu } from './TaskMenu'
import { keyHint } from '../lib/shortcuts'
import { doneAt, isDoneIn, isQuiet } from './taskState'

/** The tasks an agent works on: open first, then done. */
export function agentTasks(tasks: BoardTask[], sessionId: string) {
  const mine = tasks.filter((t) => t.agents.some((a) => a.session_id === sessionId))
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

/** Whether QUIET FOR 24H+ is open (kept in localStorage, for every list; folded by default). */
const QUIET_OPEN_KEY = 'minbox:quiet-tasks-open'
function useQuietOpen(): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(QUIET_OPEN_KEY) === '1'
    } catch {
      return false
    }
  })
  const set = (v: boolean) => {
    setOpen(v)
    try {
      if (v) localStorage.setItem(QUIET_OPEN_KEY, '1')
      else localStorage.removeItem(QUIET_OPEN_KEY)
    } catch {
      /* storage unavailable: for this page only */
    }
  }
  return [open, set]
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

/** The time now, again every minute (a task done yesterday folds once the day has passed, a quiet
 *  one once 24 hours have). */
function useMinute() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(iv)
  }, [])
  return now
}

/** The list itself: OPEN TASKS, then BLOCKED TASKS foldable, then DONE TODAY muted, then QUIET FOR
 *  24H+ folded (see isQuiet), then EARLIER THIS WEEK folded. onOpen runs before the task opens.
 *  onSelect: a task opens there (in the agent's page, selected: the one shown; clicking it again closes
 *  it) instead of the task view. */
export function AgentTaskList({ tasks, sessionId, onOpen, onSelect, selected }: { tasks: BoardTask[]; sessionId: string; onOpen?: () => void; onSelect?: (id: string) => void; selected?: string | null }) {
  const nav = useNav()
  const { open: notDone, done: doneAll } = agentTasks(tasks, sessionId)
  const sticky = useStickyDone(doneAll, selected, sessionId)
  // The open ones, then the done ones kept among them (unread, or read but still looked at), in the
  // Board's order (open first, then done), so a row does not jump when it is read.
  const kept = (t: BoardTask) => sticky.has(t.id) && !byPerson(t)
  // Blocked ones wait on something outside the person: under OPEN TASKS, in their own foldable section.
  const blocked = notDone.filter((t) => t.status === 'blocked')
  // The minute timer re-renders; the time itself is read each render (a data refresh sees it too).
  useMinute()
  const now = Date.now()
  // Read working tasks still for 24 hours fold below DONE TODAY. The selected one (open beside the
  // list) does not fold while it stays selected (opening it reads it: its row does not move under the click).
  const pin = useRef<{ sel: string | null; quiet: boolean }>({ sel: null, quiet: false })
  if (pin.current.sel !== (selected ?? null)) {
    const st = notDone.find((t) => t.id === selected)
    pin.current = { sel: selected ?? null, quiet: !!st && isQuiet(st, now) }
  }
  const quietRow = (t: BoardTask) => isQuiet(t, now) && !(t.id === pin.current.sel && !pin.current.quiet)
  const quiet = notDone.filter(quietRow)
  const open = [...notDone.filter((t) => t.status !== 'blocked' && !quietRow(t)), ...doneAll.filter(kept)]
  const [blockedFolded, setBlockedFolded] = useBlockedFolded()
  const [quietOpen, setQuietOpen] = useQuietOpen()
  // Done: today's (muted), then the rest of the week's (folded), newest first; each in one of them only.
  const allDone = doneAll.filter((t) => !kept(t)).sort((a, z) => doneAt(z) - doneAt(a))
  const recent = allDone.filter((t) => isDoneIn(t, 'today', now))
  const done = allDone.filter((t) => !recent.includes(t))
  const go = (id: string) => {
    onOpen?.()
    if (onSelect) onSelect(id)
    else nav.task(id)
  }
  const menu = useListContextMenu<BoardTask>({ key: (t) => t.id })
  // Right-click / long press / Shift+F10 on a row: the task's menu (the row is not selected by it; see menu above).
  const sel = (t: BoardTask) => ({
    ...menu.props(t),
    ...(selected === t.id ? { 'aria-current': true as const } : {}),
    className: 'v-mt' + (selected === t.id ? ' sel' : ''),
  })
  const openRow = (t: BoardTask) => (
    <button type="button" key={t.id} {...sel(t)} data-testid="agent-task" data-task={t.id} data-status={t.status} onClick={() => go(t.id)}>
      <div className={'v-a' + unreadCls(t)} data-unread={(t.unread ?? 0) > 0 || undefined}>
        <StatusDot t={t} />
        {t.kind === 'goal' && <IconGoal size={14} className="v-goal" />}
        {t.title}
      </div>
      <TaskSubtitle t={t} />
      <div className="v-b">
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
            DONE TODAY <span className="v-x">{recent.length}</span>
          </div>
          {recent.map((t) => (
            <button type="button" key={t.id} {...sel(t)} data-testid="agent-task" data-task={t.id} data-recent-done="" title={`${t.title} · done ${ago(t.done_at ?? t.updated_at)}`} onClick={() => go(t.id)}>
              <div className={'v-a' + unreadCls(t)} data-unread={(t.unread ?? 0) > 0 || undefined}>
                <IconCheck size={12} className="v-rd-check" />
                <span className="v-rd-t">{t.title}</span>
                <span className="v-rd-ago">{ago(t.done_at ?? t.updated_at)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      {quiet.length > 0 && (
        <details className="v-quietlist" data-testid="agent-tasks-quiet" open={quietOpen}>
          <summary
            className="v-sec"
            title="Read, and nothing new for 24 hours (no message, no status change). An unread message or new activity brings a task back."
            onClick={(e) => {
              // Opened by React state (kept in localStorage), not by the element on its own.
              e.preventDefault()
              setQuietOpen(!quietOpen)
            }}
          >
            QUIET FOR 24H+ <span className="v-x">{quiet.length}</span>
          </summary>
          {quiet.map(openRow)}
        </details>
      )}
      {done.length > 0 && (
        <details className="v-donelist">
          <summary className="v-sec">
            EARLIER THIS WEEK <span className="v-x">{done.length}</span>
          </summary>
          {done.map((t) => (
            <button type="button" key={t.id} {...sel(t)} data-testid="agent-task" data-task={t.id} onClick={() => go(t.id)}>
              <div className={'v-a' + unreadCls(t)} data-unread={(t.unread ?? 0) > 0 || undefined}>
                <StatusDot t={t} />
                <span className="v-done-t">{t.title}</span>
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
