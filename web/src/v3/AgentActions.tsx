// The agent's actions in its stream header: the mod connection badge, Resume for an ended agent, and
// the session menu (rename, restart / resume, stop, archive, delete) that main had on
// the session rows and the terminal header. Also the agent rows' right-click / long-press menu.
import { useEffect, useRef, useState } from 'react'
import { api, type Session } from '../api'
import { useApp } from '../lib/app'
import { ModConnection } from '../components/ModConnection'
import { SessionMenu } from '../components/Sidebar'
import { IconMore } from '../components/icons'
import { MenuSep, Modal, type MenuAt } from '../components/ui'
import { agentKindLabel } from '../lib/agents'
import { AgentEnvDialog } from './AgentEnvDialog'
import { ChiefAuditDialog, ChiefMenuItems } from './Chief'
import { ChiefDigestDialog } from './ChiefDigest'

/** One element for StreamView's header row. */
export function AgentActions({ session, ctx }: { session: Session; ctx?: { at: MenuAt | null; close: () => void } }) {
  const { error } = useApp()
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [editingEnv, setEditingEnv] = useState(false)
  // Chief's stream: its audit log and digest settings open from the same menu.
  const [chiefDialog, setChiefDialog] = useState<'audit' | 'digest' | null>(null)
  const chief = session.role === 'chief'
  const chiefItems = (close: () => void) =>
    chief && <ChiefMenuItems onClose={close} onDigest={() => setChiefDialog('digest')} onAudit={() => setChiefDialog('audit')} />
  return (
    <span className="v-agent-actions" data-testid="agent-actions" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flex: 'none' }}>
      <ModConnection session={session} />
      {session.status === 'ended' && !chief && (
        <button type="button" className="v-btn pri" data-testid="agent-resume" title="Resume: start the agent again with its conversation" onClick={() => api.restartSession(session.id).catch(error)}>
          Resume
        </button>
      )}
      <button
        type="button"
        className="v-btn"
        data-testid="agent-menu"
        aria-label="Agent actions"
        title={`Agent info and actions (${session.cwd}): rename, restart, stop, archive, delete`}
        style={{ display: 'inline-flex', alignItems: 'center', padding: '3px 6px' }}
        onClick={(e) => setMenu(menu ? null : e.currentTarget)}
      >
        <IconMore size={14} />
      </button>
      <SessionMenu s={session} anchor={menu} onClose={() => setMenu(null)} onRename={() => setRenaming(true)}
        onEditEnv={() => setEditingEnv(true)}
        top={
          <>
            {chiefItems(() => setMenu(null))}
            <AgentInfo session={session} onEditEnv={() => (setMenu(null), setEditingEnv(true))} />
          </>
        }
      />
      {/* The same menu, opened by a right-click on the header's agent name. */}
      {ctx?.at && (
        <SessionMenu s={session} anchor={null} at={ctx.at} onClose={ctx.close} onRename={() => setRenaming(true)} onEditEnv={() => setEditingEnv(true)} top={
            <>
              {chiefItems(ctx.close)}
              <AgentInfo session={session} onEditEnv={() => (ctx.close(), setEditingEnv(true))} />
            </>
          }
        />
      )}
      {renaming && <RenameAgentDialog session={session} onClose={() => setRenaming(false)} />}
      {editingEnv && <AgentEnvDialog session={session} onClose={() => setEditingEnv(false)} />}
      {chiefDialog === 'audit' && <ChiefAuditDialog onClose={() => setChiefDialog(null)} />}
      {chiefDialog === 'digest' && <ChiefDigestDialog onClose={() => setChiefDialog(null)} />}
    </span>
  )
}

/** The agent's facts at the top of its ⋯ menu: kind, folder and when it started (not in the Tasks pane). */
function AgentInfo({ session, onEditEnv }: { session: Session; onEditEnv: () => void }) {
  return (
    <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 px-2.5 pb-1.5 pt-1 text-[12px]" data-testid="agent-info" style={{ maxWidth: 320 }}>
        <dt className="text-subtle">Kind</dt>
        <dd className="m-0">{agentKindLabel(session.agent)}</dd>
        <dt className="text-subtle">Folder</dt>
        <dd className="m-0 select-text break-all font-mono" title={session.cwd}>
          {session.cwd}
        </dd>
        {session.custom_agent_name && (
          <>
            <dt className="text-subtle">Custom</dt>
            <dd className="m-0" data-testid="agent-info-custom-agent" title="The custom coding agent (Settings › Coding agents) it was started from">
              {session.custom_agent_name}
              {session.custom_agent_deleted ? ' (deleted: a copy of its settings is kept)' : ''}
            </dd>
          </>
        )}
        {!!session.env_keys?.length && (
          <>
            <dt className="text-subtle">Env</dt>
            <dd className="m-0 select-text break-all font-mono" title="The agent's environment variables (values are not shown)">
              <span data-testid="agent-info-env">{session.env_keys.join(', ')}</span>{' '}
              <button type="button" data-testid="agent-info-env-edit" className="border-0 bg-transparent p-0 font-sans text-[12px] text-accent hover:underline" onClick={onEditEnv}>
                Edit
              </button>
            </dd>
          </>
        )}
        <dt className="text-subtle">Started</dt>
        <dd className="m-0">{session.created_at ? new Date(session.created_at).toLocaleDateString() : '—'}</dd>
      </dl>
      <MenuSep />
    </>
  )
}

/** Rename an agent (its session). */
export function RenameAgentDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const { error, reloadSessions } = useApp()
  const [name, setName] = useState(session.name)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const save = () => {
    const v = name.trim()
    onClose()
    if (v && v !== session.name) api.renameSession(session.id, v).then(reloadSessions).catch(error)
  }
  return (
    <Modal label="Rename agent" onClose={onClose} className="w-[min(420px,100%)] p-4">
      <div className="mb-2 text-[14px] font-semibold">Rename agent</div>
      <input
        ref={input}
        aria-label="Agent name"
        data-testid="rename-input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            save()
          }
        }}
        className="h-8 w-full rounded-sm border border-accent bg-sunken px-2 text-[14px] text-fg outline-none"
      />
      <div className="pt-2 text-[11.5px] text-subtle">↵ save · Esc cancel</div>
    </Modal>
  )
}
