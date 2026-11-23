// The Inbox's columns (docs/v3/usecases.md): every open task is in exactly one, by its status; a done
// task is in To read while its report is unread, then in Done for a day. Nothing moves by hand.
// Shared by the Inbox, the sidebar badge, the phone's tab and the tab title.
import { useSyncExternalStore } from 'react'
import type { Board, BoardTask } from './data'

export type Col = 'needs' | 'read' | 'work' | 'wait' | 'done'
export const COLS: { id: Col; name: string; hint: string }[] = [
  { id: 'needs', name: 'NEEDS YOU', hint: 'Stopped until you answer' },
  { id: 'read', name: 'TO READ', hint: 'Finished · report not read yet' },
  { id: 'work', name: 'WORKING', hint: 'Agents on the task now' },
  { id: 'wait', name: 'WAITING ON OTHERS', hint: 'CI, another agent — not you' },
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

/** The task's column, or null when the Inbox does not show it (done and read more than a day ago). */
export function columnOf(t: BoardTask, now = Date.now()): Col | null {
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
  const out: Record<Col, BoardTask[]> = { needs: [], read: [], work: [], wait: [], done: [] }
  for (const t of tasks) {
    const c = columnOf(t, now)
    if (c) out[c].push(t)
  }
  const by = (f: (t: BoardTask) => string | null | undefined) => (a: BoardTask, z: BoardTask) => ((f(a) ?? '') < (f(z) ?? '') ? 1 : -1)
  out.needs.sort(by((t) => t.status_at ?? t.last_activity))
  out.read.sort(by((t) => t.done_at ?? t.last_activity))
  out.work.sort(by((t) => t.last_activity))
  out.wait.sort(by((t) => t.last_activity))
  out.done.sort(by((t) => t.done_at ?? t.updated_at))
  return out
}

/** What the badge, the phone's tab and the tab title count: Needs you plus unread To read (every project). */
export function attentionCounts(board: Board | null): { needs: number; read: number } {
  if (!board) return { needs: 0, read: 0 }
  let needs = 0
  let read = 0
  for (const t of board.tasks) {
    const c = columnOf(t)
    if (c === 'needs') needs++
    else if (c === 'read') read++
  }
  return { needs, read }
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
