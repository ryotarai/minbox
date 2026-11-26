// The Inbox's columns (docs/v3/usecases.md): every open task is in exactly one, by its status; a done
// task is in To read while its report is unread, then in Done (today, or this week: the Done group's
// scope; older ones are found with Search). Nothing moves by hand.
// Shared by the Inbox, the sidebar badge, the phone's tab, the tab title and an agent's tasks list: the
// one rule for "done today / this week" (isDoneIn) and for a quiet working task (isQuiet).
import { useSyncExternalStore } from 'react'
import { isTaskRead, type Board, type BoardTask } from './data'

export type Col = 'needs' | 'read' | 'work' | 'wait' | 'later' | 'done'
export const COLS: { id: Col; name: string; hint: string }[] = [
  { id: 'needs', name: 'NEEDS YOU', hint: 'Stopped until you answer' },
  { id: 'read', name: 'TO READ', hint: 'Finished · report not read yet' },
  { id: 'work', name: 'WORKING', hint: 'Agents on the task now' },
  { id: 'wait', name: 'WAITING ON OTHERS', hint: 'CI, another agent — not you' },
  { id: 'later', name: 'LATER', hint: 'Set aside · back when anything new happens' },
  { id: 'done', name: 'DONE', hint: 'Finished' },
]

export const DAY = 24 * 3600 * 1000

// ---- done: today or this week (the server lists a week of done tasks) ----

/** The Done group's scope: done since the start of today (local time), or in the last 7 days. */
export type DoneScope = 'today' | 'week'
export const WEEK = 7 * DAY

/** When a done task counts as done in the scope: from then on. */
export function doneSince(scope: DoneScope, now = Date.now()): number {
  if (scope === 'week') return now - WEEK
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** When the task was done (its done_at, else its last update). */
export const doneAt = (t: Pick<BoardTask, 'done_at' | 'updated_at'>) => Date.parse(t.done_at ?? t.updated_at)

/** A done task finished in the scope (today, or this week). */
export function isDoneIn(t: Pick<BoardTask, 'status' | 'done_at' | 'updated_at'>, scope: DoneScope, now = Date.now()): boolean {
  return t.status === 'done' && doneAt(t) >= doneSince(scope, now)
}

const SCOPE_KEY = 'minbox:inbox-done-scope'
const scopeListeners = new Set<() => void>()
/** The Done group's scope as picked (kept in this browser; Today by default). */
export function readDoneScope(): DoneScope {
  try {
    return localStorage.getItem(SCOPE_KEY) === 'week' ? 'week' : 'today'
  } catch {
    return 'today'
  }
}
let scopeNow: DoneScope = readDoneScope()
export function setDoneScope(s: DoneScope) {
  scopeNow = s
  try {
    if (s === 'week') localStorage.setItem(SCOPE_KEY, 'week')
    else localStorage.removeItem(SCOPE_KEY)
  } catch {
    /* storage off: this page only */
  }
  scopeListeners.forEach((l) => l())
}
export function useDoneScope(): DoneScope {
  return useSyncExternalStore(
    (l) => {
      scopeListeners.add(l)
      return () => scopeListeners.delete(l)
    },
    () => scopeNow,
  )
}

// ---- quiet: a working task nothing happened on for a day ----

/** How long a read working task has to be still (no message, no status change) to count as quiet. */
export const QUIET_MS = DAY

/**
 * A quiet task: working (not needs you, not blocked, not done), no open blocking request, read, and its
 * last activity (its newest message or status change: last_activity) more than QUIET_MS ago. The Inbox
 * folds these inside WORKING ("Quiet for 24h+"), an agent's tasks list below its open ones. Derived on
 * each render, so an unread message or new activity brings it back.
 */
export function isQuiet(t: BoardTask, now = Date.now()): boolean {
  if (t.status !== 'working' || (t.blocking_requests ?? 0) > 0 || !isTaskRead(t)) return false
  const at = Date.parse(t.last_activity)
  return Number.isFinite(at) && now - at >= QUIET_MS
}

// ---- optimistic moves (Later, below): what reads them re-renders when one changes ----
const listeners = new Set<() => void>()
let version = 0
const bump = () => {
  version++
  for (const l of listeners) l()
}

export function useInboxOverrides(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
  )
}

