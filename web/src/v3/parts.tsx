// The pieces the v3 views share: task links, status dots, progress bars, checklists, the task picker,
// a message with the tasks it is about (and the agent's decision when it made one),
// its questions and actions (reply, copy, 👍, start a new thread from it, mark unread from it).
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { api, type Answer, type Attachment, type Question, type Session, type Thread } from '../api'
import { HOME, backTarget, useApp, type Route } from '../lib/app'
import { ContextMenu, copyText, useContextMenu, writeClipboard } from '../components/ContextMenu'
import { ForkDialog } from '../components/ForkDialog'
import { Kbd, MenuItem, MenuSep } from '../components/ui'
import { proseOf, splitQuestions } from '../lib/markdown'
import { MessageBody } from '../components/MessageBody'
import { AttachmentTiles } from '../components/AttachmentTiles'
import { ActionItems, QuestionCard, answerIsEmpty } from '../components/QuestionCard'
import { CommandMessage } from '../components/CommandMessage'
import { RequestRef } from './Requests'
import { IconAgentKind, IconBack, IconCheck, IconClock, IconClose, IconCopy, IconFork, IconGoal, IconMarkUnread, IconMoreV, IconPlus, IconReact, IconRefresh, IconReply, IconTerminal, IconThumb, IconWarning } from '../components/icons'
import { parseTaskMessage } from '../lib/taskContext'
import { isMac } from '../lib/format'
import { shortcutLabel } from '../lib/shortcuts'
import { TaskMenu, messageLink } from './TaskMenu'
import {
  STATUS_LABEL,
  answerChoice,
  answerText,
  currentStep,
  hhmm,
  leaves,
  lineOf,
  short,
  tagColor,
  textOf,
  v3,
  type BoardTask,
  type Step,
  type Task,
  type TaskEvent,
  type TaskRef,
  type V3Message,
} from './data'
import { ChiefDigestRow } from './ChiefDigest'
import { openChiefTask } from './chiefRoute'
import { MinboxEventRow, PromptUpdateRow, isMinboxNotice } from './MinboxEvent'

export function useNav() {
  const { navigate, sessions, isPhone } = useApp()
  return {
    // Away from an agent (after marking it unread, archiving it): a phone's Home tab (the sidebar's list),
    // elsewhere the Agents screen (the sidebar stays beside it).
    home: () => navigate(isPhone ? { view: 'main', k: null, s: null, m: null, tab: 'inbox' } : { view: 'agents', k: null, s: null, m: null, tab: 'inbox' }, { push: true }),
    // A task opens in its agent's page, selected there (see taskOwner). A task the Board has not listed
    // goes by #v=task&k=…, which V3App looks up and replaces with the agent's page.
    task: (id: string, m?: string) => {
      const t = knownTasks.get(id)
      const s = t && sessions ? taskOwner(t, sessions) : null
      // A task of Chief's, while its floating panel is at hand: there (chiefRoute.ts).
      if (openChiefTask(id, s)) return
      navigate(s ? { view: 'agent', s, k: id, m: m ?? null, tab: 'inbox' } : { view: 'task', k: id, m: m ?? null, tab: 'inbox' }, { push: true })
    },
    agent: (id: string, m?: string) => navigate({ view: 'agent', s: id, m: m ?? null, tab: 'inbox' }, { push: true }),
    agents: () => navigate({ view: 'agents', tab: 'inbox' }, { push: true }),
    search: () => navigate({ view: 'search', tab: 'inbox' }, { push: true }),
  }
}

/** The tasks the Board last listed: a link to one opens its agent at once; ‹ names one also from Search or Settings. */
const knownTasks = new Map<string, OwnedTask>()
export function rememberTasks(tasks: BoardTask[]) {
  for (const t of tasks) knownTasks.set(t.id, t)
}

type OwnedTask = Pick<BoardTask, 'agents' | 'project_id' | 'title'> & { last_agent?: string }

/**
 * The agent whose page shows a task (#v=agent&s=<it>&k=<task>): the agent it is assigned to, else the
 * one last active on it, else any agent involved, a live one before an archived one. A task no agent
 * has touched yet: its project's most recently active live agent (a message from its card hands it over). null: no
 * agent at all (the Board shows it instead).
 */
export function taskOwner(t: OwnedTask, sessions: Session[]): string | null {
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const ids = [...t.agents.filter((a) => a.role === 'assigned').map((a) => a.session_id), t.last_agent ?? '', ...t.agents.map((a) => a.session_id)].filter((id) => byId.has(id))
  const live = ids.find((id) => !byId.get(id)!.archived_at)
  if (live ?? ids[0]) return live ?? ids[0]!
  const at = (s: Session) => new Date(s.last_activity ?? s.updated_at).getTime() || 0
  const recent = sessions
    .filter((s) => !s.archived_at && s.kind !== 'shell' && s.status !== 'ended' && (!t.project_id || s.project_id === t.project_id))
    .sort((a, b) => at(b) - at(a))[0]
  return recent?.id ?? null
}

/** A route's name, for the ‹ back control ("‹ Agents", "‹ Fix the gauge", "‹ api"). null: nowhere to go
 *  back to in the app, where ‹ leads to the Agents screen (lib/app: goBack). */
export function routeLabel(r: Route | null, tasks: { id: string; title: string }[], byId: Map<string, Session>): string {
  if (!r) return 'Agents'
  switch (r.view) {
    case 'agent':
      // A task selected in the agent's page: the task's title.
      return (r.k && (tasks.find((t) => t.id === r.k)?.title ?? knownTasks.get(r.k)?.title)) || (r.s && byId.get(r.s)?.name) || 'Agent'
    case 'agents':
      return 'Agents'
    case 'search':
      return 'Search'
    case 'settings':
      return 'Settings'
    case 'issues':
      return 'My issues'
    case 'slack':
      return 'Slack'
    default:
      // The home address: the phone's Home tab (elsewhere it opens an agent, or Agents).
      return r.s ? (byId.get(r.s)?.name ?? 'Agent') : 'Home'
  }
}

/** The phone's Agents tab, with nothing selected. */
const AGENTS_TAB: Partial<Route> = { ...HOME, view: 'agents', tab: 'inbox' }

/**
 * ‹ back, at the start of a view's header: to where the person came from in the app (as the
 * browser's back would), or to the Agents screen when the view was opened directly (a link, a reload).
 * It names where it leads; Esc does the same on a keyboard.
 * On a phone a bottom tab's root (Home, Agents, Search) has none: the tabs are how to move between
 * them. A page under the Agents tab (an agent) opened directly goes back to that tab.
 */
