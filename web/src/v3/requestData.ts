// Requests (internal/store/requests.go): what an agent asks the person — a question, a command to
// allow, an action only they can do, an approval. Open ones show in the agent's tray (above the
// composer), in the Catch up / Actions pane and on the phone's Now; the history keeps a short line per asking message.
// The person's picks are drafts kept per question (in this browser) until sent.
import { call, type Answer, type Choice, type Question, type RunCommand } from '../api'
import { answerIsEmpty } from '../components/QuestionCard'
import { loadAnswers, saveAnswers, useAnswersVersion } from './parts'

export type RequestKind = 'question' | 'command' | 'action' | 'approval'
export type RequestStatus = 'open' | 'answered' | 'skipped' | 'expired' | 'withdrawn'

export type Request = {
  id: string
  kind: RequestKind
  style?: 'single' | 'multi' | 'text'
  task_id: string
  session_id: string
  project_id: string
  thread_id: string
  message_id: string
  key?: string
  title: string
  body?: string
  choices: Choice[]
  recommended?: string
  multi?: boolean
  meta: { stopped?: string; holds_up?: string[]; replaces?: string; group?: string }
  command_id?: string
  command?: string
  cwd?: string
  blocking: boolean
  status: RequestStatus
  answer?: Answer
  note?: string
  source: string
  created_at: string
  /** Snoozed (the request's Later; Snooze.tsx): when the person snoozed it, and until when it is
   *  hidden from the Actions and the counts (no until: Chief's Later, until it changes). */
  later_at?: string | null
  later_until?: string | null
  answered_at?: string
  closed_at?: string
  /** 1 when made, +1 on every change (restated by the agent, answered, skipped, withdrawn, expired,
   *  moved). An answer that names it is refused (409) when the request changed or closed since. */
  version?: number
  /** Auto-advance (a question of style single with one recommended choice): the agent marked it safe
   *  to go on with its recommendation; minbox answers it with that choice at auto_at (5 minutes after
   *  it was made or restated) unless the person answers first or stops the countdown
   *  (POST /api/v3/requests/{id}/wait: auto_stopped, auto_at null). auto_answered: minbox answered it. */
  auto?: boolean
  recommended_reason?: string
  auto_at?: string | null
  auto_stopped?: boolean
  auto_answered?: boolean
  /** A command: its run (state, exit code, output). */
  run?: RunCommand
  /** The views' copy: its task's title. */
  task_title?: string
  /** Chief's answer to it, waiting on the person (approve or reject it on this request's card). */
  chief_proposal?: ChiefProposal
}

/** Chief's proposed answer to an open request: what it would answer (and a command's line), every
 *  hidden character shown as a mark (⟦U+XXXX⟧, ␠×N); hidden: there were some. */
export type ChiefProposal = { id: string; answer: string; hidden?: boolean; command?: string; created_at: string }
export type ProposalResult = { id: string; request_id?: string; state: string; result: string }

/** The person's answer to one request, by id. */
export type RequestAnswer = Omit<Answer, 'key'> & { id: string; version?: number }

export const requestsApi = {
  list: (q: { session?: string; project?: string; task?: string; status?: string }) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v)
    return call<{ requests: Request[] }>('GET', '/api/v3/requests' + (p.toString() ? '?' + p.toString() : ''))
  },
  answer: (answers: RequestAnswer[], words = '') => call<{ messages: unknown[] }>('POST', '/api/v3/requests/answer', { answers, words }),
  /** "Wait for me": stops an auto question's countdown (409 when it changed since `version`). */
  wait: (id: string, version?: number) => call<{ request: Request }>('POST', `/api/v3/requests/${encodeURIComponent(id)}/wait`, { version }),
  /** Snooze: hidden from the Actions and the counts until `until` (its auto countdown paused); the
   *  version does not change. Unsnooze: back now. */
  snooze: (id: string, until: string) => call<{ request: Request | null }>('POST', `/api/v3/requests/${encodeURIComponent(id)}/snooze`, { until }),
  unsnooze: (id: string) => call<{ cleared: boolean }>('DELETE', `/api/v3/requests/${encodeURIComponent(id)}/snooze`),
  /** Approves (from a paired browser) or rejects Chief's proposals, each once. */
  decideProposals: (ids: string[], approve: boolean) => call<{ results: ProposalResult[] }>('POST', '/api/chief/proposals', { ids, approve }),
}

