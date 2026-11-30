// What "needs you" counts, everywhere it is counted (the sidebar's summary, each agent's badge, the
// Actions view, the Actions pane's head, the phone's Now tab and its "N need you" line, the tab title):
// one unit, the decisions waiting on the person. Each open request is one (a question, or a command,
// an action or an approval to confirm), and each task set to Needs you with no open request is one
// more (it waits on the person, but asks nothing in particular). A task with two questions is two,
// never three. The breakdown (questions, to confirm, tasks) goes only in a title or an aria-label.
// Pure (no React, no fetch): taskState.ts feeds it the Board.

/** A task as counted: its sidebar column ('needs' is Needs you) and the agent that shows it. */
export type NeedsTask = { id: string; col: string | null; owner: string | null }
/** An open request as counted: later when the person set it aside (Later counts nowhere). */
export type NeedsRequest = { id: string; task_id: string; session_id: string; kind: string; later: boolean }

export type NeedsYou = { total: number; questions: number; confirms: number; tasks: number }

export const NONE: NeedsYou = { total: 0, questions: 0, confirms: 0, tasks: 0 }

const add = (m: Map<string, NeedsYou>, k: string, f: keyof Omit<NeedsYou, 'total'>) => {
  const c = m.get(k) ?? { ...NONE }
  c[f]++
  c.total++
  m.set(k, c)
}

/** The count in all, per agent (a request's agent; a task's owner) and per task. */
export function countNeedsYou(tasks: NeedsTask[], requests: NeedsRequest[]): { all: NeedsYou; byAgent: Map<string, NeedsYou>; byTask: Map<string, NeedsYou> } {
  const all = { ...NONE }
  const byAgent = new Map<string, NeedsYou>()
  const byTask = new Map<string, NeedsYou>()
  // Every task with an open request, set aside or not: a task whose requests are all in Later is set
  // aside with them.
  const asking = new Set<string>()
  for (const r of requests) {
    asking.add(r.task_id)
    if (r.later) continue
    const f = r.kind === 'question' ? 'questions' : 'confirms'
    all[f]++
    all.total++
    add(byAgent, r.session_id, f)
    if (r.task_id) add(byTask, r.task_id, f)
  }
  for (const t of tasks) {
    if (t.col !== 'needs' || asking.has(t.id)) continue
    all.tasks++
    all.total++
    if (t.owner) add(byAgent, t.owner, 'tasks')
    add(byTask, t.id, 'tasks')
  }
  return { all, byAgent, byTask }
}

/** Two or more counts added up (an agent's tasks and requests, the Actions view's lists). */
export function sumNeedsYou(...xs: (NeedsYou | undefined)[]): NeedsYou {
  const out = { ...NONE }
  for (const x of xs) {
    if (!x) continue
    out.total += x.total
    out.questions += x.questions
    out.confirms += x.confirms
    out.tasks += x.tasks
  }
  return out
}

/** "3 need you" (the count's words where a number stands alone). */
export function needsYouWords(n: number): string {
  return `${n} need${n === 1 ? 's' : ''} you`
}

/** "3 need you: 2 questions, 1 to confirm" (a badge's title and aria-label; the parts that are not zero). */
export function needsYouTitle(c: NeedsYou): string {
  const parts = [
    c.questions ? `${c.questions} ${c.questions === 1 ? 'question' : 'questions'}` : '',
    c.confirms ? `${c.confirms} to confirm` : '',
    c.tasks ? `${c.tasks} ${c.tasks === 1 ? 'task' : 'tasks'} waiting on you` : '',
  ].filter(Boolean)
  return needsYouWords(c.total) + (parts.length ? ': ' + parts.join(', ') : '')
}
