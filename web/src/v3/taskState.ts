// A task's state (docs/v3/usecases.md): every open task is in exactly one, by its status; a done task is
// To read while its report is unread, then Done (this week; older ones are found with Search). Nothing
// moves by hand but Later. Shared by the sidebar's list (SidebarTree.tsx: Agent and Status views), its
// summary, the phone's Home tab, the tab title and favicon, and an agent's tasks list: the one rule for
// "done today / this week" (isDoneIn) and for a quiet working task (isQuiet).
import { useSyncExternalStore } from 'react'
import { isTaskRead, type Board, type BoardTask } from './data'
import { countNeedsYou, type NeedsYou } from './needsYou'

export type Col = 'needs' | 'read' | 'work' | 'wait' | 'later' | 'done'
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

// ---- quiet: a working task nothing happened on for a day ----

/** How long a read working task has to be still (no message, no status change) to count as quiet. */
export const QUIET_MS = DAY

/**
 * A quiet task: working (not needs you, not blocked, not done), no open blocking request, read, and its
 * last activity (its newest message or status change: last_activity) more than QUIET_MS ago. An agent's
 * tasks list folds these below its open ones. Derived on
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

export function useTaskStateOverrides(): number {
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
// The person sets a task aside (a task's menu: TaskMenu.tsx; the server keeps it: POST /api/v3/later); it
// comes back by itself when something new happens on it, or when the time it was set aside until passes.
// Here it moves at once (an optimistic copy of what was sent), until the server's copy says the same or changes.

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

/** The task's column ignoring Later, or null when no list shows it (done and read, outside the Done scope). */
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

/** The tasks of each column, newest first (what just happened on top); Done by when it was done.
 *  place: a column of the caller's for a task instead of its own (the sidebar's rows kept where they were). */
export function columns(tasks: BoardTask[], now = Date.now(), scope: DoneScope = 'today', place?: (t: BoardTask) => Col | undefined): Record<Col, BoardTask[]> {
  const out: Record<Col, BoardTask[]> = { needs: [], read: [], work: [], wait: [], later: [], done: [] }
  for (const t of tasks) {
    const c = place?.(t) ?? columnOf(t, now, scope)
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

/** Needs you, in its one unit (needsYou.ts: each open request, plus each task set to Needs you with
 *  none), in all, per agent and per task. owner: the agent a task shows under (the sidebar's
 *  taskOwner); without it, the agent that spoke on it last. Later counts nowhere. */
export function needsYouOf(board: Board | null, owner?: (t: BoardTask) => string | null) {
  const now = Date.now()
  const tasks = (board?.tasks ?? []).map((t) => ({ id: t.id, col: columnOf(t, now), owner: owner ? owner(t) : t.last_agent || null }))
  const requests = (board?.requests ?? [])
    .filter((r) => r.status === 'open')
    .map((r) => ({ id: r.id, task_id: r.task_id, session_id: r.session_id, kind: r.kind, later: !!laterOf(r.id, r, now) }))
  return countNeedsYou(tasks, requests)
}

/** What the sidebar's summary, the phone's Now tab and the tab title count (every project): needs (the
 *  decisions waiting on the person: needsYouOf) and read (unread To read). */
export function attentionCounts(board: Board | null): { needs: number; read: number; needsYou: NeedsYou } {
  const needsYou = needsYouOf(board).all
  let read = 0
  for (const t of board?.tasks ?? []) if (columnOf(t) === 'read') read++
  return { needs: needsYou.total, read, needsYou }
}
