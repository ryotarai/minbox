// The Inbox's request cards: every open request (of the shown projects) is a card of its own — a blocking
// one at the top of Needs you (the agent is stopped on it), one the agent does not wait on at the top of
// To read ("not blocking": worth a look when there is time; Needs you stays what stops an agent).
// A message's commands (and a checklist's actions) are one card, as they are answered together. A card
// says what is asked (its kind's icon, the title on two lines), by which agent on which task, and since
// when; a pick-one question with a recommendation can be accepted from the card in one tap. A click opens
// the drawer on it (#k=<task>&r=<request>), answerable there with its task underneath.
import type { Project, Session } from '../api'
import { useApp } from '../lib/app'
import { ProjectIcon } from '../components/ProjectMenu'
import { IconAgentKind, IconCheck, IconCheckSquare, IconComment, IconTerminal, IconThumb } from '../components/icons'
import { ago } from './data'
import { KIND_LABEL, groupRequests, pageTitle } from './Requests'
import { requestsApi, useRequestDrafts, type Request } from './requestData'
import './inboxreq.css'

/** One card: a request, or a message's commands / a checklist's actions (answered together). */
export type ReqCard = { key: string; reqs: Request[]; task: string; blocking: boolean; at: string }

/** The open requests as cards, newest first: blocking ones (Needs you) and the others (To read). */
export function requestCards(reqs: Request[]): { needs: ReqCard[]; read: ReqCard[] } {
  const cards: ReqCard[] = groupRequests(reqs.filter((r) => r.status === 'open')).map((g) => ({
    key: 'r:' + g[0]!.id,
    reqs: g,
    task: g[0]!.task_id,
    blocking: g.some((r) => r.blocking),
    at: g.reduce((m, r) => (r.created_at > m ? r.created_at : m), g[0]!.created_at),
  }))
  // Newest first; asked together: in the order asked.
  cards.sort((a, z) => (a.at === z.at ? 0 : a.at < z.at ? 1 : -1))
  return { needs: cards.filter((c) => c.blocking), read: cards.filter((c) => !c.blocking) }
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

export function RequestCard({
  c,
  agent,
  project,
  taskTitle,
  sel,
  onOpen,
  onSent,
}: {
  c: ReqCard
  agent: Session | undefined
  project: Project | undefined
  taskTitle: string
  sel: boolean
  onOpen: () => void
  onSent: () => void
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
      className={'kc rqc' + (c.blocking ? ' b' : ' nb') + (sel ? ' sel' : '')}
      data-testid="inbox-request-card"
      data-request={r.id}
      data-requests={c.reqs.map((x) => x.id).join(' ')}
      data-task={c.task}
      data-kind={r.kind}
      data-blocking={c.blocking ? 'true' : 'false'}
      data-col={c.blocking ? 'needs' : 'read'}
      aria-haspopup="dialog"
      aria-current={sel || undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        onOpen()
      }}
    >
      <span className="rqc-t">
        <RequestKindIcon kind={r.kind} />
        <span className="rqc-tt" data-testid="inbox-request-card-title" title={pageTitle(c.reqs)}>
          {pageTitle(c.reqs)}
        </span>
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
      </span>
      <span className="meta">
        {!c.blocking && (
          <span className="rqc-nb" data-testid="inbox-request-card-nb" title="The agent's work does not wait on it">
            not blocking
          </span>
        )}
        {rec && (
          <button type="button" className="rqc-acc" data-testid="inbox-request-accept" title={`Send the recommended answer: ${rec}`} onClick={accept}>
            <IconCheck size={11} strokeWidth={2.75} />
            <span>{rec}</span>
          </button>
        )}
        <span className="age" title={new Date(c.at).toLocaleString()}>
          {since(c.at)}
        </span>
      </span>
    </div>
  )
}