export function BackButton({ tasks = [], fallback }: { tasks?: { id: string; title: string }[]; fallback?: Partial<Route> }) {
  const { goBack, route, isPhone } = useApp()
  const byId = useSessionsById()
  if (isPhone && (route.view === 'main' || route.view === 'agents' || route.view === 'search')) return null
  fallback ??= isPhone && route.view === 'agent' ? AGENTS_TAB : undefined
  // route: re-read history.state when it changes; with a fallback (opened directly), where that leads.
  const to = backTarget()
  // Opened directly, the Agents screen is where ‹ would lead: it has none.
  if (!to && !fallback && route.view === 'agents') return null
  const label = fallback && !to ? routeLabel({ ...route, ...fallback }, tasks, byId) : routeLabel(to, tasks, byId)
  return (
    <button type="button" className="v-back" data-testid="back" data-to={to ? to.view : fallback ? (fallback.view ?? route.view) : 'agents'} aria-label={`Back to ${label}`} title={`Back to ${label} (Esc)`} onClick={() => goBack(fallback)}>
      <IconBack size={16} />
      <span className="v-back-l">{label}</span>
    </button>
  )
}

/** A page's own project filter (the Board, Search): "All" and a chip per project, shown with two projects
 *  or more. Not a scope of anything else: it lives in that page only. A project gone shows as All. */
export function ProjectChips({ value, onChange, testid }: { value: string; onChange: (id: string) => void; testid: string }) {
  const { projects } = useApp()
  if (!projects || projects.length < 2) return null
  const cur = projects.some((p) => p.id === value) ? value : ''
  return (
    <div className="v-pchips" role="radiogroup" aria-label="Project" data-testid={testid}>
      {[{ id: '', name: 'All' }, ...projects].map((p) => (
        <button
          key={p.id || 'all'}
          type="button"
          role="radio"
          aria-checked={cur === p.id}
          className={'v-pchip' + (cur === p.id ? ' on' : '')}
          data-testid="project-chip"
          data-project={p.id}
          onClick={() => onChange(p.id)}
        >
          {p.name}
        </button>
      ))}
    </div>
  )
}

export function useSessionsById(): Map<string, Session> {
  const { sessions } = useApp()
  return useMemo(() => new Map((sessions ?? []).map((s) => [s.id, s])), [sessions])
}

export function agentName(byId: Map<string, Session>, id: string | undefined): string {
  if (!id) return 'agent'
  return byId.get(id)?.name || 'agent'
}

/**
 * How to tell same-named agents apart: "" for a name that is unique among the live agents, else what
 * differs (when it started).
 */
