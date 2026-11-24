// The person's side of requests (requests.ts): the tray above an agent's composer, the Inbox's
// Requests section, the short line a message keeps in the history, and the badges. Questions, actions
// and approvals are answered in place (drafts, then one Send); a command is allowed or denied at once.
import { useEffect, useRef, useState } from 'react'
import type { Message, Session } from '../api'
import { ActionItems, QuestionCard } from '../components/QuestionCard'
import { RunCommandsCard } from '../components/RunCommandsCard'
import { IconChevronDown, IconChevronRight } from '../components/icons'
import { useApp } from '../lib/app'
import { isMac } from '../lib/format'
import { short, type V3Message } from './data'
import { useNav } from './parts'
import { outcomeOf, preselect, requestCounts, requestQuestion, revealRequest, sendDrafts, skipRequests, useRequestDrafts, type Request } from './requestData'
import './requests.css'

const KIND_LABEL: Record<Request['kind'], string> = { question: 'Question', command: 'Command', action: 'To do', approval: 'Approval' }

/** Command requests of one message as the message their card decides on (the card names the commands
 *  by id: Allow all and Stop act on them together, as they run one after another). */
function commandMessage(rs: Request[]): Message {
  const first = rs[0]!
  return { id: first.message_id, thread_id: first.thread_id, run_commands: rs.flatMap((r) => (r.run ? [r.run] : [])) } as unknown as Message
}

/** The requests in order, a message's commands together (one card), and a message's actions of one
 *  checklist together (one list, one Skip). */
function groupRequests(reqs: Request[]): Request[][] {
  const out: Request[][] = []
  const byKey = new Map<string, Request[]>()
  for (const r of reqs) {
    const k = r.kind === 'command' ? 'c:' + r.message_id : r.kind === 'action' ? 'a:' + r.message_id + ':' + (r.meta?.group ?? '') : ''
    if (!k) {
      out.push([r])
      continue
    }
    const g = byKey.get(k)
    if (g) g.push(r)
    else {
      const ng = [r]
      byKey.set(k, ng)
      out.push(ng)
    }
  }
  return out
}

/** Open requests, answerable in place: each card, then one Send for the drafted answers. */
export function RequestList({ reqs, phone, showTask = true, showAgent, onSent, testid = 'request-list' }: { reqs: Request[]; phone?: boolean; showTask?: boolean; showAgent?: (r: Request) => string | undefined; onSent?: (n: number) => void; testid?: string }) {
  const app = useApp()
  const nav = useNav()
  const drafts = useRequestDrafts()
  const [busy, setBusy] = useState(false)
  const answerable = reqs.filter((r) => r.kind !== 'command' && r.status === 'open')
  const drafted = answerable.filter((r) => drafts.get(r))
  const questions = reqs.filter((r) => r.kind === 'question' || r.kind === 'approval')
  const send = () => {
    if (busy) return
    setBusy(true)
    sendDrafts(answerable)
      .then((n) => {
        app.toast(n > 1 ? `${n} answers sent` : 'Answer sent')
        onSent?.(n)
      })
      .catch(app.error)
      .finally(() => setBusy(false))
  }
  const skip = (rs: Request[]) =>
    void skipRequests(rs)
      .then(() => app.toast(rs.length > 1 ? `Skipped ${rs.length}; the agent is told` : 'Skipped; the agent is told'))
      .catch(app.error)
  return (
    <div
      className="rq-list"
      data-testid={testid}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && drafted.length) {
          e.preventDefault()
          send()
        }
      }}
    >
      {groupRequests(reqs).map((g) => {
        const r = g[0]!
        const agent = showAgent?.(r)
        return (
          <div key={r.id} className="rq-item" data-testid="request" data-request={r.id} data-requests={g.map((x) => x.id).join(' ')} data-kind={r.kind} data-blocking={g.some((x) => x.blocking) ? 'true' : 'false'}>
            <div className="rq-meta">
              <span className={'rq-kind k-' + r.kind}>{KIND_LABEL[r.kind]}</span>
              {agent && <span className="rq-agent">{agent}</span>}
              {showTask && r.task_id && (
                <button type="button" className="rq-task" title="Open the task" onClick={() => nav.task(r.task_id, r.message_id)}>
                  {short(r.task_title || r.task_id, 60)}
                </button>
              )}
              {!g.some((x) => x.blocking) && (
                <span className="rq-nb" title="The agent's work does not wait on it">
                  not blocking
                </span>
              )}
            </div>
            {r.kind === 'command' ? (
              <RunCommandsCard m={commandMessage(g)} phone={phone} />
            ) : r.kind === 'action' ? (
              <div>
                <ActionItems
                  items={g.map(requestQuestion)}
                  answers={{}}
                  drafts={Object.fromEntries(g.map((x) => [requestQuestion(x).key, drafts.get(x)]))}
                  onDraft={(a) => {
                    const x = g.find((y) => requestQuestion(y).key === a.key)
                    if (x) drafts.set(x, a)
                  }}
                  readOnly={false}
                />
                <button type="button" className="v-link rq-skip" data-testid="skip-actions" title="Not doing them: they close now, and the agent is told they were skipped" onClick={() => skip(g)}>
                  Skip
                </button>
              </div>
            ) : (
              <div data-testid="question" data-open="true">
                <QuestionCard index={questions.indexOf(r)} total={questions.length} q={requestQuestion(r)} draft={drafts.get(r)} onDraft={(a) => drafts.set(r, a)} phone={phone} onSkip={() => skip([r])} />
              </div>
            )}
          </div>
        )
      })}
      {drafted.length > 0 && (
        <div className="v-ansbar rq-bar" data-testid="answer-bar" onClick={(e) => e.stopPropagation()}>
          <span>
            {drafted.length} of {answerable.length} answered
          </span>
          <span className="v-sp" />
          <button type="button" className="v-link" onClick={() => drafted.forEach((r) => drafts.clear(r))}>
            Clear
          </button>
          <button type="button" className="v-btn pri" data-testid="requests-send" disabled={busy} onClick={send} title={`Send the picked answers (${isMac() ? '⌘↵' : 'Ctrl+Enter'})`}>
            Send {drafted.length > 1 ? `${drafted.length} answers` : 'answer'}
          </button>
        </div>
      )}
    </div>
  )
}

