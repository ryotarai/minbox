// Chief: minbox's operator agent (internal/server/chief.go). One Claude Code session the person starts
// and stops here; it operates minbox with its own tools and every call it makes is in the audit log.
// The sidebar's Chief row opens its stream (a session like any agent's); the bar over that stream
// starts and stops it and opens the audit log.
import { useCallback, useEffect, useState } from 'react'
import { api, type ChiefAuditEntry, type ChiefStatus } from '../api'
import { useApp } from '../lib/app'
import { Modal } from '../components/ui'
import { IconInfo, IconPlay, IconSparkle, IconStop, IconTasks } from '../components/icons'
import { useNav } from './parts'
import { ChiefDigestDialog } from './ChiefDigest'
import './chief.css'

/** Chief's status, kept current with the server's events. */
export function useChief(): [ChiefStatus | null, () => void] {
  const [st, setSt] = useState<ChiefStatus | null>(null)
  const load = useCallback(() => {
    api
      .chief()
      .then(setSt)
      .catch(() => {})
  }, [])
  useEffect(() => {
    load()
    window.addEventListener('minbox:chief', load)
    return () => window.removeEventListener('minbox:chief', load)
  }, [load])
  return [st, load]
}

const STATE_LABEL: Record<ChiefStatus['state'], string> = {
  none: 'not started',
  stopped: 'stopped',
  starting: 'starting',
  running: 'running',
  gave_up: 'stopped (kept crashing)',
}

function stateOf(st: ChiefStatus | null): ChiefStatus['state'] {
  if (!st) return 'none'
  const s = st.session
  if (s && s.status !== 'ended') return s.status === 'starting' ? 'starting' : 'running'
  return st.state
}

/** Start / Stop: what the person does with Chief. */
function useChiefControls(reload: () => void) {
  const { error } = useApp()
  const [busy, setBusy] = useState(false)
  const run = (f: () => Promise<unknown>) => {
    setBusy(true)
    f()
      .then(reload)
      .catch(error)
      .finally(() => setBusy(false))
  }
  return { busy, start: () => run(api.chiefStart), stop: () => run(api.chiefStop) }
}

/** The sidebar's Chief row: its stream, or (never started) the Chief dialog to start it. */
export function ChiefRow({ sel: selAgent }: { sel: string | null }) {
  const [st] = useChief()
  const sel = !!st?.session_id && selAgent === st.session_id
  const nav = useNav()
  const [open, setOpen] = useState(false)
  const state = stateOf(st)
  const live = state === 'running' || state === 'starting'
  return (
    <>
      <button
        type="button"
        className={'v-sb-item v-chief-row' + (sel ? ' sel' : '')}
        data-testid="nav-chief"
        data-state={state}
        aria-current={sel || undefined}
        title={'Chief, minbox’s operator agent: ' + STATE_LABEL[state]}
        onClick={() => (st?.session_id ? nav.agent(st.session_id) : setOpen(true))}
      >
        <IconSparkle size={15} /> Chief{' '}
        <span className="v-cnt">
          <span className={'v-chief-dot' + (live ? ' on' : '')} aria-hidden="true" />
        </span>
      </button>
      {open && <ChiefDialog onClose={() => setOpen(false)} />}
    </>
  )
}