// ---- Later ----
//
// The person sets a card aside (the server keeps it: POST /api/v3/later); it comes back by itself when
// something new happens on its task, or when the time it was set aside until passes. Here a card moves
// at once (an optimistic copy of what was sent), until the server's copy says the same or changes.

/** What the server says about an item: when it was set aside and until when (absent: not in Later). */
export type LaterOf = { later_at?: string | null; later_until?: string | null }
type LaterOverride = { at: string | null; until: string | null; snap: string }
const laterOverrides = new Map<string, LaterOverride>()
const laterSnap = (x: LaterOf) => (x.later_at ?? '') + '|' + (x.later_until ?? '')

/** When the item was set aside, or null when it is not in Later (its time passed: not either). */
export function laterOf(id: string, x: LaterOf, now = Date.now()): { at: string; until: string | null } | null {
  let at = x.later_at ?? null
  let until = x.later_until ?? null
  const o = laterOverrides.get(id)
  if (o) {
    if (o.snap === laterSnap(x)) {
      at = o.at
      until = o.until
    } else laterOverrides.delete(id)
  }
  if (!at || (until && Date.parse(until) <= now)) return null
  return { at, until }
}

/** Shows the item in Later (at: now) or back in its column (null) until the server's copy changes. */
export function setLaterLocal(id: string, x: LaterOf, at: string | null, until: string | null = null) {
  laterOverrides.set(id, { at, until, snap: laterSnap(x) })
  bump()
}

/** The column the task has outside Later. */
export function columnOf(t: BoardTask, now = Date.now(), scope: DoneScope = 'week'): Col | null {
  const c = baseColumnOf(t, now, scope)
  return c && c !== 'done' && laterOf(t.id, t, now) ? 'later' : c
}

/** The task's column ignoring Later, or null when the Inbox does not show it (done and read, outside
 *  the Done scope). */
export function baseColumnOf(t: BoardTask, now = Date.now(), scope: DoneScope = 'week'): Col | null {
  if (t.status === 'done') {
    if (t.report_message) return 'read'
    return isDoneIn(t, scope, now) ? 'done' : null
  }
  // Answered: the ball is with the agent until it speaks or changes the status again.
  if (t.status === 'needs_you') return t.answered_at ? 'work' : 'needs'
  if (t.status === 'blocked') return 'wait'
  return 'work'
}

/** The tasks of each column, newest first (what just happened on top); Done by when it was done. */
export function columns(tasks: BoardTask[], now = Date.now(), scope: DoneScope = 'today'): Record<Col, BoardTask[]> {
  const out: Record<Col, BoardTask[]> = { needs: [], read: [], work: [], wait: [], later: [], done: [] }
  for (const t of tasks) {
    const c = columnOf(t, now, scope)
    if (c) out[c].push(t)
  }
  const by = (f: (t: BoardTask) => string | null | undefined) => (a: BoardTask, z: BoardTask) => ((f(a) ?? '') < (f(z) ?? '') ? 1 : -1)
  out.needs.sort(by((t) => t.status_at ?? t.last_activity))
  out.read.sort(by((t) => t.done_at ?? t.last_activity))
  out.work.sort(by((t) => t.last_activity))
  out.wait.sort(by((t) => t.last_activity))
  out.later.sort(by((t) => laterOf(t.id, t, now)?.at))
  out.done.sort(by((t) => t.done_at ?? t.updated_at))
  return out
}

/** What the badge, the phone's tab and the tab title count: Needs you plus unread To read (every project);
 *  requests: the open requests not in Later (the sidebar's request badge). Later counts nowhere. */