/** When an open auto question answers itself (ms since the epoch), or null: none, stopped, closed. */
export function autoAtMs(r: Pick<Request, 'auto_at' | 'auto_stopped' | 'status'>): number | null {
  if (r.auto_stopped || r.status !== 'open' || r.auto_at == null || r.auto_at === '') return null
  const ms = typeof r.auto_at === 'number' ? r.auto_at : Date.parse(r.auto_at)
  return Number.isFinite(ms) ? ms : null
}

/** A request as its question (the cards answer questions). */
export function requestQuestion(r: Request): Question {
  const kind: Question['kind'] = r.kind === 'action' ? 'action' : r.kind === 'command' ? 'single' : (r.style ?? 'single')
  return {
    key: keyOf(r),
    kind,
    prompt: r.title,
    context: r.body,
    choices: r.choices,
    recommended_text: r.recommended,
    stopped: r.meta?.stopped,
    holds_up: r.meta?.holds_up,
  }
}

// ---- drafts ----
//
// A request's draft is its question's draft under its message (parts.tsx's answer drafts, by message and
// question key): the composer's picks chip counts it, and Send in the composer sends it with the words.

const keyOf = (r: Request) => r.key || r.id

function load(r: Request): Answer | undefined {
  const a = loadAnswers(r.message_id)[keyOf(r)]
  return a && !answerIsEmpty(a) ? a : undefined
}

function save(r: Request, a: Answer | undefined) {
  const cur = { ...loadAnswers(r.message_id) }
  if (a && !answerIsEmpty(a)) cur[keyOf(r)] = { ...a, key: keyOf(r) }
  else delete cur[keyOf(r)]
  saveAnswers(r.message_id, cur)
}

/** Re-renders when a draft changes; get reads a request's draft, set writes it, clear drops it. */
export function useRequestDrafts() {
  useAnswersVersion()
  return { get: load, set: (r: Request, a: Answer) => save(r, a), clear: (r: Request) => save(r, undefined) }
}

/** Sends the drafted answers of these requests (one call); clears them once sent. */
export async function sendDrafts(reqs: Request[], words = ''): Promise<number> {
  const list: RequestAnswer[] = []
  const sent: Request[] = []
  for (const r of reqs) {
    const a = load(r)
    if (!a) continue
    const { key: _key, ...rest } = a
    void _key
    list.push({ ...rest, id: r.id })
    sent.push(r)
  }
  if (!list.length) return 0
  await requestsApi.answer(list, words)
  for (const r of sent) save(r, undefined)
  return list.length
}

/** Skips requests now (one call): they close and the agent is told (each drafted note goes along). */
export async function skipRequests(rs: Request[]): Promise<void> {
  if (!rs.length) return
  await requestsApi.answer(
    rs.map((r) => {
      const note = load(r)?.note?.trim()
      return { id: r.id, skipped: true, ...(note ? { note } : {}) }
    }),
  )
  for (const r of rs) save(r, undefined)
}

/** Asks the tray to show a request (the history's "Open"). */
export function revealRequest(id: string) {
  window.dispatchEvent(new CustomEvent('minbox:reveal-request', { detail: id }))
}

/** "1 question", "2 commands": what a set of requests asks, by kind. */
export function requestCounts(reqs: Request[]): string {
  const n: Record<RequestKind, number> = { question: 0, command: 0, action: 0, approval: 0 }
  for (const r of reqs) n[r.kind]++
  const word: Record<RequestKind, [string, string]> = {
    question: ['question', 'questions'],
    command: ['command', 'commands'],
    action: ['action', 'actions'],
    approval: ['approval', 'approvals'],
  }
  return (Object.keys(n) as RequestKind[])
    .filter((k) => n[k] > 0)
    .map((k) => `${n[k]} ${word[k][n[k] === 1 ? 0 : 1]}`)
    .join(', ')
}

/** A closed request's outcome in a few words. */
export function outcomeOf(r: Request): string {
  if (r.status === 'withdrawn') return 'withdrawn'
  if (r.status === 'expired') return 'expired'
  if (r.status === 'skipped') return 'skipped'
  if (r.kind === 'command') {
    const c = r.run
    if (!c || c.state === 'denied') return r.answer?.selected?.[0] === 'Deny' || c?.state === 'denied' ? 'denied' : 'allowed'
    if (c.state === 'allowed') return 'allowed · queued'
    if (c.state === 'running') return 'running…'
    if (c.stop === 'skipped') return 'skipped'
    if (c.stop === 'stopped') return 'stopped'
    if (c.error) return 'failed'
    return `exit ${c.exit_code}`
  }
  const a = r.answer
  if (!a) return r.status
  const v = [...(a.selected ?? []), a.other, a.text].filter((x) => x && String(x).trim()).join(', ')
  return v || (a.note ? 'note' : r.status)
}
