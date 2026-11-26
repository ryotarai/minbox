// An agent's panes, shared by its page (StreamView) and the Inbox with a task selected (the task's
// agent): the header's terminal / shell / files buttons, and the panes themselves (side by side after
// the stream on a desktop or tablet; on a phone one at a time, the agent's sheet with its Tasks tab).
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '../api'
import { useApp } from '../lib/app'
import { agentKindLabel } from '../lib/agents'
import { IconAgentKind, IconBack, IconFiles, IconShell } from '../components/icons'
import { TerminalPane } from '../components/TerminalPane'
import { ShellPane } from '../components/ShellPane'
import { FilesPane } from '../components/FilesPane'
import { keyHint } from '../lib/shortcuts'
import { useContextMenu } from '../components/ContextMenu'
import { AgentActions } from './AgentActions'
import { agentHint } from './parts'
import { UsageLimits } from './UsageLimits'
import { Resizer, type PaneKind, type SidePane } from './layout'
import { PaneFloat } from './PaneFloat'
import type { SideCtl } from './StreamView'
import { useLive, v3, type Stream } from './data'

const STATE_TITLE: Record<string, string> = { 'in a turn': 'Working', ended: 'Ended', starting: 'Starting', idle: 'Idle' }

/** The header's agent: its state, its name (right-click: its ⋯ menu), its kind and host, its actions.
 *  onOpen: a task is shown in place of the stream; the name is a plain link to the agent's stream. */
export function AgentHeadline({ sess, onOpen, compact = false }: { sess: Session; onOpen?: () => void; /** A line in another header (the Inbox's detail bar): no usage limits. */ compact?: boolean }) {
  const { sessions } = useApp()
  // Right-click on the agent's name in the header: its ⋯ menu.
  const nameMenu = useContextMenu()
  const state = sess.status === 'working' ? 'in a turn' : sess.status === 'ended' ? 'ended' : sess.status === 'starting' ? 'starting' : 'idle'
  const hint = agentHint(sessions ?? [], sess)
  return (
    <>
      <span className={'v-dot ' + (sess.status === 'working' ? 'd-work v-live' : sess.status === 'ended' ? 'd-done' : 'd-idle')} data-testid="agent-state" data-state={state} title={STATE_TITLE[state]} aria-label={state} role="img" />
      <h2 data-testid="agent-name" className="v-tline" title={sess.title || undefined} {...nameMenu.props}>
        {onOpen ? (
          <button type="button" className="v-hl-open" data-testid="agent-open-stream" title={`Open ${sess.name}'s stream`} onClick={onOpen}>
            {sess.name}
          </button>
        ) : (
          <span>{sess.name}</span>
        )}
        {hint && <small className="v-hint">· {hint}</small>}
      </h2>
      <span className="v-hide-phone v-kind" style={{ color: 'var(--mb-subtle)', fontSize: 12 }} title={[agentKindLabel(sess.agent), sess.host_name].filter(Boolean).join(' · ')}>
        {agentKindLabel(sess.agent)}
        {sess.host_name ? ' · ' + sess.host_name : ''}
      </span>
      {!compact && (sess.agent || 'claude') === 'claude' && sess.kind !== 'shell' && <UsageLimits className="v-hide-phone" />}
      <AgentActions session={sess} ctx={nameMenu} />
    </>
  )
}

