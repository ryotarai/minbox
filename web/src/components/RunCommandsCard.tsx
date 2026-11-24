import { useEffect, useState } from 'react'
import type { Message, RunCommand } from '../api'
import { useApp } from '../lib/app'
import { v3 } from '../v3/data'
import { IconCheck, IconChevronDown, IconChevronRight, IconClose, IconStop, IconTerminal } from './icons'
import { cx } from './ui'

// Commands an agent asks the person to run (send_message `commands`): each with Allow and Deny, plus
// Allow all and Deny all. Only what the server stored runs (the request names the commands by id);
// after a run the card shows the exit code and the output (collapsed), and says when the agent has
// the results. A running command has Stop (its queued followers are skipped with it); a queued one
// has Skip.

function duration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

type CardState = 'Waiting' | 'Running' | 'Done' | 'Stopped' | 'Denied'

function cardState(cs: RunCommand[]): CardState {
  if (cs.some((c) => c.state === 'pending')) return 'Waiting'
  if (cs.some((c) => c.state === 'allowed' || c.state === 'running')) return 'Running'
  if (cs.every((c) => c.state === 'denied')) return 'Denied'
  if (cs.some((c) => c.stop)) return 'Stopped'
  return 'Done'
}

function statusOf(c: RunCommand): { text: string; bad: boolean } {
  switch (c.state) {
    case 'pending':
      return { text: 'Waiting for you', bad: false }
    case 'allowed':
      return { text: 'Allowed · queued', bad: false }
    case 'running':
      return { text: 'Running…', bad: false }
    case 'denied':
      return { text: 'Denied · not run', bad: false }
  }
  if (c.stop === 'skipped') return { text: 'Skipped · not run', bad: false }
  if (c.stop === 'stopped')
    return { text: `Stopped after ${duration(c.duration_ms)}${c.exit_code === -1 ? '' : ` · exit ${c.exit_code}`}`, bad: true }
  if (c.error) return { text: c.error, bad: true }
  if (c.timed_out) return { text: 'Timed out and was killed', bad: true }
  return { text: `Exit ${c.exit_code} · ${duration(c.duration_ms)}`, bad: c.exit_code !== 0 }
}

