// The Inbox's columns (docs/v3/usecases.md): every open task is in exactly one, by its status; a done
// task is in To read while its report is unread, then in Done for a day. Nothing moves by hand.
// Shared by the Inbox, the sidebar badge, the phone's tab and the tab title.
import { useSyncExternalStore } from 'react'
import type { Board, BoardTask } from './data'

export type Col = 'needs' | 'read' | 'work' | 'wait' | 'later' | 'done'
export const COLS: { id: Col; name: string; hint: string }[] = [
  { id: 'needs', name: 'NEEDS YOU', hint: 'Stopped until you answer' },
  { id: 'read', name: 'TO READ', hint: 'Finished · report not read yet' },
  { id: 'work', name: 'WORKING', hint: 'Agents on the task now' },
  { id: 'wait', name: 'WAITING ON OTHERS', hint: 'CI, another agent — not you' },
  { id: 'later', name: 'LATER', hint: 'Set aside · back when anything new happens' },
  { id: 'done', name: 'DONE', hint: 'Last 24 hours' },
]

export const DAY = 24 * 3600 * 1000

// ---- optimistic moves ----
//
// An answer sent or a report read here moves its card at once; the override lasts while the server's
// copy of the task is the one the person acted on (the next load carries the real state).
type Override = { col: Col; snap: string }
const overrides = new Map<string, Override>()
const listeners = new Set<() => void>()
let version = 0
const bump = () => {
  version++
  for (const l of listeners) l()
}

/** What changes in a task's Board copy when the person's action reaches the server. */
export function snapOf(t: BoardTask): string {
  return [t.status, t.status_at ?? '', t.answered_at ?? '', t.unread_ids?.length ?? 0, t.open_messages?.length ?? 0, t.last_activity].join('|')
}

export function moveCard(t: BoardTask, col: Col) {
  overrides.set(t.id, { col, snap: snapOf(t) })
  bump()
}

export function undoMove(id: string) {
  if (overrides.delete(id)) bump()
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
export function columnOf(t: BoardTask, now = Date.now()): Col | null {
  const c = baseColumnOf(t, now)
  return c && c !== 'done' && laterOf(t.id, t, now) ? 'later' : c
}

/** The task's column ignoring Later, or null when the Inbox does not show it (done and read more than a day ago). */
export function baseColumnOf(t: BoardTask, now = Date.now()): Col | null {
  const o = overrides.get(t.id)
  if (o) {
    if (o.snap === snapOf(t)) return o.col
    overrides.delete(t.id)
  }
  if (t.status === 'done') {
    if (t.report_message) return 'read'
    const at = Date.parse(t.done_at ?? t.updated_at)
    return now - at < DAY ? 'done' : null
  }
  // Answered: the ball is with the agent until it speaks or changes the status again.
  if (t.status === 'needs_you') return t.answered_at ? 'work' : 'needs'
  if (t.status === 'blocked') return 'wait'
  return 'work'
}

/** The tasks of each column, newest first (what just happened on top); Done by when it was done. */
export function columns(tasks: BoardTask[], now = Date.now()): Record<Col, BoardTask[]> {
  const out: Record<Col, BoardTask[]> = { needs: [], read: [], work: [], wait: [], later: [], done: [] }
  for (const t of tasks) {
    const c = columnOf(t, now)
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