export function agentHint(all: Session[], a: Session): string {
  const same = all.filter((x) => x.name === a.name && !x.archived_at && x.kind !== 'shell')
  if (same.length < 2) return ''
  const d = new Date(a.created_at ?? '')
  return isNaN(d.getTime()) ? a.id.slice(-4) : 'since ' + d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** A task as a plain link (its title), to open it. */
export function TaskChip({ task, shortN = 40, goal, onRemove }: { task: { task_id: string; title: string; status?: string }; shortN?: number; goal?: boolean; onRemove?: () => void }) {
  const nav = useNav()
  // Right-click: the task's menu (open, open in a new tab, copy its title, link or ID).
  const menu = useContextMenu()
  return (
    <span className="v-task" data-testid="task-link" data-task={task.task_id} title={task.title} {...menu.props} style={{ ...menu.props.style, ['--c' as string]: tagColor(task.task_id) }}>
      {menu.at && <TaskMenu t={{ id: task.task_id, title: task.title }} at={menu.at} onClose={menu.close} onOpen={() => nav.task(task.task_id)} testid="task-chip-menu" />}
      <button type="button" className="v-task-t" onClick={() => nav.task(task.task_id)}>
        {goal && <IconGoal size={14} className="v-goal" />}
        {short(task.title, shortN)}
      </button>
      {onRemove && (
        <button type="button" className="v-x" title="Not about this task" aria-label={`Not about ${task.title}`} onClick={onRemove}>
          <IconClose size={12} />
        </button>
      )}
    </span>
  )
}

/** The task a message is in (one per message): the one the agent decided on, else its first. */
export function msgTask(m: Pick<V3Message, 'tasks' | 'decision_task'>): TaskRef | undefined {
  return m.tasks.find((t) => t.task_id === m.decision_task) ?? m.tasks[0]
}

/**
 * The task of a message as a small pill at the top of its box: the task's status dot and its title,
 * which opens it.
 */
export function TaskBadge({ task, tasks }: { task: TaskRef; tasks: Task[] }) {
  const t = tasks.find((x) => x.id === task.task_id)
  return (
    <span className="v-tbadge" data-testid="task-badge" data-task={task.task_id}>
      <StatusDot t={{ status: t?.status ?? task.status, kind: t?.kind ?? '' }} />
      <TaskChip task={task} shortN={60} goal={t?.kind === 'goal'} />
    </span>
  )
}

/** "Working on this…" (no agent name) under a task's conversation while the task is Working (its status, not
 *  whether an agent's turn is running): a pulsing blue dot, a shimmer sweeping across the words and an
 *  ellipsis whose dots bounce in turn (all static with reduced motion). `after` sits to its right (the
 *  task view's "Ask for status" button). */
export function WorkingLine({ after }: { after?: ReactNode }) {
  return (
    <div className="v-typing" data-testid="working-line">
      <span className="v-dot d-work v-live" aria-hidden />
      <span>
        <span className="v-typing-t">Working on this</span>
        <span className="v-ell" aria-hidden><i>.</i><i>.</i><i>.</i></span>
      </span>
      {after}
    </div>
  )
}

/** A task's status dot: amber only when it is set to needs you (its open questions do not change it). */
export function StatusDot({ t, live }: { t: Pick<BoardTask, 'status' | 'kind'>; live?: boolean }) {
  const c = t.status === 'needs_you' ? 'd-wait' : t.status === 'blocked' ? 'd-block' : t.status === 'done' ? 'd-done' : t.kind === 'goal' ? 'd-goal' : 'd-work'
  // A working task's blue dot pulses like a working agent's dot (v-live), wherever it is shown.
  const title = t.status === 'needs_you' ? 'Needs you' : t.status === 'blocked' ? 'Blocked' : t.status === 'done' ? 'Done' : 'Working'
  return <span className={`v-dot ${c}${live || c === 'd-work' ? ' v-live' : ''}`} data-status={t.status} title={title} />
}

/** A task's progress: a bar of segments (one per step or criterion) and, unless count is false, "n/m". */
export function Bar({ t, count = true }: { t: BoardTask | Task; count?: boolean }) {
  const isGoal = t.kind === 'goal' && (t.criteria?.length ?? 0) > 0
  const items: Step[] = isGoal ? t.criteria : leaves(t.steps)
  if (!items.length) return null
  const cur = isGoal ? undefined : currentStep(t.steps)
  const q = t.status === 'needs_you'
  return (
    <>
      <div className="v-bar" data-testid="progress">
        {items.map((s, i) => (
          <i key={i} className={s.done ? 'ok' : s === cur ? (q ? 'wt' : t.status === 'blocked' ? 'blk' : 'doing') : ''} />
        ))}
      </div>
      {count && (
        <span className="v-cnt2">
          {items.filter((s) => s.done).length}/{items.length}
        </span>
      )}
    </>
  )
}

export function Steps({ t, list, onToggle, criteria }: { t: Task; list?: Step[]; onToggle?: (path: number[]) => void; criteria?: boolean }) {
  const steps = list ?? (criteria ? t.criteria : t.steps)
  const cur = criteria ? undefined : currentStep(t.steps)
  const render = (items: Step[], base: number[]) => (
    <ul className="v-steps">
      {items.map((s, i) => (
        <li key={i}>
          <button type="button" className={'v-st' + (s.done ? ' done' : s === cur ? ' doing' : '')} data-testid={criteria ? 'criterion' : 'step'} onClick={() => !s.steps?.length && onToggle?.([...base, i])}>
            <span className="v-ck">{s.done && <IconCheck size={10} strokeWidth={3} />}</span>
            <span>{s.text}</span>
            {s === cur && !s.done && <span className="v-now">now</span>}
          </button>
          {s.steps?.length ? render(s.steps, [...base, i]) : null}
        </li>
      ))}
    </ul>
  )
  if (!steps.length) return <div className="v-cnt2">{criteria ? 'No criteria yet.' : 'No steps yet.'}</div>
  return render(steps, [])
}

/** Toggles a step by its path (one level of nesting); a parent is done when its sub-steps are. */
export function toggled(steps: Step[], path: number[]): Step[] {
  const next = steps.map((s) => ({ ...s, steps: s.steps?.map((c) => ({ ...c })) }))
  if (path.length === 1) next[path[0]!]!.done = !next[path[0]!]!.done
  else {
    const p = next[path[0]!]!
    p.steps![path[1]!]!.done = !p.steps![path[1]!]!.done
    p.done = p.steps!.every((c) => c.done)
  }
  return next
}

/** Events worth a line between a task's messages: a hand-off, an autonomous run starting, pausing or
 *  ending, and a rename (rare, and the old name is otherwise lost), which nothing else shows. Status,
 *  step, criterion and report changes already show in the checklist and on the board, so a line for
 *  each would only be noise in the conversation. */
export function shownEvent(e: TaskEvent): boolean {
  return e.kind === 'handoff' || e.kind === 'auto' || e.kind === 'title'
}

// ---- the task picker ----

export type PickResult = { task_id: string } | { title: string }

export function TaskPicker({ tasks, exclude, head, onPick, onClose }: { tasks: Task[]; exclude: string[]; head?: ReactNode; onPick: (r: PickResult) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const name = q.replace(/^#/, '').trim()
  const qq = name.toLowerCase()
  const opts = tasks.filter((t) => !exclude.includes(t.id) && t.status !== 'done' && t.title.toLowerCase().includes(qq)).slice(0, 7)
  const all: PickResult[] = [...opts.map((t) => ({ task_id: t.id })), ...(qq ? [{ title: name }] : [])]
  const cur = Math.min(sel, all.length - 1)
  useEffect(() => {
    const on = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    document.addEventListener('mousedown', on)
    return () => document.removeEventListener('mousedown', on)
  }, [onClose])
  return (
    <div className="v-tagpop" ref={ref} data-testid="task-picker" onClick={(e) => e.stopPropagation()}>
      {head && <div className="v-hd">{head}</div>}
      <input
        autoFocus
        placeholder="Find a task, or name a new one…"
        value={q}
        aria-label="Task"
        onChange={(e) => {
          setQ(e.target.value)
          setSel(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setSel(Math.max(0, Math.min(all.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1))))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            const o = all[cur]
            if (o) onPick(o)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
          }
        }}
      />
      {opts.map((t, i) => (
        <button type="button" key={t.id} className={'v-opt' + (i === cur ? ' sel' : '')} data-testid="task-option" onClick={() => onPick({ task_id: t.id })}>
          <StatusDot t={t} />
          {t.kind === 'goal' && <IconGoal size={14} className="v-goal" />}
          {t.title}
        </button>
      ))}
      {qq && (
        <button type="button" className={'v-opt' + (cur === opts.length ? ' sel' : '')} data-testid="task-new" onClick={() => onPick({ title: name })}>
          <IconPlus size={14} /> New task “{name}”
        </button>
      )}
      {!opts.length && !qq && <div className="v-hd">No open tasks yet. Type a name to make one.</div>}
    </div>
  )
}

// ---- questions ----
//
// Answering never sends by itself: a pick (a click or a tap) only selects, and the person can
// change it, answer the message's other questions, add a note or free text, then Send once (the
// button or ⌘↵). The picks are drafts kept per message (in this browser) until sent.

const ANS_KEY = 'minbox:v3:answers:'
const ansCache = new Map<string, Record<string, Answer>>()
const ansListeners = new Set<() => void>()
let ansVersion = 0
export function loadAnswers(id: string): Record<string, Answer> {
  let v = ansCache.get(id)
  if (!v) {
    try {
      v = JSON.parse(localStorage.getItem(ANS_KEY + id) ?? '{}') as Record<string, Answer>
    } catch {
      v = {}
    }
    ansCache.set(id, v)
  }
  return v
}
export function saveAnswers(id: string, v: Record<string, Answer>) {
  ansCache.set(id, v)
  try {
    if (Object.keys(v).length) localStorage.setItem(ANS_KEY + id, JSON.stringify(v))
    else localStorage.removeItem(ANS_KEY + id)
  } catch {
    /* private mode: kept in memory */
  }
  ansVersion++
  for (const l of ansListeners) l()
}

/** The person's not yet sent answers to a message's questions. */
export function useAnswerDrafts(messageId: string) {
  const drafts = useSyncExternalStore(
    (l) => {
      ansListeners.add(l)
      return () => ansListeners.delete(l)
    },
    () => loadAnswers(messageId),
  )
  return {
    drafts,
    set: (a: Answer) => {
      const cur = { ...loadAnswers(messageId) }
      if (answerIsEmpty(a)) delete cur[a.key]
      else cur[a.key] = a
      saveAnswers(messageId, cur)
    },
    clear: () => saveAnswers(messageId, {}),
  }
}

/** Re-renders when any message's drafted answers change. */
export function useAnswersVersion(): number {
  return useSyncExternalStore(
    (l) => {
      ansListeners.add(l)
      return () => ansListeners.delete(l)
    },
    () => ansVersion,
  )
}

/** The drafted (not yet sent) answers to a message's questions that still take one. */
export function draftedAnswers(m: V3Message): Answer[] {
  const d = loadAnswers(m.id)
  return openQuestions(m)
    .map((q) => d[q.key])
    .filter((a): a is Answer => !!a && !answerIsEmpty(a))
}

/** Drops a message's drafted answers (once sent). */
export function clearAnswers(id: string) {
  saveAnswers(id, {})
}

/** The questions of a message still waiting for an answer. */
export function openQuestions(m: V3Message): Question[] {
  return ((m.questions ?? []) as Question[]).filter((q) => !(m.answer_state?.[q.key] && !answerIsEmpty(m.answer_state[q.key])) && !(m.closed?.[q.key] && !['moved_on', 'replaced'].includes(m.closed[q.key]!)))
}

/** Sends the drafted answers of a message (to the agent that asked); clears them once sent. */
export async function sendAnswers(m: V3Message): Promise<Answer[]> {
  const list = Object.values(loadAnswers(m.id)).filter((a) => !answerIsEmpty(a))
  if (!list.length) return []
  await v3.send(m.session_id, { words: '', answers_for: m.id, answers: list }, m.thread_id)
  saveAnswers(m.id, {})
  return list
}

/** The send shortcut inside a send button, after its label: ⌘↵ (Ctrl+↵ off a Mac); with shift, ⇧⌘↵ (Shift+Ctrl+↵).
 *  Subdued in the button's own colour; hidden on phones and touch screens, where there is no such key. Not part of the
 *  button's accessible name (the button's title says the key). */
export function SendKey({ shift = false }: { shift?: boolean }) {
  const k = isMac() ? `${shift ? '⇧' : ''}⌘↵` : `${shift ? 'Shift+' : ''}Ctrl+↵`
  return (
    <kbd className="v-btnkbd" aria-hidden="true" data-testid="send-key">
      {k}
    </kbd>
  )
}

/** "N answered · Send": under a message's questions (stream, task view). */
export function AnswerBar({ m, onSent, testid = 'answers-send' }: { m: V3Message; onSent: (answers: Answer[]) => void; testid?: string }) {
  const { error } = useApp()
  const { drafts, clear } = useAnswerDrafts(m.id)
  const [busy, setBusy] = useState(false)
  const open = openQuestions(m)
  const n = open.filter((q) => drafts[q.key] && !answerIsEmpty(drafts[q.key])).length
  if (n === 0) return null
  const send = () => {
    setBusy(true)
    sendAnswers(m)
      .then(onSent)
      .catch(error)
      .finally(() => setBusy(false))
  }
  return (
    <div className="v-ansbar" data-testid="answer-bar" onClick={(e) => e.stopPropagation()}>
      <span>
        {n} of {open.length} answered
      </span>
      <span className="v-sp" />
      <button type="button" className="v-link" onClick={clear}>
        Clear
      </button>
      <button type="button" className="v-btn pri" data-testid={testid} disabled={busy} onClick={send} title={`Send the picked answers (${isMac() ? '⌘↵' : 'Ctrl+Enter'})`}>
        Send {n > 1 ? `${n} answers` : 'answer'}
        <SendKey />
      </button>
    </div>
  )
}

// ---- a message ----

type Menu = null | { mode: 'move' }

/**
 * How the agent stream and the task view lay out a message as a flat row (Slack-like; see flatRows):
 * `group` continues the run of the same sender in the same task (no avatar or name; its time in the
 * gutter on hover); `chip` shows the task beside the name (the task changed since the message before;
 * never the task of `inTask`'s view); `thumbs` counts the person's
 * "👍 Looks good" sent right after it; `done` marks the agent's last message of a task now done.
 */
export type FlatRow = { group: boolean; chip: boolean; thumbs: number; done: boolean }

/** A message's avatar in the flat stream: the agent's mark, or the person's initial. */
function Avatar({ me, agent }: { me: boolean; agent?: string }) {
  if (me)
    return (
      <span className="v-av me" aria-hidden="true">
        Y
      </span>
    )
  return (
    <span className={'v-av ' + (agent || 'claude')} aria-hidden="true">
      <IconAgentKind kind={agent} size={18} />
    </span>
  )
}

/** A finished-work report in an agent's markdown: from its **Changed** line on (with **Where** or
 *  **Check** after it), shown as a card; the text before it stays as it is. */
function splitReport(text: string): { before: string; report: string } | null {
  const at = text.search(/^\*\*Changed\*\*/m)
  if (at < 0) return null
  const report = text.slice(at)
  if (!/^\*\*(Where|Check)\*\*/m.test(report)) return null
  return { before: text.slice(0, at), report }
}

export function MessageView({
  m,
  tasks,
  ctx,
  unread,
  highlight,
  showAgent,
  onOpenAttachment,
  onChanged,
  inTask,
  repeat,
  onUnread,
  questionNear,
  latest,
  provisional,
  onRetry,
  flat,
}: {
  m: V3Message
  /** The agent stream and the task view: a flat row (avatar, name, time) instead of a bubble (see FlatRow). */
  flat?: FlatRow
  /** The person's message just sent from this tab that the agent has not filed yet (client-side only):
   *  its header says "waiting for <agent>" (SendState). */
  provisional?: boolean
  /** A failed send (m.failed): sends it again. */
  onRetry?: () => void
  /** The person's answers: the message with the questions shows just above (its cards show the answers),
   *  so the answers are a short line here. Otherwise they show with their questions' prompts. */
  questionNear?: boolean
  tasks: Task[]
  /** The person's latest message here: once delivered, its header says ✓ delivered (older ones say nothing). */
  latest?: boolean
  /** Shown in this task's view: every message there is about it, so it shows no badge for it. */
  inTask?: string
  /** The message before it is in the same task: its badge is dimmed (a run reads as one). */
  repeat?: boolean
  ctx?: boolean
  unread?: boolean
  highlight?: boolean
  /** Name the agent's stream (the task view mixes streams). */
  showAgent?: boolean
  onOpenAttachment: (a: Attachment, m: V3Message) => void
  onChanged: () => void
  /** Mark unread from here: this message and the agent's later ones count as new again. */
  onUnread?: (m: V3Message) => void
}) {
  const { error, toast } = useApp()
  const ctxMenu = useContextMenu({ longPress: false })
  const [fork, setFork] = useState<{ thread: Thread; seq: number } | null>(null)
  const startFork = () => {
    api
      .thread(m.thread_id)
      .then((th) => setFork({ thread: th, seq: (th.messages ?? []).findIndex((x) => x.id === m.id) + 1 }))
      .catch(error)
  }
  // Copy text: the words as written (the Markdown source, question blocks left out); a message of files
  // alone copies their names.
  const prose = m.author === 'user' ? textOf(m) : proseOf(m.body)
  const copySource = prose.trim() ? prose : (m.attachments ?? []).map((a) => a.name).join('\n')
  const copy = () => copyText(copySource, toast)
  // The toolbar's Copy text says so in place: its icon turns to a check for a moment.
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(copiedTimer.current), [])
  const copyTool = () =>
    void writeClipboard(copySource).then((ok) => {
      if (!ok) return toast('Could not copy')
      setCopied(true)
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1200)
    })
  const reply = () => (document.querySelector<HTMLTextAreaElement>('.v-main textarea[data-composer]') ?? document.querySelector<HTMLTextAreaElement>('textarea[data-composer]'))?.focus()
  const thumbs = () => {
    let cancelled = false
    toast('👍 Looks good · sending in 5 s', { action: 'Undo', undo: true, ms: 5000, onAction: () => (cancelled = true) })
    setTimeout(() => {
      if (!cancelled) v3.send(m.session_id, { words: '👍 Looks good' }).catch(error)
    }, 5000)
  }
  const byId = useSessionsById()
  const nav = useNav()
  const sess = byId.get(m.session_id)
  const name = agentName(byId, m.session_id)
  const [menu, setMenu] = useState(false)
  const [pick, setPick] = useState<Menu>(null)
  // A message belongs to exactly one task (none while the agent has not placed it yet).
  const [about, setAbout] = useState(m.tasks.slice(0, 1))
  useEffect(() => setAbout(m.tasks.slice(0, 1)), [m.tasks])
  const ref = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView({ block: 'center' })
  }, [highlight])
  useEffect(() => {
    if (!menu) return
    const on = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener('mousedown', on)
    return () => document.removeEventListener('mousedown', on)
  }, [menu])
  const me = m.author === 'user'
  const taskOf = (id: string) => tasks.find((t) => t.id === id)
  const choose = async (r: PickResult) => {
    setPick(null)
    try {
      if (!me && ((m.turn_of?.length ?? 0) > 0 || m.decision)) {
        // An agent reply moves together with the person's messages it answered.
        const res = await v3.move(m.id, 'task_id' in r ? { to: r.task_id } : { title: r.title })
        if (res.removed_task) toast(`Removed the mistaken task “${res.removed_task}”`)
      } else if ('task_id' in r) {
        // The message moves: it leaves the task it was in.
        const t = taskOf(r.task_id)
        if (t) setAbout([{ task_id: t.id, title: t.title, status: t.status, source: 'person' }])
        await v3.setTask(m.id, r.task_id)
      } else {
        await v3.createTask({ title: r.title, session_id: m.session_id, message_ids: [m.id] })
      }
      onChanged()
    } catch (e) {
      error(e)
    }
  }
  if (m.kind === 'command') return <CommandMessage m={m} />
  // minbox's older requests to place messages in tasks (no longer sent; the server leaves them out).
  if (m.kind === ('place' as string)) return null
  if (m.kind === 'run_result') {
    return (
      <div className="v-msg cont" data-testid="v3-message" data-kind="run_result" data-message-id={m.id}>
        <div className="v-bd" title={m.body}>
          <IconTerminal size={12} /> Sent the command results to {name} ({hhmm(m.created_at)}){m.delivery && m.delivery !== 'delivered' ? ' · waiting to be delivered' : ''}
        </div>
      </div>
    )
  }
  if (m.kind === ('continue' as string)) {
    return (
      <div className="v-msg cont" data-testid="v3-message" data-kind="continue" data-message-id={m.id}>
        <div className="v-bd">
          <IconRefresh size={12} /> Goal run continued {name} ({hhmm(m.created_at)})</div>
      </div>
    )
  }
  // minbox told Chief what came of an action the person confirmed or rejected (chief.go): an event row.
  if (m.kind === 'chief_result') return <MinboxEventRow m={m} label={m.body.replace(/^minbox: /, '')} testid="chief-result" />
  // An old digest of events minbox once sent Chief (none are sent now): a quiet collapsed event row.
  if (m.kind === 'chief_digest') return <ChiefDigestRow m={m} />
  // minbox told the agent its instructions and tool descriptions changed (promptupdate.go): the diff, collapsed.
  if (m.kind === 'prompt_update') return <PromptUpdateRow m={m} />
  if (m.kind === 'idle_nudge') {
    // minbox poked an agent that was quiet with working tasks (idlenudge.go); the text is in the title.
    return (
      <div className="v-msg cont" data-testid="v3-message" data-kind="idle_nudge" data-message-id={m.id}>
        <div className="v-bd" title={m.body}>
          <IconClock size={12} /> No activity: minbox nudged {name} ({hhmm(m.created_at)}){m.delivery && m.delivery !== 'delivered' ? ' · waiting to be delivered' : ''}
        </div>
      </div>
    )
  }
  // Any other kind minbox writes into a stream is its own notice, never the person's message.
  if (me && isMinboxNotice(m)) return <MinboxEventRow m={m} label={short(lineOf(m), 80)} text={m.body} />
  const words = textOf(m)
  const task = me && words ? parseTaskMessage(words) : null
  const text = task ? task.text : words
  const segs = me ? [{ kind: 'md' as const, text }] : splitQuestions(m.body)
  const decision = m.decision
  const decisionTask = m.decision_task ? taskOf(m.decision_task) ?? m.tasks.find((t) => t.task_id === m.decision_task) : undefined
  // The decision is worth a line only when it changed something: a new task, or the person's move.
  const showDecision = !me && (decision === 'created' || decision === 'moved') && !!decisionTask
  // Every message shows its task, except in that task's own view.
  const shown = about.filter((t) => t.task_id !== inTask)
  // The task is a badge at the top of the box (with the ⋮ menu beside it); in a task view, where every
  // message is that task, the box has no badge row and the ⋮ sits in the header.
  const tagRow = !m.pending && (about.length === 0 || shown.length > 0 || showDecision)
  // The person's message while its place is provisional (sending, or just sent from this tab and not
  // filed by the agent yet): its header says so in words (SendState).
  const tentative = me && (!!m.pending || !!provisional)
  const more = (
    <span className="v-slot">
      <span className="v-more" ref={menuRef}>
        <button type="button" className="v-dots" data-testid="msg-menu" aria-label="Which task this message is about" title="Which task is this about?" onClick={() => setMenu(!menu)}>
          <IconMoreV size={14} />
        </button>
        {menu && (
          <div className="v-menu" role="menu">
            <button type="button" role="menuitem" data-testid="message-reply-item" onClick={() => (setMenu(false), reply())}>
              Reply
            </button>
            <button type="button" role="menuitem" data-testid="message-copy-item" onClick={() => (setMenu(false), copy())}>
              Copy text
            </button>
            <button type="button" role="menuitem" data-testid="message-fork-item" onClick={() => (setMenu(false), startFork())}>
              Start new task from here
            </button>
            {!me && onUnread && (
              <button type="button" role="menuitem" data-testid="message-unread" onClick={() => (setMenu(false), onUnread(m))}>
                Mark unread from here
              </button>
            )}
            <hr className="v-menusep" />
            <button type="button" role="menuitem" data-testid="menu-move" onClick={() => (setMenu(false), setPick({ mode: 'move' }))}>
              {about.length ? 'Move to another task…' : 'Put in a task…'}
            </button>
          </div>
        )}
      </span>
      {pick && (
        <TaskPicker
          tasks={tasks}
          exclude={about.map((t) => t.task_id)}
          head={me || !(m.turn_of?.length || m.decision) ? 'Move this message to…' : 'Move this reply and your message to…'}
          onPick={(r) => void choose(r)}
          onClose={() => setPick(null)}
        />
      )}
    </span>
  )
  const contextMenu = (
    <ContextMenu at={ctxMenu.at} onClose={ctxMenu.close} testid="message-context-menu" className="w-[250px]">
      <MenuItem testid="message-reply" hint={shortcutLabel('reply') ? <Kbd>{shortcutLabel('reply')}</Kbd> : undefined} onClick={() => (ctxMenu.close(), reply())}>
        Reply
      </MenuItem>
      <MenuItem testid="message-copy" disabled={!copySource.trim()} onClick={() => (ctxMenu.close(), copy())}>
        Copy text
      </MenuItem>
      <MenuItem testid="message-fork-ctx" onClick={() => (ctxMenu.close(), startFork())}>
        <IconFork size={14} /> Start new task from here
      </MenuItem>
      {!me && onUnread && (
        <MenuItem testid="message-unread-ctx" onClick={() => (ctxMenu.close(), onUnread(m))}>
          Mark unread from here
        </MenuItem>
      )}
      <MenuItem testid="message-copy-link" disabled={!!m.pending} onClick={() => (ctxMenu.close(), copyText(messageLink(m.session_id, m.id), toast, 'Link copied'))}>
        Copy link
      </MenuItem>
      <MenuSep />
      <MenuItem testid="message-move-ctx" disabled={!!m.pending} onClick={() => (ctxMenu.close(), setPick({ mode: 'move' }))}>
        {about.length ? 'Move to another task…' : 'Put in a task…'}
      </MenuItem>
    </ContextMenu>
  )
  // The body: the words (with their questions and actions in place), the answers, the files and the
  // commands to run. inline: the flat stream's look (choices in a row, files unfurled, a report card).
  const answersEl = (m.answers?.length ?? 0) === 0 ? null : questionNear ? <SentAnswers m={m} /> : <AnswerContent m={m} name={name} inTask={inTask} baseDir={sess?.cwd ?? ''} onOpen={(a) => onOpenAttachment(a, m)} />
  const content = (inline: boolean) => (
    <>
      {/* The flat stream quotes the question first, then the person's words (as a reply quotes). */}
      {inline && answersEl}
      {/* Question and action blocks are requests now: the tray answers them, the reference line says what was asked. */}
      {segs.map((seg, i) => {
        if (seg.kind === 'md') {
          if (!seg.text.trim() || m.kind === 'requests') return null
          const md = (text: string, key: string | number) => <MessageBody key={key} text={text} message={m} baseDir={sess?.cwd ?? ''} onOpen={(a) => onOpenAttachment(a, m)} author={me ? 'you' : name} className={inline ? 'text-[14.5px]' : 'text-[13.5px]'} />
          const rep = inline && !me ? splitReport(seg.text) : null
          if (!rep) return md(seg.text, i)
          return (
            <Fragment key={i}>
              {rep.before.trim() ? md(rep.before, i + 'b') : null}
              <div className="v-blk v-report" data-testid="report-card">
                <div className="v-blk-h">
                  <IconCheck size={13} /> Report
                </div>
                {md(rep.report, i + 'r')}
              </div>
            </Fragment>
          )
        }
        return null
      })}
      {!inline && answersEl}
      {(m.attachments?.length ?? 0) > 0 && <AttachmentTiles items={m.attachments!} annotations={[]} onOpen={(a) => onOpenAttachment(a, m)} openId={null} newestId={null} unfurl={inline} />}
      {!me && <RequestRef m={m} />}
    </>
  )
  if (flat) {
    // A run continues only while the message is placed and settled (a provisional one shows its name and state).
    const group = flat.group && !tentative && about.length > 0
    const waits = !me && !m.pending && (m.open > 0 || (m.run_commands ?? []).some((c) => c.state === 'pending'))
    const reacts = !m.pending && (flat.thumbs > 0 || flat.done || waits)
    const dlv = me && m.delivery && !m.pending && (m.delivery !== 'delivered' || latest)
    const tags = !m.pending && (about.length === 0 || (flat.chip && shown.length > 0) || showDecision)
    const at = new Date(m.created_at).toLocaleString()
    // The actions of the ⋮ and right-click menus as buttons, over the row's top right on hover (or focus).
    // A touch screen has no hover: only ⋮ shows there (see v3.css).
    const tools = (
      <div className={'v-tools' + (menu || pick ? ' on' : '')} role="toolbar" aria-label="Message actions">
        {!me && (
          <button type="button" className="v-tool" aria-label="Looks good" title="👍 Looks good" data-testid="thumbs-up" onClick={thumbs}>
            <span aria-hidden="true">👍</span>
          </button>
        )}
        <button type="button" className="v-tool" aria-label="Reply" title="Reply" data-testid="tool-reply" onClick={reply}>
          <IconReply size={15} />
        </button>
        <button type="button" className="v-tool" aria-label="Start new task from here" title="Start new task from here" data-testid="tool-fork" onClick={startFork}>
          <IconFork size={15} />
        </button>
        {!me && onUnread && (
          <button type="button" className="v-tool" aria-label="Mark unread from here" title="Mark unread from here" data-testid="tool-unread" onClick={() => onUnread(m)}>
            <IconMarkUnread size={15} />
          </button>
        )}
        <button type="button" className="v-tool" aria-label="Copy text" title="Copy text" data-testid="tool-copy" data-copied={copied ? '' : undefined} disabled={!copySource.trim()} onClick={copyTool}>
          {copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
        </button>
        <span className="sr-only" aria-live="polite" data-testid="tool-copy-status">
          {copied ? 'Copied' : ''}
        </span>
        <span className="v-tool-sep" aria-hidden="true" />
        {more}
      </div>
    )
    return (
      <div
        ref={ref}
        className={'v-msg flat' + (me ? ' me' : '') + (ctx ? ' ctx' : '') + (group ? ' grp' : '') + (repeat ? ' rep' : '') + (unread ? ' unr' : '') + (highlight ? ' hl' : '') + (m.pending ? ' pending' : '') + (tentative ? ' tentative' : '')}
        data-testid="v3-message"
        data-author={me ? 'user' : 'agent'}
        data-message-id={m.id}
        data-thread-id={m.thread_id}
        data-task={msgTask(m)?.task_id}
        data-tentative={tentative ? '' : undefined}
        data-group={group ? '' : undefined}
        {...ctxMenu.props}
      >
        {contextMenu}
        {fork && <ForkDialog thread={fork.thread} message={m} seq={fork.seq} onClose={() => setFork(null)} />}
        <div className="v-gut">
          {group ? (
            <time className="v-gtime" dateTime={m.created_at} title={at}>
              {hhmm(m.created_at)}
            </time>
          ) : (
            <Avatar me={me} agent={sess?.agent} />
          )}
        </div>
        <div className="v-mc">
          {!group && (
            <div className="v-w">
              {me ? (
                <>
                  <span className="v-nm">You</span>
                  {m.via === 'chief' && (
                    <span className="v-via" data-testid="via-chief" title="Chief, minbox’s operator agent, wrote this for you">
                      via Chief
                    </span>
                  )}
                  {m.via === 'slack' && (
                    <span className="v-via" data-testid="via-slack" title="You sent this from Slack">
                      via Slack
                    </span>
                  )}
                  {/* The task view mixes agents' streams: to whom the person wrote. */}
                  {showAgent !== false && (
                    <button type="button" className="v-src" onClick={() => nav.agent(m.session_id)}>
                      → {name}
                    </button>
                  )}
                </>
              ) : (
                <button type="button" className="v-nm" onClick={() => nav.agent(m.session_id)}>
                  {name}
                </button>
              )}
              <time className="v-tm" dateTime={m.created_at} title={at}>
                {hhmm(m.created_at)}
              </time>
              {tags && (
                <span className="v-tags" data-testid="about">
                  {about.length === 0 && (
                    <span className="v-tbadge wait" data-testid="unplaced">
                      waiting for {name} to place it in a task
                    </span>
                  )}
                  {shown.map((t) => (
                    <TaskBadge key={t.task_id} task={t} tasks={tasks} />
                  ))}
                  {showDecision && (
                    <span className="v-k" data-testid="decision" data-decision={decision} title={decisionTask!.title}>
                      {decision === 'created' ? '→ new task' : '→ moved here by you'}
                    </span>
                  )}
                </span>
              )}
              {tentative && <SendState m={m} onRetry={onRetry} waitFor={about.length > 0 ? name : null} />}
            </div>
          )}
          <div className="v-bd">{content(true)}</div>
          {reacts && (
            <div className="v-reacts" data-testid="reactions">
              {flat.thumbs > 0 && (
                <span className="v-rx mine" data-testid="reaction-thumbs" title="You said 👍 Looks good">
                  <span aria-hidden="true">👍</span> {flat.thumbs}
                </span>
              )}
              {flat.done && (
                <span className="v-rx ok" data-testid="reaction-done">
                  <IconCheck size={12} strokeWidth={3} /> Task done
                </span>
              )}
              {waits && (
                <span className="v-rx wait" data-testid="reaction-waiting">
                  <span className="v-rxdot" aria-hidden="true" /> Needs you
                </span>
              )}
              {!me && (
                <button type="button" className="v-rx add" aria-label="React: 👍 Looks good" title="👍 Looks good" data-testid="react-add" onClick={thumbs}>
                  <IconReact size={14} />
                </button>
              )}
            </div>
          )}
          {dlv && (
            <div className="v-dlvline">
              <span
                data-testid="delivery"
                data-delivery={m.delivery}
                className={'v-dlv ' + m.delivery}
                title={m.delivery === 'delivered' ? `Delivered to ${name}, ${hhmm(m.delivered_at ?? m.created_at)}` : undefined}
              >
                {m.delivery === 'delivered' ? (
                  <>
                    <IconCheck size={12} /> delivered
                  </>
                ) : m.delivery === 'undelivered' ? 'not delivered' : 'sending'}
              </span>
            </div>
          )}
        </div>
        {!m.pending && tools}
      </div>
    )
  }
  return (
    <div
      ref={ref}
      className={'v-msg' + (me ? ' me' : '') + (ctx ? ' ctx' : '') + (repeat ? ' rep' : '') + (unread ? ' unr' : '') + (highlight ? ' hl' : '') + (m.pending ? ' pending' : '') + (tentative ? ' tentative' : '')}
      data-testid="v3-message"
      data-author={me ? 'user' : 'agent'}
      data-message-id={m.id}
      data-thread-id={m.thread_id}
      data-task={msgTask(m)?.task_id}
      data-tentative={tentative ? '' : undefined}
      {...ctxMenu.props}
    >
      {contextMenu}
      {fork && <ForkDialog thread={fork.thread} message={m} seq={fork.seq} onClose={() => setFork(null)} />}
      <div className="v-w">
        {me ? (
          <>
            You{' '}
            {showAgent !== false && (
              <button type="button" className="v-src" onClick={() => nav.agent(m.session_id)}>
                → {name}
              </button>
            )}
          </>
        ) : (
          <button type="button" className="v-link" style={{ color: 'var(--mb-fg2)', fontWeight: 600 }} onClick={() => nav.agent(m.session_id)}>
            {name}
          </button>
        )}
        <span>{hhmm(m.created_at)}</span>
        {tentative && <SendState m={m} onRetry={onRetry} waitFor={about.length > 0 ? name : null} />}
        {/* Where the message is: sending → ✓ delivered. Longer states (waiting, not delivered) and their actions
            show in the delivery line under the bubble. */}
        {me && m.delivery && !m.pending && (m.delivery !== 'delivered' || latest) && (
          <span
            data-testid="delivery"
            data-delivery={m.delivery}
            className={'v-dlv ' + m.delivery}
            title={m.delivery === 'delivered' ? `Delivered to ${name}, ${hhmm(m.delivered_at ?? m.created_at)}` : undefined}
          >
            {m.delivery === 'delivered' ? (
              <>
                <IconCheck size={12} /> delivered
              </>
            ) : m.delivery === 'undelivered' ? 'not delivered' : 'sending'}
          </span>
        )}
        {!me && !m.pending && (
          <button type="button" className="v-thumb" aria-label="Looks good" title="👍 Looks good" data-testid="thumbs-up" onClick={thumbs}>
            <IconThumb size={14} />
          </button>
        )}
        {!m.pending && !tagRow && more}
      </div>
      <div className="v-bd">
        {tagRow && (
          <div className="v-tags" data-testid="about">
            {about.length === 0 && (
              <span className="v-tbadge wait" data-testid="unplaced">
                waiting for {name} to place it in a task
              </span>
            )}
            {shown.map((t) => (
              <TaskBadge key={t.task_id} task={t} tasks={tasks} />
            ))}
            {showDecision && (
              <span className="v-k" data-testid="decision" data-decision={decision} title={decisionTask!.title}>
                {decision === 'created' ? '→ new task' : '→ moved here by you'}
              </span>
            )}
            {more}
          </div>
        )}
        {content(false)}
      </div>
    </div>
  )
}

