// The agent stream's task lines: between the messages, in time order, the tasks this agent is on
// being created, changing status (or reopened) and renamed. Small and secondary, like the hand-off
// lines of a task's view; the title opens the task. Step and criterion ticks are not shown: the
// checklist has them, and a line for each would bury the conversation.
import { hhmm, short, tagColor, type TaskStatus } from './data'
import { useNav } from './parts'
import { IconCheck, IconGoal, IconPencil, IconPlus } from '../components/icons'
import { useContextMenu } from '../components/ContextMenu'
import { TaskMenu } from './TaskMenu'

export type StreamTaskEvent = {
  id: string
  task_id: string
  at: string
  kind: 'created' | 'status' | 'title'
  title: string
  task_kind?: string
  status?: TaskStatus
  reopened?: boolean
  by_you?: boolean
  old_title?: string
  new_title?: string
}

const WORD: Record<TaskStatus, string> = { working: 'working', needs_you: 'needs you', blocked: 'blocked', done: 'done' }
const DOT: Record<TaskStatus, string> = { working: 'var(--mb-work)', needs_you: 'var(--mb-wait)', blocked: 'var(--mb-danger)', done: 'var(--mb-faint)' }

/** The events shown before each message (by id), and the ones after the last. An event in the same
 *  millisecond as a message goes before an agent's message (it changed the task, then said so) and
 *  after the person's (a change the person made with it). */
export function groupTaskEvents(messages: { id: string; created_at: string; author: string }[], events: StreamTaskEvent[]) {
  const before = new Map<string, StreamTaskEvent[]>()
  const tail: StreamTaskEvent[] = []
  for (const ev of events) {
    const t = Date.parse(ev.at)
    const m = messages.find((x) => {
      const mt = Date.parse(x.created_at)
      return mt > t || (mt === t && x.author === 'agent')
    })
    if (m) before.set(m.id, [...(before.get(m.id) ?? []), ev])
    else tail.push(ev)
  }
  return { before, tail }
}

export function StreamTaskEventLine({ ev }: { ev: StreamTaskEvent }) {
  const nav = useNav()
  const goal = ev.task_kind === 'goal'
  // Right-click on the title: the task's menu (as on a message's task badge).
  const menu = useContextMenu()
  const title = (
    <span className="v-task" {...menu.props} style={{ ...menu.props.style, ['--c' as string]: tagColor(ev.task_id), maxWidth: 'min(360px, 100%)' }} title={ev.title}>
      {menu.at && <TaskMenu t={{ id: ev.task_id, title: ev.title }} at={menu.at} onClose={menu.close} onOpen={() => nav.task(ev.task_id)} testid="task-chip-menu" />}
      <button type="button" className="v-task-t" data-testid="stream-event-task" onClick={() => nav.task(ev.task_id)}>
        {goal && <IconGoal size={14} className="v-goal" />}
        {short(ev.title, 60)}
      </button>
    </span>
  )
  const who = ev.by_you ? <span className="v-sev-by">· by you</span> : null
  // The icon in the gutter (where a message's avatar is): + for a new task, ✓ for done, else the
  // status's dot.
  let icon = <span className="v-m" style={{ background: 'var(--mb-faint)' }} />
  let tone = ''
  let body
  if (ev.kind === 'created') {
    icon = <IconPlus size={12} strokeWidth={2.5} />
    tone = 'work'
    body = (
      <>
        <b>New {goal ? 'goal' : 'task'}:</b> {title} {who}
      </>
    )
  } else if (ev.kind === 'title') {
    icon = <IconPencil size={11} />
    body = (
      <>
        <span>Renamed{ev.old_title ? <> “{short(ev.old_title, 50)}” →</> : ' to'}</span> {title} {who}
      </>
    )
  } else {
    const st = ev.status ?? 'working'
    if (st === 'done' && !ev.reopened) {
      icon = <IconCheck size={12} strokeWidth={2.75} />
      tone = 'ok'
    } else icon = <span className="v-m" style={{ background: DOT[st] }} />
    body = (
      <>
        {title} <span>{ev.reopened ? (st === 'working' ? 'reopened' : `reopened → ${WORD[st]}`) : `→ ${WORD[st]}`}</span> {who}
      </>
    )
  }
  return (
    <div className="v-ev v-sev" data-testid="stream-event" data-kind={ev.kind} data-task={ev.task_id} data-status={ev.status}>
      <span className={'v-sev-ic ' + tone} aria-hidden="true">
        {icon}
      </span>
      <span className="v-sev-b">
        {body} <span className="v-tm">· {hhmm(ev.at)}</span>
      </span>
    </div>
  )
}