/** inline: the agent stream's flat look (a plain card; Allow as the solid button, Deny in red). */
export function RunCommandsCard({ m, phone, onDecided, inline }: { m: Message; phone?: boolean; onDecided?: (body: { allow?: string[]; deny?: string[] }) => void; inline?: boolean }) {
  const app = useApp()
  const [local, setLocal] = useState<{ from: RunCommand[]; cmds: RunCommand[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState<Set<string>>(() => new Set())
  const server = m.run_commands ?? []
  // The answer of our own request until the stream brings a newer copy of the message.
  const cmds = local && local.from === server ? local.cmds : server
  if (cmds.length === 0) return null
  const pending = cmds.filter((c) => c.state === 'pending').map((c) => c.id)
  const state = cardState(cmds)
  const reported = cmds.every((c) => c.state === 'pending' || c.reported) && cmds.some((c) => c.reported)

  const decide = async (body: { allow?: string[]; deny?: string[] }) => {
    if (busy) return
    setBusy(true)
    try {
      const r = await v3.decideCommands(m.id, body)
      setLocal({ from: server, cmds: r.run_commands })
      onDecided?.(body)
    } catch (e) {
      app.error(e)
    } finally {
      setBusy(false)
    }
  }
  // Stop a running command (the queued ones after it are skipped) or skip a queued one.
  const stop = async (id: string) => {
    setStopping((s) => new Set(s).add(id))
    try {
      const r = await v3.stopCommand(m.id, id)
      setLocal({ from: server, cmds: r.run_commands })
    } catch (e) {
      app.error(e)
      setStopping((s) => {
        const n = new Set(s)
        n.delete(id)
        return n
      })
    }
  }

  const frame = state === 'Waiting' ? 'border-wait/45 bg-card' : state === 'Denied' ? 'border-line bg-surface' : 'border-sel bg-carddim'
  const chip = {
    Waiting: 'border border-wait text-wait',
    Running: 'bg-work/14 text-work',
    Done: 'bg-ok/14 text-ok',
    Stopped: 'bg-danger/12 text-danger',
    Denied: 'bg-sel text-muted',
  }[state]
  const btn = phone ? 'min-h-11 px-4 text-[14px]' : 'h-[30px] px-2.5 text-[12.5px]'

  return (
    <div
      className={inline ? 'v-blk v-cmdcard' : cx('mt-2 flex flex-col gap-2.5 rounded-xl border p-3.5', frame, phone && 'rounded-[14px]')}
      data-testid="run-commands"
      data-state={state}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={inline ? 'v-blk-h' : 'flex items-center gap-2'}>
        <IconTerminal size={14} />
        <span className={inline ? undefined : 'text-[11px] font-bold uppercase tracking-[0.06em] text-muted'}>
          {cmds.length === 1 ? 'Command to run' : `${cmds.length} commands to run`}
        </span>
        <span className="flex-1" />
        <span data-testid="run-commands-state" className={cx('box-border flex h-5 items-center rounded-full px-2 text-[11px] font-semibold tracking-normal', chip)}>
          {state}
        </span>
      </div>
      {state === 'Waiting' && <div className="text-[12.5px] text-muted">Runs on the agent’s host with sh -c, only what you allow, one after another. The output goes back to the agent.</div>}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {cmds.map((c) => (
          <CommandRow
            key={c.id}
            c={c}
            phone={phone}
            inline={inline}
            busy={busy}
            stopping={stopping.has(c.id)}
            queuedAfter={c.state === 'running' ? cmds.filter((x) => x.state === 'allowed').length : 0}
            onAllow={() => void decide({ allow: [c.id] })}
            onDeny={() => void decide({ deny: [c.id] })}
            onStop={() => void stop(c.id)}
          />
        ))}
      </ol>
      {pending.length > 0 && (
        <div className={cx('flex flex-wrap items-center gap-2', !phone && !inline && 'border-t border-sel pt-2')}>
          {pending.length > 1 && (
            <button
              type="button"
              className={cx('v-btn pri inline-flex items-center gap-1.5', phone && 'min-h-11 flex-1 justify-center text-[14px]')}
              data-testid="run-commands-allow-all"
              disabled={busy}
              onClick={() => void decide({ allow: pending })}
            >
              <IconCheck size={14} /> Allow all
            </button>
          )}
          {pending.length > 1 && (
            <button
              type="button"
              className={cx('rounded-[6px] border border-linestrong bg-transparent text-fg2 hover:bg-raised', btn, phone && 'flex-1')}
              data-testid="run-commands-deny-all"
              disabled={busy}
              onClick={() => void decide({ deny: pending })}
            >
              Deny all
            </button>
          )}
          <span className="flex-1" />
          <span className="text-[11.5px] text-subtle">{pending.length === 1 ? '1 waits for you' : `${pending.length} wait for you`}</span>
        </div>
      )}
      {reported && (
        <div className="text-[12px] text-subtle" data-testid="run-commands-reported">
          Results sent to the agent
        </div>
      )}
    </div>
  )
}

/** Ticks every second while on, for a running command's elapsed time. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [on])
  return now
}

function CommandRow({
  c,
  phone,
  inline,
  busy,
  stopping,
  queuedAfter,
  onAllow,
  onDeny,
  onStop,
}: {
  c: RunCommand
  phone?: boolean
  inline?: boolean
  busy: boolean
  stopping: boolean
  queuedAfter: number
  onAllow: () => void
  onDeny: () => void
  onStop: () => void
}) {
  const [open, setOpen] = useState(false)
  const running = c.state === 'running'
  const now = useNow(running)
  let st = statusOf(c)
  if (running && stopping) st = { text: 'Stopping…', bad: false }
  else if (running && c.started_at) st = { text: `Running… ${clock(now - Date.parse(c.started_at))}`, bad: false }
  const done = c.state === 'done'
  const lines = c.output ? c.output.replace(/\n$/, '').split('\n').length : 0
  const btn = phone ? 'min-h-11 px-4 text-[14px] flex-1' : 'h-[28px] px-2.5 text-[12.5px]'
  return (
    <li className={inline ? 'v-cmdrow' : 'flex min-w-0 flex-col gap-1.5 rounded-lg border border-line2 bg-sunken px-3 py-2'} data-testid="run-command" data-state={c.state} data-stop={c.stop ?? ''} data-command-id={c.id}>
      {c.description && <div className={cx('font-[600] text-fg', phone ? 'text-[15px]' : 'text-[13.5px]')}>{c.description}</div>}
      <pre
        data-testid="run-command-line"
        className={cx('m-0 whitespace-pre-wrap break-all font-mono text-fg', phone ? 'text-[13px]' : 'text-[12.5px]', (c.state === 'denied' || c.stop === 'skipped') && 'text-subtle line-through')}
      >
        <span className="text-subtle">$ </span>
        {c.command}
      </pre>
      <div className="min-w-0 break-all text-[11.5px] text-subtle" data-testid="run-command-cwd">
        in {c.cwd}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span
          data-testid="run-command-status"
          role={running ? 'timer' : undefined}
          className={cx('inline-flex items-center gap-1.5 text-[12px] tabular-nums', st.bad ? 'text-danger' : c.state === 'done' && !c.stop ? 'text-ok' : running ? 'text-work' : 'text-subtle')}
        >
          {running && <span aria-hidden className={cx('size-1.5 rounded-full bg-work', !stopping && 'animate-pulse')} />}
          {st.text}
        </span>
        {c.stop && c.stopped_by ? (
          <span className="text-[11px] text-faint">by {c.stopped_by}</span>
        ) : (
          c.decided_by && c.state !== 'pending' && <span className="text-[11px] text-faint">by {c.decided_by}</span>
        )}
        <span className="flex-1" />
        {done && c.output && (
          <button
            type="button"
            data-testid="run-command-toggle"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className={cx('inline-flex items-center gap-1 border-0 bg-transparent p-0 text-[12px] text-accent', phone && 'min-h-10')}
          >
            {open ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
            {open ? 'Hide output' : `Output (${lines} line${lines === 1 ? '' : 's'})`}
          </button>
        )}
        {running && (
          <button
            type="button"
            data-testid="run-command-stop"
            disabled={stopping}
            onClick={onStop}
            title={queuedAfter > 0 ? `Stop it; the ${queuedAfter} queued after it are skipped` : 'Stop it: SIGTERM, then SIGKILL after 3 s'}
            aria-label={queuedAfter > 0 ? `Stop this command and skip the ${queuedAfter} queued after it` : 'Stop this command'}
            className={cx(
              'inline-flex items-center justify-center gap-1 rounded-[6px] border border-danger/50 bg-danger/10 font-semibold text-danger hover:bg-danger/20 disabled:opacity-60',
              btn,
            )}
          >
            <IconStop size={13} /> {stopping ? 'Stopping…' : queuedAfter > 0 ? `Stop · skip ${queuedAfter} queued` : 'Stop'}
          </button>
        )}
        {c.state === 'allowed' && (
          <button
            type="button"
            data-testid="run-command-skip"
            disabled={stopping}
            onClick={onStop}
            aria-label="Skip this queued command"
            className={cx('inline-flex items-center justify-center gap-1 rounded-[6px] border border-linestrong bg-transparent text-fg2 hover:bg-raised disabled:opacity-60', btn)}
          >
            <IconClose size={13} /> Skip
          </button>
        )}
        {c.state === 'pending' && (
          <span className={cx('flex items-center gap-1.5', phone && 'w-full')}>
            <button
              type="button"
              data-testid="run-command-allow"
              disabled={busy}
              onClick={onAllow}
              className={inline ? 'v-kbtn go' : cx('inline-flex items-center justify-center gap-1 rounded-[6px] border border-ok/50 bg-ok/10 font-semibold text-ok hover:bg-ok/20', btn)}
            >
              <IconCheck size={13} /> Allow
            </button>
            <button
              type="button"
              data-testid="run-command-deny"
              disabled={busy}
              onClick={onDeny}
              className={inline ? 'v-kbtn deny' : cx('inline-flex items-center justify-center gap-1 rounded-[6px] border border-linestrong bg-transparent text-fg2 hover:bg-raised', btn)}
            >
              <IconClose size={13} /> Deny
            </button>
          </span>
        )}
      </div>
      {done && !c.output && c.stop !== 'skipped' && <span className="text-[12px] text-subtle">No output</span>}
      {done && c.output && open && (
        <pre data-testid="run-command-output" className="m-0 max-h-[50vh] overflow-auto whitespace-pre-wrap break-all rounded-md bg-raised p-2 font-mono text-[12px] text-fg2">
          {c.output}
        </pre>
      )}
      {done && c.truncated && open && <span className="text-[11.5px] text-subtle">The middle of the output was cut (64 KB kept)</span>}
      {c.stop === 'stopped' && open && <span className="text-[11.5px] text-subtle">Output until it was stopped</span>}
    </li>
  )
}