/** Whether the person's provisional message reached the server: sending (a clock), sent (a check: it
 *  waits for the agent to file it), or not sent (a warning and Retry). */
function SendState({ m, onRetry, waitFor }: { m: V3Message; onRetry?: () => void; waitFor?: string | null }) {
  if (m.failed) {
    return (
      <>
        <span className="v-sendst failed" data-testid="send-state" data-state="failed" title="Not sent — retry" aria-label="Not sent — retry">
          <IconWarning size={12} /> not sent
        </span>
        {onRetry && (
          <button type="button" className="v-link v-sendretry" data-testid="send-retry" aria-label="Retry sending" onClick={onRetry}>
            Retry
          </button>
        )}
      </>
    )
  }
  if (m.pending && m.id.startsWith('tmp-')) {
    return (
      <span className="v-sendst" data-testid="send-state" data-state="sending" title="Sending…" aria-label="Sending…">
        Sending…
      </span>
    )
  }
  // Sent, and the agent has not taken it up yet. Placed in a task (sent about one): a short label says
  // whom it waits for. In no task yet, the "waiting for … to place it in a task" badge already says so.
  const label = 'Sent — waiting for the agent to file it under a task'
  if (!waitFor) return <span className="v-sendst sr-only" data-testid="send-state" data-state="sent" aria-label={label} />
  return (
    <span className="v-sendst" data-testid="send-state" data-state="sent" title={`Sent — ${waitFor} has not taken it up yet`} aria-label={label}>
      waiting for {waitFor}
    </span>
  )
}

