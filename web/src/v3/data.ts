// minbox v3 data: the Board, a task's view, an agent's stream (docs/v3/api.md), and the hooks that
// keep them live (the server's tasks / thread events arrive as window "minbox:v3" events).
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { call, type Answer, type Message, type Question, type ReplyRequest, type RunCommand, type SuggestResult } from '../api'
import type { StreamTaskEvent } from './StreamEvents'
import type { Request } from './requestData'

export type TaskStatus = 'working' | 'needs_you' | 'blocked' | 'done'
export const STATUS_LABEL: Record<TaskStatus, string> = { working: 'Working', needs_you: 'Needs you', blocked: 'Blocked', done: 'Done' }

export type Step = { text: string; done: boolean; steps?: Step[] }
/** A task a message is about; source: how that link was made (by the agent, a rule, or the person). */
export type TaskRef = { task_id: string; title: string; status: TaskStatus; source: 'agent' | 'auto' | 'person' }
export type TaskAgent = { session_id: string; role: 'assigned' | 'involved'; since: string }
export type AutoRun = { state: '' | 'running' | 'paused' | 'stopped'; session_id?: string; max_turns?: number; turns?: number; until?: string; reason?: AutoReason | string; reason_text?: string; last_at?: string }
/** Why a goal's run paused or stopped (see store.AutoReason*). */
export type AutoReason = 'met' | 'by_you' | 'by_agent' | 'agent_gone' | 'turn_limit' | 'time_limit' | 'too_fast' | 'no_progress'
export type TaskLink = { kind: string; label: string; url: string; state?: string }

export type Task = {
  id: string
  project_id: string
  title: string
  summary: string
  detail: string
  status: TaskStatus
  steps: Step[]
  report: string
  links: TaskLink[]
  created_by: string
  created_at: string
  updated_at: string
  done_at: string | null
  manual_status: string
  agents: TaskAgent[]
  kind: '' | 'goal'
  parent_id: string
  criteria: Step[]
  auto: AutoRun
  /** Who named it last: 'person' (the agent's renames are then not applied), 'agent', or '' (older). */
  title_by?: '' | 'person' | 'agent'
  /** needs_you: what the agent needs from the person; blocked: what it waits on ('' when not said). */
  reason?: string
  /** When the status last changed (null for older tasks). */
  status_at?: string | null
}

export type BoardTask = Task & {
  open_questions: number
  unread: number
  message_count: number
  last_activity: string
  last_agent: string
  criteria_done: number
  task_ids?: string[]
  /** The start of the newest agent message about it. */
  last_line: string
  /** needs_you: its agent messages whose questions, actions or commands still wait on the person (oldest first). */
  open_messages?: V3Message[]
  /** done with an unread agent message: its newest agent message (the report), and its unread messages. */
  report_message?: V3Message
  unread_ids?: string[]
  /** The person answered last (nothing from the agent and no status change since). */
  answered_at?: string
  /** Its open requests, and how many of them block (they make it needs you). */
  requests?: number
  blocking_requests?: number
  /** Later: when the person set it aside, and until when (absent: not in Later). */
  later_at?: string | null
  later_until?: string | null
}

export type V3Message = Message & {
  session_id: string
  /** The tasks this message is about. */
  tasks: TaskRef[]
  segment?: { id: string; subject: string }
  open: number
  decision?: 'existing' | 'created' | 'none' | 'moved'
  decision_task?: string
  turn_of?: string[]
  /** Task view: untagged messages of its stream since the previous tagged one there. */
  gap?: number
  /** Optimistic: shown before the server has it. */
  pending?: boolean
  /** Optimistic: the send failed (the bubble offers Retry). */
  failed?: boolean
  /** The person's answers: the agent message they answer (its task, its start) and the questions answered. */
  answers_to?: AnswersTo
  /** An agent message: the requests it made, in any state (the history's short line). */
  requests?: Request[]
}

export type AnswersTo = { message_id: string; task_id?: string; line?: string; questions: Question[] }

