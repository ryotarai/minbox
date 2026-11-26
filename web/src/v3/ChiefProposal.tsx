// Chief's proposals (internal/server/chiefpropose.go): Chief's answer to an agent's open request (an
// action's Done, an approval's Approve, allowing a command…) waits on the person on that request's own
// card — the Inbox row, the task's requests (also in the Inbox's detail) — as a "Chief proposes" line with Approve and
// Reject. Approved (from a paired browser), the answer goes to the request via Chief; rejected, the
// request stays open. Several can be approved together from the Inbox, each shown first.
import { useState } from 'react'
import { useApp } from '../lib/app'
import { Modal } from '../components/ui'
import { requestsApi, type ProposalResult, type Request } from './requestData'
import './chiefproposal.css'

const HIDDEN_NOTE = 'Hidden or unusual characters are shown as ⟦U+XXXX⟧ and ␠×N (N spaces). Read it closely.'

function useDecide(onDone?: () => void) {
  const app = useApp()
  const [busy, setBusy] = useState(false)
  const decide = (ids: string[], approve: boolean) => {
    if (busy || !ids.length) return
    setBusy(true)
    requestsApi
      .decideProposals(ids, approve)
      .then(({ results }) => {
        app.toast(resultText(results, approve))
        onDone?.()
      })
      .catch(app.error)
      .finally(() => setBusy(false))
  }
  return { busy, decide }
}

function resultText(results: ProposalResult[], approve: boolean): string {
  const ok = results.filter((r) => r.state === (approve ? 'approved' : 'rejected')).length
  if (results.length === 1) return ok ? (approve ? 'Chief’s answer approved: ' : 'Chief’s answer rejected: ') + results[0]!.result : results[0]!.result
  return approve ? `${ok} of ${results.length} of Chief’s answers approved` : `${ok} of Chief’s answers rejected`
}

/** The "Chief proposes" line of an open request with Chief's answer waiting: what it would answer (a
 *  command's line too, unless compact; named: after the request's title, on a card of several), and
 *  Approve / Reject. Compact (the Inbox card): a command's
 *  proposal is approved in the drawer, where the whole command shows. */
export function ChiefProposalBar({ r, compact, named, onDone }: { r: Request; compact?: boolean; named?: boolean; onDone?: () => void }) {
  const p = r.chief_proposal
  const { busy, decide } = useDecide(onDone)
  if (!p) return null
  // Its buttons are its own; elsewhere a click on it is the card's (the Inbox row selects it).
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  const canApprove = !compact || r.kind !== 'command'
  return (
    <div className={'cp' + (compact ? ' cp-compact' : '')} data-testid="chief-proposal" data-request={r.id} data-proposal={p.id}>
      <div className="cp-h">
        <span className="cp-l" title="Chief proposes this answer; nothing is done until you approve it">
          Chief proposes
        </span>
        {named && <span className="cp-r">{r.title}:</span>}
        <span className="cp-a" data-testid="chief-proposal-answer">
          {p.answer}
        </span>
      </div>
      {p.command && !compact && (
        <pre className="cp-cmd" data-testid="chief-proposal-command">
          {p.command}
        </pre>
      )}
      {p.hidden && (
        <div className="cp-warn" data-testid="chief-proposal-hidden">
          ⚠️ {HIDDEN_NOTE}
        </div>
      )}
      <div className="cp-btns" onClick={stop} onKeyDown={stop}>
        {canApprove ? (
          <button type="button" className="v-btn sm pri" data-testid="chief-proposal-approve" disabled={busy} onClick={() => decide([p.id], true)}>
            Approve
          </button>
        ) : (
          <span className="cp-more">Open it to see the whole command</span>
        )}
        <button type="button" className="v-btn sm" data-testid="chief-proposal-reject" disabled={busy} onClick={() => decide([p.id], false)}>
          Reject
        </button>
      </div>
    </div>
  )
}

/** The Inbox's "Approve Chief's answers (N)": a list of every waiting proposal (its request, the agent,
 *  what Chief would answer), then Approve all. */
export function ChiefProposalsBatch({ reqs, agentName, onDone, phone }: { reqs: Request[]; agentName: (r: Request) => string; onDone: () => void; phone?: boolean }) {
  const [open, setOpen] = useState(false)
  const { busy, decide } = useDecide(() => {
    setOpen(false)
    onDone()
  })
  const props = reqs.filter((r) => r.status === 'open' && r.chief_proposal)
  if (props.length < 2) return null
  return (
    <>
      <button type="button" className="v-btn" data-testid="chief-proposals-batch" title="Review and approve Chief’s proposed answers together" onClick={() => setOpen(true)}>
        Chief’s answers · {props.length}
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} label="Chief’s proposed answers" bottom={phone} className={'cp-batch' + (phone ? ' ph' : '')}>
          <div data-testid="chief-proposals-dialog">
            <h2 className="cp-batch-h">Chief’s proposed answers ({props.length})</h2>
            <p className="cp-batch-d">Each runs as shown when you approve them all. To approve or reject one, use its card.</p>
            <ol className="cp-batch-l">
              {props.map((r) => (
                <li key={r.id} data-testid="chief-proposals-item" data-request={r.id}>
                  <div className="cp-batch-t">
                    <b>{r.title}</b>
                    <span>
                      {agentName(r)}
                      {r.task_title ? ' · ' + r.task_title : ''}
                    </span>
                  </div>
                  <div className="cp-h">
                    <span className="cp-l">Chief proposes</span>
                    <span className="cp-a">{r.chief_proposal!.answer}</span>
                  </div>
                  {r.chief_proposal!.command && <pre className="cp-cmd">{r.chief_proposal!.command}</pre>}
                  {r.chief_proposal!.hidden && <div className="cp-warn">⚠️ {HIDDEN_NOTE}</div>}
                </li>
              ))}
            </ol>
            <div className="cp-btns">
              <button type="button" className="v-btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button" className="v-btn pri" data-testid="chief-proposals-approve-all" disabled={busy} onClick={() => decide(props.map((r) => r.chief_proposal!.id), true)}>
                Approve all {props.length}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