/** The ids of the answer messages in list whose question message shows within the `window` messages
 *  before them: those answers read under its cards, as a short line. */
export function answersNearQuestions(list: V3Message[], window = 4): Set<string> {
  const out = new Set<string>()
  list.forEach((m, i) => {
    if (m.author !== 'user' || !m.answers_for || !m.answers?.length) return
    for (let j = i - 1; j >= Math.max(0, i - window); j--) {
      if (list[j]!.id === m.answers_for) {
        out.add(m.id)
        return
      }
    }
  })
  return out
}

/** A question's prompt above its answer: muted, two lines at most; the full text on hover, and a click
 *  (or Enter) opens it all. */
function AnswerPrompt({ text, className }: { text: string; className: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div
      className={className + (open ? ' open' : '')}
      data-testid="answer-prompt"
      title={open ? undefined : text}
      role="button"
      tabIndex={0}
      aria-expanded={open}
      onClick={() => setOpen((o) => !o)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          setOpen((o) => !o)
        }
      }}
    >
      {text}
    </div>
  )
}

/** The person's answers next to the message with the questions: each question (muted, short) over "↳"
 *  and the answer, so the bubble reads on its own (the answer alone when the question is unknown here). */
function SentAnswers({ m }: { m: V3Message }) {
  const qs = new Map((m.answers_to?.questions ?? []).map((q) => [q.key, q]))
  return (
    <div className="v-sans" data-testid="sent-answers">
      {(m.answers ?? []).map((a) => {
        const q = qs.get(a.key)
        return (
          <div key={a.key} className="v-sans-i" data-testid="sent-answer">
            {q?.prompt && <AnswerPrompt className="v-sans-p" text={q.prompt} />}
            <div className="v-sans-a">↳ {answerText(a)}</div>
          </div>
        )
      })}
    </div>
  )
}