export function attentionCounts(board: Board | null): { needs: number; read: number; requests: number } {
  if (!board) return { needs: 0, read: 0, requests: 0 }
  const requests = (board.requests ?? []).filter((r) => !laterOf(r.id, r)).length
  let needs = 0
  let read = 0
  // A task in Needs you for its blocking requests only, all of them in Later, is in Later too.
  const asking = new Map<string, boolean>()
  for (const r of board.requests ?? []) {
    if (r.status !== 'open' || !r.blocking) continue
    asking.set(r.task_id, (asking.get(r.task_id) ?? false) || !laterOf(r.id, r))
  }
  for (const t of board.tasks) {
    const c = columnOf(t)
    if (c === 'needs' && asking.get(t.id) === false) continue
    if (c === 'needs') needs++
    else if (c === 'read') read++
  }
  return { needs, read, requests }
}

// ---- cleared today ----
//
// Questions and reports that left the Inbox without the person acting on them here (the agent replaced
// a question, the task finished or left needs you, a report was read in the stream): listed with why,
// for today only (kept in this browser).

export type Cleared = { id: string; task: string; why: string; what: string; sub: string; project: string; at: string }
const CLEARED_KEY = 'minbox:inbox-cleared'

function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

export function loadCleared(): Cleared[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLEARED_KEY) ?? 'null') as { day: string; items: Cleared[] } | null
    return v && v.day === today() ? v.items : []
  } catch {
    return []
  }
}

export function saveCleared(items: Cleared[]) {
  try {
    localStorage.setItem(CLEARED_KEY, JSON.stringify({ day: today(), items: items.slice(0, 50) }))
  } catch {
    /* storage off: this page only */
  }
}

/** A card as last seen: its column and the open asks on it (prompts by key). */
export type Seen = { col: Col; title: string; project: string; agent: string; asks: Record<string, string> }

export function asksOf(t: BoardTask): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of t.open_messages ?? []) {
    for (const q of m.questions ?? []) {
      const a = m.answer_state?.[q.key]
      if ((a && (a.selected?.length || a.other || a.text || a.skipped)) || (m.closed?.[q.key] && !['moved_on', 'replaced'].includes(m.closed[q.key]!))) continue
      out[m.id + ':' + q.key] = q.prompt
    }
    for (const c of m.run_commands ?? []) if (c.state === 'pending') out[m.id + ':' + c.id] = 'Command: ' + (c.description || c.command)
  }
  return out
}

/** Why a card left Needs you or To read (or an ask left its card) without the person acting here. */
export function clearedReasons(prev: Seen, t: BoardTask | undefined, col: Col | null): { why: string; what: string; sub: string }[] {
  const asks = Object.values(prev.asks)
  const first = asks[0] ? `“${asks[0]}”${asks.length > 1 ? ` (+${asks.length - 1})` : ''}` : 'Needs you'
  if (prev.col === 'read' && col !== 'read') {
    return [{ why: t ? 'Read in the stream' : 'Task removed', what: `Report on “${prev.title}”`, sub: `${prev.agent}: the card moved to ${t ? 'Done' : 'nowhere'}` }]
  }
  if (prev.col !== 'needs') return []
  if (!t) return [{ why: 'Task removed', what: first, sub: `“${prev.title}” is gone` }]
  if (col === 'needs') {
    // Still needs you: asks that are gone were replaced or withdrawn by a newer message.
    const now = asksOf(t)
    const gone = Object.entries(prev.asks).filter(([k]) => !(k in now))
    const answered = t.answered_at
    if (!gone.length || answered) return []
    return gone.map(([, p]) => ({ why: 'Replaced by a newer question', what: `“${p}”`, sub: `${prev.agent} asked again in “${prev.title}”; the card stayed in Needs you` }))
  }
  if (t.answered_at) return [{ why: 'Answered in the stream', what: first, sub: `“${prev.title}” moved to Working` }]
  if (col === 'read' || col === 'done') return [{ why: 'Task finished without your answer', what: first, sub: `${prev.agent} finished “${prev.title}”; the card moved to ${col === 'read' ? 'To read' : 'Done'}` }]
  if (col === 'wait') return [{ why: 'The agent now waits on something else', what: first, sub: `“${prev.title}” moved to Waiting on others` }]
  return [{ why: 'Withdrawn by the agent', what: first, sub: `${prev.agent} set “${prev.title}” back to working` }]
}
