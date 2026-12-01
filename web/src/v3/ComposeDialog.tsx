// New message (⌘N in an installed app's window, ⌃⌥N on a Mac / Alt+Shift+N elsewhere in a browser tab;
// the sidebar's "New message" row above Search; the phone's Agents header; ⌘K › New message): a message
// to one agent, written from anywhere. Two steps, no routing: minbox never picks the agent.
//
// 1. To: the agents of the sidebar, in its order (Chief is not one of them, as there), each with its
//    status dot, name and project; the field filters them as the person types (case-insensitive, each
//    word somewhere in the name or the project). ↑ / ↓ move, Enter or a click picks, Esc closes. Opened
//    on an agent's page (its stream or one of its tasks) that agent is highlighted first: Enter picks it.
// 2. The message: the stream's reply box itself (Composer: files, paste, drop, drawing, @ files, /goal,
//    "!command"), addressed to the picked agent. Its chip goes back to step 1. Send posts to the agent's
//    stream as its own reply box does, then the dialog closes on that agent's stream.
//
// The draft (words and files) is one for the dialog (DRAFT): it stays while the person switches the
// agent, and when the dialog is closed unsent; Send clears it.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Session } from '../api'
import { useApp } from '../lib/app'
import { IconClose } from '../components/icons'
import { Composer, type Outgoing } from './Composer'
import { placedOrder } from './agentOrder'
import { useAgentLists } from './AgentNav'
import { agentTasks } from './AgentTasks'
import { v3, type Board } from './data'
import { needsYouOf } from './taskState'
import { agentHint, taskOwner, useNav } from './parts'
import './compose.css'

const DRAFT = 'v3:compose'

/** Opens New message, on the agent of the page open now (if any). Settings, Slack and My issues are not
 *  V3App's screens (the dialog is V3App's): from there, the home address first. */
export function useOpenCompose() {
  const { route, navigate, setOverlay } = useApp()
  return useCallback(() => {
    const to = (route.view === 'agent' || route.view === 'task') && route.s ? route.s : undefined
    if (route.view === 'settings' || route.view === 'issues' || route.view === 'slack') navigate({ view: 'main' }, { push: true })
    setOverlay({ kind: 'compose', to })
  }, [route.view, route.s, navigate, setOverlay])
}

type Dot = { cls: string; label: string }