/**
 * The person's answers where the message with the questions is not shown just above (another task, not
 * loaded, far up): each question's prompt (short) with the choice, Other or text, and the note; "↳"
 * names the message and reveals it (in its task, else in the agent's stream).
 */
function AnswerContent({ m, name, inTask, baseDir, onOpen }: { m: V3Message; name: string; inTask?: string; baseDir: string; onOpen: (a: Attachment) => void }) {
  const nav = useNav()
  const to = m.answers_to
  if (!to) {
    // The message answered is unknown here: the answers as the agent read them.
    return <MessageBody text={m.body} message={m} baseDir={baseDir} onOpen={onOpen} author="you" className="text-[13.5px]" />
  }
  const qs = new Map(to.questions.map((q) => [q.key, q]))
  const reveal = () => {
    if (inTask !== undefined && to.task_id) nav.task(to.task_id, to.message_id)
    else nav.agent(m.session_id, to.message_id)
  }
  return (
    <div className="v-ans" data-testid="answer-content">
      <button type="button" className="v-ans-to" data-testid="answer-to" title="Show the question" onClick={reveal}>
        <span aria-hidden>↳</span> <span className="v-ans-lbl">Answer to {name}{to.line ? ': “' + short(to.line, 80) + '”' : ''}</span>
      </button>
      {(m.answers ?? []).map((a) => {
        const q = qs.get(a.key)
        const choice = answerChoice(a)
        const note = a.note?.trim()
        return (
          <div key={a.key} className="v-ans-q" data-testid="answer-item">
            {q && <AnswerPrompt className="v-ans-p" text={q.prompt} />}
            {choice && <div className="v-ans-a">{choice}</div>}
            {note && <div className="v-ans-n">Note: {note}</div>}
          </div>
        )
      })}
    </div>
  )
}