/** The header's buttons: the agent's terminal, its shell (not a plain shell's, not an ended agent's), its files (not on a phone). */
export function AgentPaneToggles({ sess, side }: { sess: Session; side: SideCtl }) {
  const on = (p: PaneKind) => (side.floats[p].float ? side.floats[p].open : side.shown.includes(p))
  return (
    <>
      <button
        type="button"
        className={'v-btn' + (on('terminal') ? ' pri' : '')}
        data-testid="terminal-toggle"
        data-float-keep
        data-agent={sess.agent || 'claude'}
        data-session={sess.id}
        aria-pressed={on('terminal')}
        aria-label={`${on('terminal') ? 'Hide' : 'Show'} ${agentKindLabel(sess.agent)} terminal`}
        title={`${on('terminal') ? 'Hide' : 'Show'} the ${agentKindLabel(sess.agent)} terminal${keyHint('terminal')}`}
        style={{ display: 'inline-flex', alignItems: 'center' }}
        onClick={() => side.toggle('terminal')}
      >
        <IconAgentKind kind={sess.agent} size={14} />
      </button>
      {sess.kind !== 'shell' && sess.status !== 'ended' && (
        <button
          type="button"
          className={'v-btn' + (on('shell') ? ' pri' : '')}
          data-testid="shell-toggle"
          data-float-keep
          aria-pressed={on('shell')}
          aria-label={on('shell') ? 'Hide shell' : 'Open shell'}
          title={on('shell') ? `Hide the shell${keyHint('shell')}` : `Open shell: a shell in this agent's folder${keyHint('shell')}`}
          style={{ display: 'inline-flex', alignItems: 'center' }}
          onClick={() => side.toggle('shell')}
        >
          <IconShell size={14} />
        </button>
      )}
      <button
        type="button"
        className={'v-btn v-hide-phone' + (on('files') ? ' pri' : '')}
        data-testid="files-toggle"
        data-float-keep
        aria-pressed={on('files')}
        aria-label={on('files') ? 'Hide files' : 'Show files'}
        title={on('files') ? `Hide the files${keyHint('files')}` : `Files: the agent's folder as a tree${keyHint('files')}`}
        style={{ display: 'inline-flex', alignItems: 'center' }}
        onClick={() => side.toggle('files')}
      >
        <IconFiles size={14} />
      </button>
    </>
  )
}

/**
 * The agent's panes after its column. Phone: the pane open (or, as the sheet, #…&tab=tasks, the Tasks
 * tab first) full screen, with tabs; with no agent the Tasks tab alone.
 * Desktop and tablet: each pane open on its own (terminal | shell | files), with its edge on the
 * column's side and its own × in its header; the terminal, the shell and the files, unless docked, float
 * over them (PaneFloat, one at a time).
 */