export function ComposeDialog({ board, initialTo, onClose }: { board: Board | null; initialTo?: string; onClose: () => void }) {
  const { projects, sessions, isPhone, error } = useApp()
  const nav = useNav()
  const { agents } = useAgentLists()
  const ordered = useMemo(() => placedOrder(agents), [agents])
  const [to, setTo] = useState<string | null>(null)
  // The agent the list highlights when it opens: the page's agent, then the one picked before.
  const [first, setFirst] = useState<string | undefined>(initialTo)
  const toAgent = to ? ordered.find((a) => a.id === to) : undefined
  const ny = useMemo(() => needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent, [board, sessions])
  const projectName = useCallback((id: string | undefined) => (projects ?? []).find((p) => p.id === id)?.name ?? '', [projects])
  const dotOf = (a: Session): Dot => {
    const waits = (ny.get(a.id)?.total ?? 0) > 0
    if (a.status === 'working') return { cls: 'd-work v-live', label: 'Working' }
    if (waits) return { cls: 'd-wait', label: 'Needs you' }
    if (a.status === 'ended') return { cls: 'd-done', label: 'Ended' }
    return { cls: 'd-idle', label: a.status === 'starting' ? 'Starting' : 'Idle' }
  }

  // The picked agent left (archived): back to the list.
  useEffect(() => {
    if (to && !toAgent && sessions !== null) setTo(null)
  }, [to, toAgent, sessions])

  // Esc that nothing inside took (a menu, the drawing, a list in the box stop it first): close.
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [onClose])

  // Step 2 opens with the focus in the box, at the end of the draft.
  useEffect(() => {
    if (!to) return
    const id = requestAnimationFrame(() => {
      const el = root.current?.querySelector<HTMLTextAreaElement>('textarea[data-composer]')
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
    return () => cancelAnimationFrame(id)
  }, [to])

  const pick = (id: string) => {
    setFirst(id)
    setTo(id)
  }
  const back = () => setTo(null)

  const send = async (o: Outgoing) => {
    const id = o.to
    const { to: _to, tasks: tids, ...rest } = o
    void _to
    try {
      await v3.send(id, { ...rest, task_id: tids[0], uploads: o.uploads.length ? o.uploads : undefined })
    } catch (e) {
      error(e)
      throw e
    }
    // After the box has cleared the draft (it does once this returns): close, on the agent's stream.
    setTimeout(() => {
      onClose()
      nav.agent(id)
    }, 0)
  }

  const title = toAgent ? `New message to ${toAgent.name}` : 'New message'
  return (
    <div
      className={'v-overlay v-cmp-ov' + (isPhone ? ' phone' : '')}
      data-testid="compose-dialog"
      data-step={toAgent ? 'write' : 'pick'}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div ref={root} className="v-dialog v-cmp" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="v-cmp-head">
          <h3>New message</h3>
          <button type="button" className="v-cmp-x" data-testid="compose-close" aria-label="Close" title="Close (Esc). The draft stays." onClick={onClose}>
            <IconClose size={16} aria-hidden />
          </button>
        </div>
        {toAgent ? (
          <Composer
            toId={toAgent.id}
            toOptions={[toAgent]}
            about={[]}
            tasks={agentTasks(board?.tasks ?? [], toAgent.id).open}
            draftKey={DRAFT}
            testid="compose-composer"
            placeholder={`Message ${toAgent.name}…`}
            onSend={send}
            onEscape={onClose}
            toChip={
              <button type="button" className="v-cmp-to" data-testid="compose-to" data-session={toAgent.id} aria-label={`To ${toAgent.name}: change the agent`} title="Change the agent" onClick={back}>
                <span className={'v-dot ' + dotOf(toAgent).cls} role="img" aria-label={dotOf(toAgent).label} />
                <span className="v-cmp-to-nm">{toAgent.name}</span>
                {projectName(toAgent.project_id) && <span className="v-cmp-to-pj">{projectName(toAgent.project_id)}</span>}
                <IconClose size={12} aria-hidden className="v-cmp-to-x" />
              </button>
            }
          />
        ) : (
          <AgentList agents={ordered} first={first} projectName={projectName} dotOf={dotOf} onPick={pick} />
        )}
      </div>
    </div>
  )
}

/** Step 1: the agents, filtered by the field; ↑ / ↓ and Enter, or a click. */
function AgentList({ agents, first, projectName, dotOf, onPick }: { agents: Session[]; first?: string; projectName: (id: string | undefined) => string; dotOf: (a: Session) => Dot; onPick: (id: string) => void }) {
  const [q, setQ] = useState('')
  const listId = useId()
  const items = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return agents
    return agents.filter((a) => {
      const hay = (a.name + ' ' + projectName(a.project_id)).toLowerCase()
      return words.every((w) => hay.includes(w))
    })
  }, [agents, q, projectName])
  const [active, setActive] = useState(() => Math.max(0, first ? agents.findIndex((a) => a.id === first) : 0))
  const at = Math.min(active, Math.max(0, items.length - 1))
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [at])
  return (
    <div className="v-cmp-pick" data-testid="compose-pick">
      <input
        type="text"
        autoFocus
        className="v-cmp-q"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={items[at] ? `${listId}-${at}` : undefined}
        aria-label="To: find an agent"
        data-testid="compose-filter"
        placeholder="To: find an agent or a project"
        autoComplete="off"
        spellCheck={false}
        value={q}
        onChange={(e) => (setQ(e.target.value), setActive(0))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'ArrowDown') (e.preventDefault(), setActive(Math.min(at + 1, items.length - 1)))
          else if (e.key === 'ArrowUp') (e.preventDefault(), setActive(Math.max(at - 1, 0)))
          else if (e.key === 'Enter' && items[at]) (e.preventDefault(), onPick(items[at].id))
        }}
      />
      <div className="v-cmp-list" role="listbox" id={listId} aria-label="Agents" ref={listRef}>
        {items.length === 0 && (
          <div className="v-cmp-empty" data-testid="compose-empty">
            {agents.length ? <>No agent matches “{q.trim()}”.</> : 'No agent is running. Start one first: Quick actions › New agent.'}
          </div>
        )}
        {items.map((a, i) => {
          const d = dotOf(a)
          const hint = agentHint(agents, a)
          return (
            <div
              key={a.id}
              id={`${listId}-${i}`}
              data-i={i}
              role="option"
              aria-selected={i === at}
              data-testid="compose-agent"
              data-session={a.id}
              className={'v-cmp-opt' + (i === at ? ' on' : '')}
              onMouseMove={() => i !== at && setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(a.id)}
            >
              <span className={'v-dot ' + d.cls} role="img" aria-label={d.label} title={d.label} />
              <span className="v-cmp-nm">{a.name}</span>
              <span className="v-cmp-pj">{[projectName(a.project_id), hint].filter(Boolean).join(' · ')}</span>
              {a.title && <span className="v-cmp-doing">{a.title}</span>}
            </div>
          )
        })}
      </div>
      <div className="v-cmp-keys" aria-hidden>
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> move
        </span>
        <span>
          <kbd>↵</kbd> write to it
        </span>
        <span>
          <kbd>Esc</kbd> close
        </span>
      </div>
    </div>
  )
}