/** Skips questions of m (keys): the person declines to answer them. They close at once and the agent is
 *  told they were skipped (a reply with {skipped: true} answers, each with its drafted note), so it goes on
 *  with its own judgment. Other questions' drafts stay. */
export function skipQuestions(m: V3Message, keys: string[], app: { toast: ReturnType<typeof useApp>['toast']; error: (e: unknown) => void }): Promise<void> {
  if (!keys.length) return Promise.resolve()
  const drafts = loadAnswers(m.id)
  const answers: Answer[] = keys.map((key) => ({ key, skipped: true, ...(drafts[key]?.note?.trim() ? { note: drafts[key]!.note } : {}) }))
  return v3
    .send(m.session_id, { words: '', answers_for: m.id, answers }, m.thread_id)
    .then(() => {
      const rest = { ...loadAnswers(m.id) }
      for (const k of keys) delete rest[k]
      saveAnswers(m.id, rest)
      app.toast(keys.length > 1 ? `Skipped ${keys.length}; the agent is told` : 'Skipped; the agent is told')
    })
    .catch(app.error)
}

export function QuestionBlock({ m, q, index, total, inline }: { m: V3Message; q: Question; index: number; total: number; inline?: boolean }) {
  const app = useApp()
  const { drafts, set } = useAnswerDrafts(m.id)
  const sentA = m.answer_state?.[q.key] && !answerIsEmpty(m.answer_state[q.key]) ? m.answer_state[q.key] : undefined
  const closed = m.closed?.[q.key] && !['moved_on', 'replaced'].includes(m.closed[q.key]!) ? m.closed[q.key]! : null
  return (
    <div data-testid="question" data-open={!sentA && !closed ? 'true' : 'false'}>
      <QuestionCard index={index} total={total} q={q} sent={sentA} draft={drafts[q.key]} onDraft={set} closed={closed} onSkip={() => void skipQuestions(m, [q.key], app)} inline={inline} />
    </div>
  )
}