export type TaskEvent = { id: string; task_id: string; at: string; kind: string; text: string; session_id?: string; message_id?: string }

/** The Board: tasks and goals; per agent, its unread messages and its open tasks set to needs you. */
export type Board = { tasks: BoardTask[]; agents: Record<string, { unread: number; needs_you: number; requests?: number }>; requests?: Request[] }
export type TaskDetail = { task: BoardTask; messages: V3Message[]; events: TaskEvent[]; tasks: BoardTask[]; goal: Task | null; requests?: Request[] }
export type Stream = { messages: V3Message[]; has_more: boolean; tasks: Task[]; stream_thread_id: string; task_events?: StreamTaskEvent[]; requests?: Request[] }
export type SearchResult = { tasks: Task[]; messages: { id: string; session_id: string; thread_id: string; author: 'agent' | 'user'; text: string; created_at: string; tasks: TaskRef[] }[] }

/** task_id: the one task the message is about (a message belongs to exactly one task). */
export type SendRequest = ReplyRequest & { task_id?: string }

/** POST /api/v3/route: where a new message goes (internal/server/route.go). */
export type RouteResult = {
  session_id: string
  confidence: number
  reason: string
  /** mention (@agent) · task (a task id in the text) · llm (the helper model, from the agents' profiles) · only (the only agent) · fallback (no helper answer: a guess from the words, else the most recently active agent) · none (no agent at all: the person chooses). confidence under 0.5 shows as a best guess */
  source: string
}

const q = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v)
  const s = p.toString()
  return s ? '?' + s : ''
}

export const v3 = {
  board: (project: string) => call<Board>('GET', '/api/v3/board' + q({ project })),
  task: (id: string) => call<TaskDetail>('GET', `/api/v3/tasks/${id}`),
  /** The reply help of a task's view: questions for the task's latest agent message. */
  taskSuggestions: (id: string) => call<SuggestResult>('GET', `/api/v3/tasks/${id}/suggestions`),
  patchTask: (id: string, body: Partial<Pick<Task, 'title' | 'status' | 'summary' | 'steps' | 'criteria' | 'parent_id' | 'kind'>>) => call<Task>('PATCH', `/api/v3/tasks/${id}`, body),
  /** A task, or a goal (kind "goal": its criteria, its agent, and its run started at once with autonomous). */
  createTask: (body: { project_id?: string; title: string; kind?: '' | 'goal'; criteria?: Step[]; session_id?: string; autonomous?: boolean; max_turns?: number; message_ids?: string[] }) =>
    call<Task>('POST', '/api/v3/tasks', body),
  auto: (id: string, action: 'start' | 'pause' | 'stop', session_id?: string) => call<Task>('POST', `/api/v3/tasks/${id}/auto`, { action, session_id }),
  stream: (session: string, opts: { before?: string; after?: string; limit?: number } = {}) =>
    call<Stream>('GET', `/api/v3/sessions/${session}/stream` + q({ before: opts.before, after: opts.after, limit: opts.limit ? String(opts.limit) : undefined })),
  send: (session: string, req: SendRequest, thread?: string) => call<Message>('POST', `/api/v3/sessions/${session}/messages` + q({ thread }), req),
  newMessage: (req: SendRequest & { to: string; project_id: string; agent?: string; name?: string }) => call<Message>('POST', '/api/v3/new', req),
  /** The agent a new message's text is for; session_id '' when minbox is not sure. */
  route: (text: string, signal?: AbortSignal) => call<RouteResult>('POST', '/api/v3/route', { text }, signal),
  /** The message moves to the task (it leaves the one it was in: a message belongs to exactly one task). */
  setTask: (msg: string, task_id: string) => call<{ ok: boolean; from: string }>('PUT', `/api/v3/messages/${msg}/task`, { task_id }),
  /** An agent reply and the person's messages it answered move to another task (or a new one). */
  move: (msg: string, body: { to?: string; title?: string }) => call<{ ok: boolean; task_id: string; removed_task: string }>('POST', `/api/v3/messages/${msg}/move`, body),
  /** Where a message is (its agent), and a request (its task, agent and message): ids only. 404: none such. */
  locateMessage: (id: string) => call<{ message_id: string; session_id: string }>('GET', `/api/v3/messages/${encodeURIComponent(id)}/locate`),
  locateRequest: (id: string) => call<{ request_id: string; task_id: string; session_id: string; message_id: string; status: string }>('GET', `/api/v3/requests/${encodeURIComponent(id)}/locate`),
  /** The words shown for linked ids: a task's or a request's title, an agent's name (unknown ids left out). */
  refLabels: (ids: string[]) => call<{ labels: Record<string, string> }>('GET', `/api/v3/refs/labels?ids=${encodeURIComponent(ids.join(','))}`),
  read: (ids: string[]) => call<{ marked: number }>('POST', '/api/v3/read', { message_ids: ids }),
  unread: (ids: string[]) => call<{ marked: number }>('POST', '/api/v3/unread', { message_ids: ids }),
  /** Later: set a task or a request aside (until: when it comes back by itself), or bring it back. */
  later: (kind: 'task' | 'request', id: string, until?: string) => call<unknown>('POST', '/api/v3/later', { kind, id, until }),
  unlater: (id: string) => call<{ cleared: boolean }>('DELETE', `/api/v3/later/${encodeURIComponent(id)}`),
  /** Allow or deny commands an agent message asks to run, by id (a paired browser only). */
  decideCommands: (msg: string, body: { allow?: string[]; deny?: string[] }) => call<{ run_commands: RunCommand[] }>('POST', `/api/v3/messages/${msg}/commands`, body),
  stopCommand: (msg: string, cmd: string) =>
    call<{ result: string; changed: boolean; run_commands: RunCommand[] }>('POST', `/api/v3/messages/${msg}/commands/${cmd}/stop`),
  search: (qs: string, project: string) => call<SearchResult>('GET', '/api/v3/search' + q({ q: qs, project })),
}

