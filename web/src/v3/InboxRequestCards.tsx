// The Inbox's request rows: every open request (of the shown projects) is a row of its own — a blocking
// one at the top of Needs you (the agent is stopped on it), one the agent does not wait on at the top of
// To read ("not blocking": worth a look when there is time; Needs you stays what stops an agent).
// A message's commands (and a checklist's actions) are one row, as they are answered together. A row
// says what is asked (its kind's icon, the title), by which agent on which task, and since when; a
// pick-one question with a recommendation can be accepted from the row in one tap. A click selects it
// (#k=<task>&r=<request>): the Inbox's detail shows its task with this request open, answerable there.
import type { Project, Session } from '../api'
import { useApp } from '../lib/app'
import { ProjectIcon } from '../components/ProjectMenu'
import { IconAgentKind, IconCheck, IconCheckSquare, IconComment, IconTerminal, IconThumb } from '../components/icons'
import { ago } from './data'
import { laterOf } from './inboxState'
import { KIND_LABEL, groupRequests, pageTitle } from './Requests'
import { ChiefProposalBar } from './ChiefProposal'
import { requestsApi, useRequestDrafts, type Request } from './requestData'
import './inboxreq.css'

/** One card: a request, or a message's commands / a checklist's actions (answered together). */
export type ReqCard = { key: string; reqs: Request[]; task: string; blocking: boolean; at: string; later: { at: string; until: string | null } | null }

/** The open requests as cards, newest first: blocking ones (Needs you), the others (To read), and the
 *  ones the person set aside (Later, the newest set aside first). */
export function requestCards(reqs: Request[], now = Date.now()): { needs: ReqCard[]; read: ReqCard[]; later: ReqCard[] } {
  const cards: ReqCard[] = groupRequests(reqs.filter((r) => r.status === 'open')).map((g) => ({
    key: 'r:' + g[0]!.id,
    reqs: g,
    task: g[0]!.task_id,
    blocking: g.some((r) => r.blocking),
    at: g.reduce((m, r) => (r.created_at > m ? r.created_at : m), g[0]!.created_at),
    later: laterOf(g[0]!.id, g[0]!, now),
  }))
  // Newest first; asked together: in the order asked.
  cards.sort((a, z) => (a.at === z.at ? 0 : a.at < z.at ? 1 : -1))
  const shown = cards.filter((c) => !c.later)
  const later = cards.filter((c) => c.later).sort((a, z) => (a.later!.at < z.later!.at ? 1 : -1))
  return { needs: shown.filter((c) => c.blocking), read: shown.filter((c) => !c.blocking), later }
}

/** The card holding this request id. */
export const cardOf = (cards: ReqCard[], id: string | null) => (id ? cards.find((c) => c.reqs.some((r) => r.id === id)) : undefined)

export function RequestKindIcon({ kind, size = 13 }: { kind: Request['kind']; size?: number }) {
  const I = kind === 'command' ? IconTerminal : kind === 'action' ? IconCheckSquare : kind === 'approval' ? IconThumb : IconComment
  return (
    <span className={'rqc-ic k-' + kind} aria-label={KIND_LABEL[kind]} title={KIND_LABEL[kind]} role="img">
      <I size={size} />
    </span>
  )
}

/** The one choice a pick-one question recommends (the card's one-tap accept), or null. */
function recommendedOf(c: ReqCard): string | null {
  const r = c.reqs[0]!
  if (c.reqs.length !== 1 || r.kind !== 'question' || (r.style && r.style !== 'single')) return null
  const rec = r.choices.filter((x) => x.recommended)
  return rec.length === 1 ? rec[0]!.label : null
}

const since = (iso: string) => {
  const a = ago(iso)
  return !a ? '' : a === 'now' ? 'just now' : a + ' ago'
}

/** A Later card's age: when it was set aside, and when it comes back if a time was picked. */
export function laterText(l: { at: string; until: string | null }): string {
  return 'Later · ' + since(l.at) + (l.until ? ' · until ' + untilText(l.until) : '')
}