export function ActionBlock({ m, items }: { m: V3Message; items: Question[] }) {
  const app = useApp()
  const { drafts, set } = useAnswerDrafts(m.id)
  // An action an older minbox let the person Ignore (closed "skipped") reads as skipped.
  const answers = Object.fromEntries(items.map((q) => [q.key, m.answer_state?.[q.key] ?? (m.closed?.[q.key] === 'skipped' ? { key: q.key, skipped: true } : undefined)]))
  const open = items.filter((q) => !answers[q.key]).map((q) => q.key)
  return (
    <div>
      <ActionItems items={items} answers={answers} drafts={drafts} onDraft={set} readOnly={open.length === 0} />
      {open.length > 0 && (
        <button type="button" className="v-link" data-testid="skip-actions" title="Not doing them: they close now, and the agent is told they were skipped" onClick={() => void skipQuestions(m, open, app)}>
          Skip
        </button>
      )}
    </div>
  )
}

export function statusLabel(t: Task | BoardTask): string {
  return STATUS_LABEL[t.status]
}

/** The tasks a message is about, as small links (search results). */
export function TaskLinks({ tasks }: { tasks: TaskRef[] }) {
  return (
    <>
      {tasks.map((t) => (
        <TaskChip key={t.task_id} task={t} shortN={24} />
      ))}
    </>
  )
}