/** Every project's tasks (/api/v3/board: the sidebar's list, the agents' task lists, the badges), live: again on
 *  v3 events and every 30 s while the page is visible. */
export function useBoard(): [Board | null, () => void, (f: (b: Board | null) => Board | null) => void] {
  const [board, setBoard] = useState<Board | null>(null)
  const load = useCallback(() => {
    v3.board('').then(setBoard).catch(() => {})
  }, [])
  useEffect(() => {
    load()
    const iv = setInterval(() => document.visibilityState === 'visible' && load(), 30000)
    return () => clearInterval(iv)
  }, [load])
  useV3Events(load)
  return [board, load, setBoard]
}

/** Calls f when anything the v3 views show may have changed (debounced). */
export function useV3Events(f: () => void) {
  const ref = useRef(f)
  ref.current = f
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    const on = () => {
      if (t) clearTimeout(t)
      t = setTimeout(() => ref.current(), 120)
    }
    window.addEventListener('minbox:v3', on)
    return () => {
      window.removeEventListener('minbox:v3', on)
      if (t) clearTimeout(t)
    }
  }, [])
}

/** Loads with fetcher, again on v3 events and when key changes. */
export function useLive<T>(key: string | null, fetcher: () => Promise<T>): [T | null, () => void, (f: (v: T | null) => T | null) => void] {
  const [data, setData] = useState<T | null>(null)
  const seq = useRef(0)
  const keyRef = useRef(key)
  const load = useCallback(() => {
    if (keyRef.current === null) return
    const n = ++seq.current
    fetcher()
      .then((v) => {
        if (n === seq.current) setData(v)
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useEffect(() => {
    keyRef.current = key
    setData(null)
    load()
  }, [key, load])
  useV3Events(load)
  return [data, load, setData]
}

/** Where a view needs the person turned to it before it reads (Chief's floating panel: it comes back
 *  open after a reload and sits beside whatever the person does). */
export const READ_ON_ENGAGE = 'data-read-on-engage'

/** How long a message stays on screen before it counts as read (a scroll past does not). */
const READ_DWELL_MS = 400

/** Whether a message's row is on screen in its scroller: at least half of it shows, or (a tall one)
 *  it fills at least half of the scroller. */
function onScreen(row: DOMRect, box: DOMRect): boolean {
  const seen = Math.min(row.bottom, box.bottom) - Math.max(row.top, box.top)
  return seen > 0 && seen >= Math.min(row.height, box.height) / 2
}

/** The person is looking at this page: shown (not another tab, not minimized) and focused (not a
 *  window left open on another screen while they work elsewhere). */
const pageLooked = () => document.visibilityState !== 'hidden' && document.hasFocus()

/**
 * The read rule (docs/v3/usecases.md UC12): an agent message becomes read only once the person sees it,
 * that is when all of these hold for READ_DWELL_MS:
 * - its view is the one shown (`active`: the agent's stream, not while a task shows in its place);
 * - the page is visible and focused (a background tab, a minimized window, or a window left open on
 *   another screen reads nothing; what came meanwhile is read once the person is back on it);
 * - its row is on screen in the view's scroller (`box`), as onScreen says; one the view draws no row
 *   for goes with the view;
 * - in a view marked READ_ON_ENGAGE (Chief's floating panel), the pointer is over it or the focus in it.
 * Nothing else reads: hovering a row, a hover card, Catch up, the Actions pane, answering a request,
 * the phone's Now and dock, a fetch. Each message is sent once.
 */
export function useMarkRead(messages: V3Message[] | undefined, box: RefObject<HTMLElement | null>, active = true) {
  const sent = useRef(new Set<string>())
  const live = useRef({ messages, active })
  live.current = { messages, active }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const check = useCallback(() => {
    const { messages, active } = live.current
    const el = box.current
    if (!active || !messages || !el || !pageLooked()) return
    const engage = el.closest(`[${READ_ON_ENGAGE}]`)
    if (engage && !engage.contains(document.activeElement) && !engage.matches(':hover')) return
    const b = el.getBoundingClientRect()
    if (b.height <= 0) return
    const ids: string[] = []
    for (const m of messages) {
      if (m.author !== 'agent' || m.read_at || m.pending || sent.current.has(m.id)) continue
      const r = el.querySelector(`[data-message-id="${CSS.escape(m.id)}"]`)?.getBoundingClientRect()
      if (!r || r.height === 0 || onScreen(r, b)) ids.push(m.id)
    }
    if (ids.length === 0) return
    ids.forEach((id) => sent.current.add(id))
    void v3.read(ids).catch(() => ids.forEach((id) => sent.current.delete(id)))
  }, [box])
  // Checked once things have stayed still for the dwell: after the messages change, a scroll, the page
  // shown or focused again, the pointer or the focus moving.
  const later = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      check()
    }, READ_DWELL_MS)
  }, [check])
  useEffect(() => later(), [messages, active, later])
  useEffect(() => {
    const opts = { capture: true, passive: true }
    document.addEventListener('scroll', later, opts)
    document.addEventListener('visibilitychange', later)
    document.addEventListener('focusin', later)
    document.addEventListener('pointerover', later, opts)
    window.addEventListener('focus', later)
    window.addEventListener('resize', later)
    return () => {
      document.removeEventListener('scroll', later, opts)
      document.removeEventListener('visibilitychange', later)
      document.removeEventListener('focusin', later)
      document.removeEventListener('pointerover', later, opts)
      window.removeEventListener('focus', later)
      window.removeEventListener('resize', later)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [later])
}

/** A task is read once the person has seen its agent messages: none about it is unread. */
export const isTaskRead = (t: { unread?: number }) => (t.unread ?? 0) === 0

/** A task title's class: bold while an agent message about it is unread (as in a mail inbox),
 *  slightly dimmer text once read (`.is-read`, any list of tasks can use it). */
export const unreadCls = (t: { unread?: number }) => (isTaskRead(t) ? ' is-read' : ' v-unr-t')

/** The answer's choice, Other text or free text ("Skipped"), without its note. */
export function answerChoice(a: Answer): string {
  if (a.skipped) return 'Skipped'
  return [...(a.selected ?? []), a.other, a.text].filter((x) => x && String(x).trim()).join(', ')
}

/** The answer on one line: its choice and its note (an answer may be a note alone). */
export function answerText(a: Answer): string {
  const note = a.note?.trim() ?? ''
  return [answerChoice(a), note && 'Note: ' + note].filter(Boolean).join(' — ')
}

/** Leaf steps (a parent with sub-steps counts by them). */
export function leaves(steps: Step[]): Step[] {
  const out: Step[] = []
  for (const s of steps) {
    if (s.steps?.length) out.push(...s.steps)
    else out.push(s)
  }
  return out
}

export function currentStep(steps: Step[]): Step | undefined {
  return leaves(steps).find((s) => !s.done)
}

/** Markdown as plain text on one line (for a subtitle): question/action blocks, code fences and tables
 *  out; heading, list and quote markers, emphasis and link targets stripped. */
export function plainText(md: string): string {
  const out: string[] = []
  let block = false
  let fence = false
  for (const raw of md.split('\n')) {
    const l = raw.trim()
    if (l.startsWith('```')) {
      fence = !fence
      continue
    }
    if (fence) continue
    if (l.startsWith(':::')) {
      block = l !== ':::' && !block
      continue
    }
    if (block || !l || l.startsWith('|') || /^(-{3,}|\*{3,}|_{3,})$/.test(l)) continue
    const t = l
      .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)+/, '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|~~|`)/g, '')
      .trim()
    if (t) out.push(t)
  }
  return out.join(' ').replace(/\s+/g, ' ').trim()
}

export type Standing = { text: string; from: 'summary' | 'report' | 'message' | 'step' }

/** Where a task stands, as its subtitle (the agent's Tasks list and the Board say the same): the
 *  summary the agent keeps, else its latest report, else the agent's latest line about it, else the
 *  step it is on (open tasks only). Null when there is nothing to say. */
export function standing(t: Pick<Task, 'summary' | 'report' | 'steps' | 'status' | 'kind'> & { last_line?: string }): Standing | null {
  const cap = (s: string) => (s.length > 280 ? s.slice(0, 279) + '…' : s)
  const summary = plainText(t.summary ?? '')
  if (summary) return { text: cap(summary), from: 'summary' }
  const report = plainText(t.report ?? '')
  if (report) return { text: cap(report), from: 'report' }
  const line = plainText(t.last_line ?? '')
  if (line) return { text: cap(line), from: 'message' }
  const cur = t.kind === 'goal' || t.status === 'done' ? undefined : currentStep(t.steps ?? [])
  if (cur) return { text: cap(cur.text), from: 'step' }
  return null
}

/** Colors of task chips: stable per task id. */
export function tagColor(id: string): string {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return `var(--t${h % 6})`
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return ''
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

export function hhmm(iso: string): string {
  const d = new Date(iso)
  return d.toTimeString().slice(0, 5)
}

export const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** The text of a message as shown: the person's own words, else the body. */
export function textOf(m: Message): string {
  if (m.author === 'user') return m.words || (m.answers?.length ? '' : m.body)
  return m.body
}

/** One line for lists and timelines: question blocks become their prompts, answers their choices. */
export function lineOf(m: Message): string {
  if (m.author === 'user') {
    const w = (m.words ?? '').trim()
    if (w) return w.replace(/\s+/g, ' ')
    if (m.answers?.length) return 'answered ' + m.answers.map(answerText).join('; ')
    return m.body.replace(/\s+/g, ' ')
  }
  const prose = m.body.replace(/:::(question|question-multi|question-text|actions)[^\n]*\n([^\n]*)[\s\S]*?\n:::/g, (_x, _k, first) => '[? ' + first.trim() + ']')
  return prose.replace(/\s+/g, ' ').trim()
}