const trayKey = (id: string) => 'minbox:v3:tray:' + id

/** The tray at the bottom of an agent's stream, above the composer: its open requests. */
export function RequestTray({ sessionId, reqs, phone }: { sessionId: string; reqs: Request[]; phone?: boolean }) {
  const [closed, setClosed] = useState(() => {
    try {
      return localStorage.getItem(trayKey(sessionId)) === 'closed'
    } catch {
      return false
    }
  })
  const box = useRef<HTMLDivElement>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const toggle = (v: boolean) => {
    setClosed(v)
    try {
      if (v) localStorage.setItem(trayKey(sessionId), 'closed')
      else localStorage.removeItem(trayKey(sessionId))
    } catch {
      /* ignore */
    }
  }
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      if (!reqs.some((r) => r.id === id)) return
      toggle(false)
      setFlash(id)
      setTimeout(() => {
        box.current?.querySelector(`[data-requests~="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      }, 30)
      setTimeout(() => setFlash(null), 1600)
    }
    window.addEventListener('minbox:reveal-request', on)
    return () => window.removeEventListener('minbox:reveal-request', on)
  }) // eslint-disable-line react-hooks/exhaustive-deps
  if (reqs.length === 0) return null
  // Open ones count; commands still running stay (their Stop is here) without counting.
  const open = reqs.filter((r) => r.status === 'open')
  const running = reqs.length - open.length
  const blocking = open.filter((r) => r.blocking).length
  return (
    <div className={'rq-tray' + (closed ? ' closed' : '')} data-testid="request-tray" data-count={open.length} ref={box}>
      <button type="button" className="rq-tray-h" data-testid="request-tray-toggle" aria-expanded={!closed} onClick={() => toggle(!closed)}>
        <span className="chev">{closed ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}</span>
        <b>Requests</b>
        {open.length > 0 && (
          <span className="v-badge w" data-testid="request-tray-count">
            {open.length}
          </span>
        )}
        <span className="rq-tray-sum">
          {requestCounts(open)}
          {blocking > 0 && blocking < open.length ? ` · ${blocking} blocking` : ''}
          {running > 0 ? `${open.length ? ' · ' : ''}${running} running` : ''}
        </span>
      </button>
      {!closed && (
        <div className="rq-tray-b" data-flash={flash ?? undefined}>
          <RequestList reqs={reqs} phone={phone} testid="request-tray-list" />
        </div>
      )}
    </div>
  )
}

/** The Inbox's Requests section: every open request (of the shown projects), by agent. */
export function InboxRequests({ reqs, byId, phone }: { reqs: Request[]; byId: Map<string, Session>; phone?: boolean }) {
  const ids = reqs.map((r) => r.id).join(' ')
  useEffect(() => {
    preselect(reqs)
  }, [ids]) // eslint-disable-line react-hooks/exhaustive-deps
  if (reqs.length === 0) return null
  const groups: { session: string; reqs: Request[] }[] = []
  for (const r of reqs) {
    const g = groups.find((x) => x.session === r.session_id)
    if (g) g.reqs.push(r)
    else groups.push({ session: r.session_id, reqs: [r] })
  }
  return (
    <section className="rq-inbox" data-testid="inbox-requests" data-count={reqs.length}>
      <div className="rq-inbox-h">
        <b>Requests</b>
        <span className="v-badge w" data-testid="inbox-requests-count">
          {reqs.length}
        </span>
        <span className="rq-tray-sum">{requestCounts(reqs)} from your agents</span>
      </div>
      <div className="rq-inbox-b">
        {groups.map((g) => (
          <div key={g.session} className="rq-group" data-testid="inbox-requests-agent" data-session={g.session}>
            <div className="rq-group-h">{byId.get(g.session)?.name ?? 'agent'}</div>
            <RequestList reqs={g.reqs} phone={phone} testid="inbox-request-list" />
          </div>
        ))}
      </div>
    </section>
  )
}

/** The short line an asking message keeps in the history: what it asked, Open while any is open, and
 *  how each one ended. */
export function RequestRef({ m }: { m: V3Message & { requests?: Request[] } }) {
  const reqs = m.requests ?? []
  const [more, setMore] = useState(false)
  if (reqs.length === 0) return null
  const open = reqs.filter((r) => r.status === 'open')
  const closed = reqs.filter((r) => r.status !== 'open')
  const runs = reqs.filter((r) => r.kind === 'command' && r.run && r.run.state !== 'pending')
  const verb = reqs.every((r) => r.kind === 'command') ? 'Asked to run' : 'Asked'
  return (
    <div className="rq-ref" data-testid="request-ref" data-open={open.length} onClick={(e) => e.stopPropagation()}>
      <div className="rq-ref-l">
        <span className="rq-ref-ic" aria-hidden>
          ?
        </span>
        <span>
          {verb} {requestCounts(reqs)}
        </span>
        {open.length > 0 && (
          <button type="button" className="v-link" data-testid="request-ref-open" title="Show it in the requests above the reply box" onClick={() => revealRequest(open[0]!.id)}>
            {open.length < reqs.length ? `${open.length} still open → ` : '→ '}Open
          </button>
        )}
        {open.length === 0 && <span className="rq-ref-done" data-testid="request-ref-state">{closed.length === 1 ? outcomeOf(closed[0]!) : 'all answered'}</span>}
        {(closed.length > 1 || runs.length > 0 || (closed.length === 1 && open.length > 0)) && (
          <button type="button" className="v-link rq-ref-more" data-testid="request-ref-more" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Less' : 'Details'}
          </button>
        )}
      </div>
      {more && (
        <div className="rq-ref-items">
          {closed.map((r) => (
            <div key={r.id} className="rq-ref-i" data-testid="request-ref-item" data-status={r.status}>
              <span className="t">{short(r.title, 90)}</span>
              <span className="o">→ {outcomeOf(r)}</span>
            </div>
          ))}
          {runs.length > 0 && <RunCommandsCard m={commandMessage(runs)} />}
        </div>
      )}
    </div>
  )
}

/** The open requests' count on a sidebar row (amber when one blocks). */
export function RequestsBadge({ n, testid, title }: { n: number; testid: string; title?: string }) {
  if (n <= 0) return null
  return (
    <span className="v-badge rq-badge" data-testid={testid} title={title ?? (n === 1 ? '1 open request' : `${n} open requests`)}>
      {n}
    </span>
  )
}
