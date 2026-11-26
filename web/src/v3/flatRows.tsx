// The flat (Slack-like) message list, as the agent stream and the task view both lay it out: a date
// divider when the day changes, runs of one sender in one task (no avatar or name after the first), the
// task chip only when the task changes, and the pills under an agent message (the person's 👍 after it,
// "Task done" on the agent's last message of a task now done).
import type { TaskStatus, V3Message } from './data'
import { msgTask } from './parts'

/** Messages of one sender in one task this close together read as one run (no avatar or name). */
export const GROUP_MS = 10 * 60_000

/** A date divider's label: Today, Yesterday, else the weekday and date (with the year when not this one). */
export function dayLabel(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  if (d.toDateString() === new Date(now.getTime() - 86_400_000).toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}

/** The date as a centred pill on a line, before the first row of a day. */
export function DayDivider({ at }: { at: string }) {
  return (
    <div className="v-divider v-daydiv" data-testid="day-divider">
      <span>{dayLabel(at)}</span>
    </div>
  )
}

/** minbox's own notes and commands: they neither start nor continue a run, nor change the task chip. */
export function isNote(m: V3Message): boolean {
  return m.kind === 'command' || m.kind === 'run_result' || m.kind === 'idle_nudge' || m.kind === 'chief_result' || m.kind === 'chief_digest' || m.kind === 'prompt_update' || m.kind === ('continue' as string)
}

/**
 * Walks a conversation in order (create one per render). `day` says whether a message starts a new day
 * (show a DayDivider); `cut` ends the run of rows (anything shown between two messages: an event, a
 * divider, a delivery line); `reset` also forgets the task (a new segment); `next` places a message:
 * `group` continues the run before it, `repeat` is the same task as the message before (no chip).
 */
export function flatLayout() {
  let day = ''
  let run = ''
  let prev: { who: string; task: string; at: number } | null = null
  return {
    day(iso: string): boolean {
      const d = new Date(iso).toDateString()
      if (d === day) return false
      day = d
      run = ''
      prev = null
      return true
    },
    cut() {
      prev = null
    },
    reset() {
      run = ''
      prev = null
    },
    next(m: V3Message): { group: boolean; repeat: boolean } {
      const note = isNote(m)
      const mt = note ? undefined : msgTask(m)
      const repeat = !!mt && mt.task_id === run
      if (!note) run = mt?.task_id ?? ''
      // The sender: the person, or one agent (a task view mixes agents' streams).
      const who = m.author === 'agent' ? 'agent:' + m.session_id : m.author
      const at = new Date(m.created_at).getTime()
      const group = !note && !!prev && !!mt && prev.who === who && prev.task === mt.task_id && at - prev.at < GROUP_MS && !m.pending && !m.failed
      prev = note || !mt ? null : { who, task: mt.task_id, at }
      return { group, repeat }
    },
  }
}

/** The pills under the agent's messages of a list: `thumbs(i)` counts the person's "👍 Looks good" right
 *  after list[i] (before the agent writes again); `done(m)` is the agent's last message of a task now done. */
export function reactions(list: V3Message[], statusOf: (taskId: string) => TaskStatus | undefined) {
  const lastOfTask = new Map<string, string>()
  for (const m of list) {
    const t = m.author === 'agent' ? msgTask(m)?.task_id : undefined
    if (t) lastOfTask.set(t, m.id)
  }
  return {
    thumbs(i: number): number {
      if (list[i]?.author !== 'agent') return 0
      let n = 0
      for (let j = i + 1; j < list.length && list[j]!.author === 'user'; j++) if ((list[j]!.words ?? list[j]!.body).trim() === '👍 Looks good') n++
      return n
    },
    done(m: V3Message): boolean {
      if (m.author !== 'agent') return false
      const t = msgTask(m)?.task_id
      return !!t && lastOfTask.get(t) === m.id && statusOf(t) === 'done'
    },
  }
}