/** Over Chief's stream: its state, Start / Stop and the audit log. */
export function ChiefBar() {
  const [st, reload] = useChief()
  const { busy, start, stop } = useChiefControls(reload)
  const [audit, setAudit] = useState(false)
  const [digest, setDigest] = useState(false)
  const state = stateOf(st)
  const live = state === 'running' || state === 'starting'
  return (
    <div className="v-chief-bar" data-testid="chief-bar" data-state={state}>
      <IconSparkle size={14} />
      <span className="v-chief-what">
        <b>Chief</b> operates minbox for you: agents, tasks, requests, projects. New agents, projects, deleting, restarting the host and answers to approvals, actions and commands wait on your OK.
      </span>
      <span className="v-chief-state" data-testid="chief-state">
        {STATE_LABEL[state]}
      </span>
      {live ? (
        <button type="button" className="v-btn" data-testid="chief-stop" disabled={busy} onClick={stop}>
          <IconStop size={12} /> Stop
        </button>
      ) : (
        <button type="button" className="v-btn pri" data-testid="chief-start" disabled={busy} onClick={start}>
          <IconPlay size={12} /> Start
        </button>
      )}
      <button type="button" className="v-btn" data-testid="chief-audit-open" onClick={() => setAudit(true)}>
        <IconTasks size={12} /> Audit log
      </button>
      <button type="button" className="v-btn" data-testid="chief-digest-open" title="What minbox tells Chief about, and how often" onClick={() => setDigest(true)}>
        <IconInfo size={12} /> Digest
      </button>
      {audit && <ChiefAuditDialog onClose={() => setAudit(false)} />}
      {digest && <ChiefDigestDialog onClose={() => setDigest(false)} />}
    </div>
  )
}

/** Chief before it ever ran: what it is, and Start. */
export function ChiefDialog({ onClose }: { onClose: () => void }) {
  const [st, reload] = useChief()
  const { busy, start } = useChiefControls(reload)
  const nav = useNav()
  useEffect(() => {
    if (st?.session_id) {
      onClose()
      nav.agent(st.session_id)
    }
  }, [st?.session_id]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal label="Chief" onClose={onClose} className="w-[min(520px,100%)] p-4">
      <div className="mb-2 flex items-center gap-2 text-[15px] font-semibold">
        <IconSparkle size={16} /> Chief
      </div>
      <p className="mb-2 text-[13px]">
        Chief is an agent that operates minbox for you: it reads every project’s agents, tasks and requests, writes to agents, starts and stops them, and keeps tasks in order. Talk to it in its stream like any agent.
      </p>
      <p className="mb-3 text-[13px] opacity-80">
        It runs one Claude Code with no shell, in its own folder ({st?.dir ?? '…'}). Starting agents, creating or deleting projects and agents, restarting the terminal host, and answering an agent’s approval, action or command wait on your confirmation. Every action is in its audit log.
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" className="v-btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="v-btn pri" data-testid="chief-dialog-start" disabled={busy} onClick={start}>
          <IconPlay size={12} /> Start Chief
        </button>
      </div>
    </Modal>
  )
}

const OUTCOME_LABEL: Record<ChiefAuditEntry['outcome'], string> = {
  done: 'done',
  failed: 'failed',
  refused: 'refused',
  confirm: 'asked you',
  approved: 'you approved',
  rejected: 'you rejected',
}

/** Chief's audit log: every tool call, newest first. */
export function ChiefAuditDialog({ onClose }: { onClose: () => void }) {
  const [entries, setEntries] = useState<ChiefAuditEntry[] | null>(null)
  useEffect(() => {
    const load = () =>
      api
        .chiefAudit()
        .then((r) => setEntries(r.entries))
        .catch(() => setEntries([]))
    load()
    window.addEventListener('minbox:chief', load)
    return () => window.removeEventListener('minbox:chief', load)
  }, [])
  return (
    <Modal label="Chief audit log" onClose={onClose} className="w-[min(900px,100%)] p-4">
      <div className="mb-2 text-[15px] font-semibold">Chief’s audit log</div>
      <div className="v-chief-audit" data-testid="chief-audit">
        {entries === null ? (
          <p className="text-[13px] opacity-70">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="text-[13px] opacity-70" data-testid="chief-audit-empty">
            Chief has not done anything yet.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Tool</th>
                <th>Outcome</th>
                <th>What</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} data-testid="chief-audit-row" data-tool={e.tool} data-outcome={e.outcome}>
                  <td className="whitespace-nowrap">{new Date(e.at).toLocaleString()}</td>
                  <td>
                    <code>{e.tool}</code>
                  </td>
                  <td className={'o-' + e.outcome}>{OUTCOME_LABEL[e.outcome] ?? e.outcome}</td>
                  <td>
                    <div className="v-chief-args">{JSON.stringify(e.args)}</div>
                    <div>{e.detail}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="mt-3 flex justify-end">
        <button type="button" className="v-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}