/** "14:00" today, "Tue 09:00" within a week, else "Dec 3". */
export function untilText(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const hm = d.toTimeString().slice(0, 5)
  if (d.toDateString() === now.toDateString()) return hm
  if (d.getTime() - now.getTime() < 6 * 86400_000) return d.toLocaleDateString(undefined, { weekday: 'short' }) + ' ' + hm
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function RequestCard({
  c,
  agent,
  project,
  taskTitle,
  sel,
  onOpen,
  onReply,
  onSent,
  laterButton,
}: {
  c: ReqCard
  agent: Session | undefined
  project: Project | undefined
  taskTitle: string
  sel: boolean
  /** Selects it (a click, Space). */
  onOpen: () => void
  /** Selects it and puts the keys in the detail (↵ on the row). */
  onReply?: () => void
  onSent: () => void
  /** The row's Later (or Move back) button. */
  laterButton?: React.ReactNode
}) {
  const app = useApp()
  const drafts = useRequestDrafts()
  const r = c.reqs[0]!
  const rec = recommendedOf(c)
  const accept = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!rec) return
    requestsApi
      .answer([{ id: r.id, selected: [rec] }])
      .then(() => {
        drafts.clear(r)
        app.toast(`Answer sent: ${rec}`)
        onSent()
      })
      .catch(app.error)
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className={'ib-row rqc' + (c.blocking ? ' b' : ' nb') + (c.later ? ' later-c' : ' unread') + (sel ? ' sel' : '')}
      data-testid="inbox-request-card"
      data-request={r.id}
      data-requests={c.reqs.map((x) => x.id).join(' ')}
      data-task={c.task}
      data-kind={r.kind}
      data-blocking={c.blocking ? 'true' : 'false'}
      data-col={c.later ? 'later' : c.blocking ? 'needs' : 'read'}
      aria-current={sel || undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return
        if (e.key === 'Enter') {
          e.preventDefault()
          ;(onReply ?? onOpen)()
        } else if (e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
    >
      <span className="t rqc-t">
        <RequestKindIcon kind={r.kind} />
        <span className="tt rqc-tt" data-testid="inbox-request-card-title" title={pageTitle(c.reqs)}>
          {pageTitle(c.reqs)}
        </span>
        {c.later ? (
          <span className="age" data-testid="inbox-later-since" title={'Set aside ' + new Date(c.later.at).toLocaleString() + (c.later.until ? ' · back at ' + new Date(c.later.until).toLocaleString() : '')}>
            {laterText(c.later)}
          </span>
        ) : (
          <span className="age" title={new Date(c.at).toLocaleString()}>
            {since(c.at)}
          </span>
        )}
      </span>
      <span className="w">
        <IconAgentKind kind={agent?.agent} size={12} />
        <span className="ag">{agent?.name ?? 'agent'}</span>
        <span className="sep">·</span>
        {project && (
          <>
            {project.icon && <ProjectIcon icon={project.icon} size={12} />}
            <span className="pj">{project.name}</span>
            <span className="sep">›</span>
          </>
        )}
        <span className="tk" data-testid="inbox-request-card-task" title={taskTitle}>
          {taskTitle}
        </span>
        {!c.blocking && (
          <span className="rqc-nb" data-testid="inbox-request-card-nb" title="The agent's work does not wait on it">
            not blocking
          </span>
        )}
        {rec && !c.later && (
          <button type="button" className="rqc-acc" data-testid="inbox-request-accept" title={`Send the recommended answer: ${rec}`} onClick={accept} onKeyDown={(e) => e.stopPropagation()}>
            <IconCheck size={11} strokeWidth={2.75} />
            <span>{rec}</span>
          </button>
        )}
        {laterButton}
      </span>
      {!c.later && c.reqs.map((x) => x.chief_proposal && <ChiefProposalBar key={x.id} r={x} compact named={c.reqs.length > 1} onDone={onSent} />)}
    </div>
  )
}