export function AgentSidePanes({
  sess,
  side,
  sheet,
  tasksList,
  closeLabel,
  closeTitle,
  threadId,
  draftKey,
}: {
  sess: Session | undefined
  side: SideCtl
  sheet: boolean
  /** The sheet's Tasks tab. */
  tasksList: ReactNode
  /** The sheet's ‹ (back to the column). */
  closeLabel: string
  closeTitle: string
  /** The agent's stream (the files refresh when it moves); the Files pane waits for it. */
  threadId: string | undefined
  /** Where the files' @ mentions go. */
  draftKey: string
}) {
  const { isPhone, navigate, goBack } = useApp()
  // Phone: one pane at a time, full screen (the sheet's tab): 'tasks' when none.
  const pane = (sess ? side.shown[0] ?? 'tasks' : 'tasks') as SidePane
  if (isPhone)
    return pane !== 'tasks' || sheet ? (
      <aside className="v-side wide" data-testid="agent-side" data-sheet={sheet || undefined} data-session={sess?.id}>
        <div className="v-tabs2">
          {sheet && (
            <button type="button" className="v-sheetx" data-testid="agent-sheet-close" aria-label={closeLabel} title={closeTitle} onClick={() => (side.only('tasks'), goBack({ tab: 'inbox' }))}>
              <IconBack size={18} />
            </button>
          )}
          {(sess ? (['tasks', 'terminal', 'shell', 'files'] as const) : (['tasks'] as const)).map((p) => (
            <button type="button" key={p} className={pane === p ? 'on' : ''} data-testid={'pane-' + p} onClick={() => (side.only(p), p === 'tasks' && !sheet ? navigate({ tab: 'tasks' }, { push: true }) : undefined)} disabled={p === 'shell' && sess?.kind === 'shell'}>
              {p === 'tasks' ? 'Tasks' : p === 'terminal' ? 'Terminal' : p === 'shell' ? 'Shell' : 'Files'}
            </button>
          ))}
        </div>
        {pane === 'tasks' && sheet && <div style={{ padding: '0 16px 16px', overflow: 'auto' }}>{tasksList}</div>}
        {sess && pane === 'terminal' && (
          <div style={{ flex: 1, minHeight: 420 }}>
            <TerminalPane session={sess} onClose={() => side.only('tasks')} />
          </div>
        )}
        {sess && pane === 'shell' && (
          <div style={{ flex: 1, minHeight: 420 }}>
            <ShellPane session={sess} onClose={() => side.only('tasks')} />
          </div>
        )}
        {sess && pane === 'files' && threadId !== undefined && (
          <div style={{ flex: 1, minHeight: 420, overflow: 'hidden' }}>
            <FilesPane session={sess} threadId={threadId} draftKey={draftKey} onClose={() => side.only('tasks')} />
          </div>
        )}
      </aside>
    ) : null
  if (!sess) return null
  return (
    <>
      {side.shown.map((p) => (
        <Fragment key={p}>
          <Resizer testid={'side-resizer-' + p} className="v-rz-side" measure={() => document.querySelector<HTMLElement>(`[data-side-pane="${p}"]`)?.offsetWidth ?? 300} onDrag={side.drag(p)} />
          <aside className="v-side wide v-agside" data-testid={'side-' + p} data-side-pane={p} data-session={sess.id} style={{ width: side.widths[p] }}>
            <div style={{ flex: 1, minHeight: 0, overflow: p === 'files' ? 'hidden' : undefined }}>
              {/* A plain shell's terminal is its page: it never floats. */}
              {p === 'terminal' && (
                <TerminalPane session={sess} onClose={() => side.close('terminal')} mode={sess.kind === 'shell' ? undefined : 'pane'} onMode={() => side.floats.terminal.setMode('float')} />
              )}
              {p === 'shell' && <ShellPane session={sess} onClose={() => side.close('shell')} mode="pane" onMode={() => side.floats.shell.setMode('float')} />}
              {p === 'files' && threadId !== undefined && <FilesPane session={sess} threadId={threadId} draftKey={draftKey} onClose={() => side.close('files')} mode="pane" onMode={() => side.floats.files.setMode('float')} />}
            </div>
          </aside>
        </Fragment>
      ))}
      {side.floats.terminal.float && sess.kind !== 'shell' && (
        <PaneFloat key={'terminal:' + sess.id} kind="terminal" label={agentKindLabel(sess.agent) + ' terminal'} sess={sess} open={side.floats.terminal.open} width={side.floats.terminal.width} onClose={side.floats.terminal.close} onResize={side.floats.terminal.resize}>
          {(termRef) => <TerminalPane session={sess} onClose={side.floats.terminal.close} mode="float" onMode={() => side.floats.terminal.setMode('pane')} termRef={termRef} />}
        </PaneFloat>
      )}
      {side.floats.shell.float && sess.kind !== 'shell' && sess.status !== 'ended' && (
        <PaneFloat key={'shell:' + sess.id} kind="shell" label="Shell" sess={sess} open={side.floats.shell.open} width={side.floats.shell.width} onClose={side.floats.shell.close} onResize={side.floats.shell.resize}>
          {(termRef) => <ShellPane session={sess} onClose={side.floats.shell.close} mode="float" onMode={() => side.floats.shell.setMode('pane')} termRef={termRef} />}
        </PaneFloat>
      )}
      {side.floats.files.float && threadId !== undefined && (
        <PaneFloat key={'files:' + sess.id} kind="files" label="Files" sess={sess} open={side.floats.files.open} width={side.floats.files.width} onClose={side.floats.files.close} onResize={side.floats.files.resize}>
          {() => <FilesPane session={sess} threadId={threadId} draftKey={draftKey} onClose={side.floats.files.close} mode="float" onMode={() => side.floats.files.setMode('pane')} />}
        </PaneFloat>
      )}
    </>
  )
}

/**
 * The selected task's agent's panes beside the Inbox (desktop and tablet): its terminal, shell and files,
 * docked after the Inbox or floating over it, as on the agent's page. The agent's stream thread is
 * fetched for the Files pane (its tree refreshes when the stream moves) while the files show (floating,
 * from the first time they show on: hidden, the float keeps its tree).
 */
export function TaskAgentPanes({ sess, side, draftKey }: { sess: Session; side: SideCtl; draftKey: string }) {
  const filesShown = side.shown.includes('files') || side.floats.files.open
  const [filesFloated, setFilesFloated] = useState<string | null>(null)
  useEffect(() => {
    if (side.floats.files.open) setFilesFloated(sess.id)
  }, [sess.id, side.floats.files.open])
  const [stream] = useLive<Stream>(filesShown || (side.floats.files.float && filesFloated === sess.id) ? sess.id : null, () => v3.stream(sess.id))
  return <AgentSidePanes sess={sess} side={side} sheet={false} closeLabel="Back to the Inbox" closeTitle="Back" threadId={stream?.stream_thread_id} draftKey={draftKey} tasksList={null} />
}
