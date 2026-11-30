// New message (⌘N, the sidebar's "New message" row, the palette): words to one agent, of any project.
// There is no To dropdown and no project or task to choose: minbox picks the agent from what the person
// writes (POST /api/v3/route: an @agent mention or a task id decides at once; otherwise the helper model
// reads every agent's cached profile, what it is for and what it is doing). The pick shows on the To line
// with its reason. minbox always picks the most likely agent: an unsure pick, or a guess without the
// helper (it failed, or is not installed), is marked "best guess" and is still the pick. Only with no
// agent at all does the To line ask the person to choose. "Change" opens a searchable list of every
// agent (its project beside it) for a pick by hand, which sticks until "Auto".
//
// minbox asks ROUTE_DELAY after the last key (not while an IME is composing), for the words as they are
// then; a request for older words is aborted as soon as the words change, and an answer only counts for
// the words it was asked about. Send goes to exactly the agent the To line shows. While minbox's pick is
// not for the current words (nothing picked yet, a pick in flight, or the words changed since), Send
// waits; a pick by hand keeps Send ready whatever the words. Nothing is sent before the person presses
// Send. The agent files the message under a task itself.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Project, Session } from '../api'
import { useMentions } from '../components/Mentions'
import { IconPaperclip } from '../components/icons'
import { agentKindLabel } from '../lib/agents'
import { useApp } from '../lib/app'
import { isMac } from '../lib/format'
import { defaultNewProject, rememberNewProject } from '../lib/projects'
import { ComposeFileTiles, clearFiles, fileInputHandlers, uploadIds, useComposeFiles } from '../lib/uploads'
import { v3, type RouteResult } from './data'
import { NewModeToggle, type NewMode } from './NewGoal'
import { SendKey, agentHint, useNav } from './parts'

const NEW = 'new:' // a hand pick of a new agent: NEW + the project's id

const ROUTE_DELAY = 600 // ms after the last key before minbox picks
const GUESS_BELOW = 0.5 // a pick less sure than this shows as a "best guess"

/** The agent's display name ("Chief" for Chief). */
const agentName = (a: Session) => (a.role === 'chief' ? 'Chief' : a.name || a.id)

export function NewMessageDialog({ agents, initialTo, onMode, onClose }: { agents: Session[]; initialTo?: string; onMode: (m: NewMode) => void; onClose: () => void }) {
  const { error, projects, toast, setOverlay, sessions } = useApp()
  const nav = useNav()
  const chief = (sessions ?? []).find((s) => s.role === 'chief' && !s.archived_at)
  // Every agent the message can go to: the agents, and Chief.
  const all = useMemo(() => (chief && !agents.some((a) => a.id === chief.id) ? [...agents, chief] : agents), [agents, chief])
  const agentOf = (id: string | null | undefined) => (id ? all.find((a) => a.id === id) : undefined)
  const projectName = (id: string | undefined) => (projects ?? []).find((p) => p.id === id)?.name ?? ''
  // The person's pick (an agent's id, or NEW + project); null: minbox picks from the words.
  const [manual, setManual] = useState<string | null>(initialTo && initialTo !== 'new' && initialTo !== 'auto' ? initialTo : null)
  const [picking, setPicking] = useState(false)
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  // minbox's last answer, for the words it was asked about.
  const [route, setRoute] = useState<{ text: string; res: RouteResult } | null>(null)
  const routeAbort = useRef<AbortController | null>(null)
  const routeFor = useRef<string | null>(null) // the words of the request in flight
  const [composing, setComposing] = useState(false)
  const text = body.trim()
  const fresh = route && route.text === text ? route.res : null
  const auto = manual === null
  const autoTo = auto && fresh?.session_id && agentOf(fresh.session_id) ? fresh.session_id : ''
  const newIn = manual?.startsWith(NEW) ? manual.slice(NEW.length) : ''
  const to = auto ? autoTo : newIn ? '' : manual
  const toAgent = agentOf(to)

  // minbox unreachable: the same last resort as the server's, the most recently active agent.
  const recent = useRef<Session | undefined>(undefined)
  recent.current = [...all].sort((a, b) => (b.last_activity ?? '').localeCompare(a.last_activity ?? ''))[0]
  const resolve = useCallback(
    async (t: string) => {
      routeAbort.current?.abort()
      const ac = new AbortController()
      routeAbort.current = ac
      routeFor.current = t
      try {
        const res = await v3.route(t, ac.signal)
        if (!ac.signal.aborted) setRoute({ text: t, res })
      } catch {
        if (ac.signal.aborted) return
        const res: RouteResult = recent.current
          ? { session_id: recent.current.id, confidence: 0.1, reason: 'the most recently active agent (minbox unreachable)', source: 'fallback' }
          : { session_id: '', confidence: 0, reason: 'minbox unreachable', source: 'none' }
        setRoute({ text: t, res })
      } finally {
        if (routeAbort.current === ac) routeFor.current = null
      }
    },
    [],
  )
  // The words changed: a request for the old words is dropped at once.
  useEffect(() => {
    if (routeFor.current !== null && routeFor.current !== text) {
      routeAbort.current?.abort()
      routeFor.current = null
    }
  }, [text])
  // minbox picks ROUTE_DELAY after the person stops typing, while the pick is minbox's.
  useEffect(() => {
    if (!auto || !text || composing || (route && route.text === text) || routeFor.current === text) return
    const id = window.setTimeout(() => void resolve(text), ROUTE_DELAY)
    return () => window.clearTimeout(id)
  }, [auto, text, composing, route, resolve])
  useEffect(() => () => routeAbort.current?.abort(), [])

  const compose = useComposeFiles('v3:new')
  const { files, addFiles, addPastedText, remove } = compose
  const io = fileInputHandlers(addFiles, addPastedText)
  const fileInput = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const mention = useMentions({ sessionId: toAgent ? to : null, value: body, onChange: setBody, inputRef: bodyRef, agents: false })
  const uploading = files.some((f) => f.state === 'uploading')
  const hasContent = !!text || files.some((f) => f.state === 'done')
  // The To line's state. picking: minbox's pick is not for these words yet (Send waits).
  const state: 'manual' | 'idle' | 'picking' | 'auto' | 'unsure' = !auto ? 'manual' : !text ? (hasContent ? 'unsure' : 'idle') : !fresh ? 'picking' : autoTo ? 'auto' : 'unsure'
  const guess = state === 'auto' && !!fresh && fresh.confidence < GUESS_BELOW
  const dest = !auto ? manual : autoTo
  const canSend = hasContent && !uploading && !busy && !!dest && (!!newIn || !!toAgent)

  const send = async () => {
    if (!canSend || !dest) return
    setBusy(true)
    try {
      const ups = uploadIds('v3:new')
      const pid = newIn || toAgent?.project_id || defaultNewProject(projects, toAgent)
      const m = await v3.newMessage({ to: newIn ? 'new' : dest, project_id: pid, words: text, name: newIn ? name.trim() || undefined : undefined, uploads: ups.length ? ups : undefined })
      if (pid) rememberNewProject(pid)
      clearFiles('v3:new')
      onClose()
      if (toAgent) {
        // Sent to a known agent: the person stays where they are; the toast opens the message.
        toast(`Sent to ${agentName(toAgent)}`, { action: 'View', onAction: () => nav.agent(toAgent.id, m.id) })
        return
      }
      toast('Started a new agent')
      const target = await waitSession(m.thread_id)
      if (target) nav.agent(target)
    } catch (e) {
      error(e)
      setBusy(false)
    }
  }
  const choose = (v: string) => {
    setManual(v)
    setPicking(false)
    bodyRef.current?.focus()
  }
  const backToAuto = () => {
    setManual(null)
    setPicking(false)
    bodyRef.current?.focus()
  }
  const chooseLink = (label: string) => (
    <button type="button" className="v-link v-to-act" data-testid="new-choose" aria-expanded={picking} onClick={() => setPicking((p) => !p)}>
      {label}
    </button>
  )
  const where = (a: Session) => (a.role === 'chief' ? 'every project' : projectName(a.project_id))
  return (
    <div className="v-overlay" onMouseDown={onClose} data-testid="new-message-dialog">
      <div className="v-dialog v-newmsg" role="dialog" aria-label="New message" onMouseDown={(e) => e.stopPropagation()}>
        <div className="v-dhead">
          <h3>New message</h3>
          <NewModeToggle mode="message" onMode={onMode} />
        </div>
        {projects !== null && projects.length === 0 && (
          <div className="v-rowf" data-testid="no-project">
            There is no project yet: start an agent in a folder first, then write to it.
            <button type="button" className="v-btn pri" onClick={() => setOverlay({ kind: 'new-session' })}>
              New agent…
            </button>
          </div>
        )}
        <div className="v-to" data-testid="new-to" data-state={state} data-to={dest ?? ''} aria-live="polite">
          <span className="v-to-k">To</span>
          {state === 'idle' && (
            <>
              <span className="v-to-hint">minbox picks the agent from what you write</span>
              {chooseLink('Choose agent')}
            </>
          )}
          {state === 'picking' && (
            <>
              <span className="v-to-hint v-to-busy" data-testid="new-route-picking">
                Picking an agent…
              </span>
              {chooseLink('Choose agent')}
            </>
          )}
          {state === 'auto' && toAgent && (
            <>
              <span className="v-to-who" data-testid="new-to-agent">
                <b>{agentName(toAgent)}</b>
                {where(toAgent) && <span className="v-to-proj"> · {where(toAgent)}</span>}
              </span>
              {guess && (
                <span className="v-to-guess" data-testid="new-route-guess" title="minbox is not sure about this agent: Change it if it is not the right one">
                  best guess
                </span>
              )}
              {fresh?.reason && (
                <span className="v-to-why" data-testid="new-route-reason" title={fresh.reason}>
                  {fresh.reason}
                </span>
              )}
              {chooseLink('Change')}
            </>
          )}
          {state === 'unsure' && (
            <>
              <span className="v-to-warn" data-testid="new-route-notice" role="status">
                {!text ? 'Choose the agent: minbox picks from words' : fresh?.reason === 'no agent is running' ? 'No agent is running: start one to send this' : `No agent to pick${fresh?.reason ? ` (${fresh.reason})` : ''}`}
              </span>
              {chooseLink('Choose agent')}
            </>
          )}
          {state === 'manual' && (
            <>
              <span className="v-to-who" data-testid="new-to-agent">
                {newIn ? (
                  <>
                    <b>New agent</b>
                    {projectName(newIn) && <span className="v-to-proj"> · {projectName(newIn)}</span>}
                  </>
                ) : toAgent ? (
                  <>
                    <b>{agentName(toAgent)}</b>
                    {where(toAgent) && <span className="v-to-proj"> · {where(toAgent)}</span>}
                  </>
                ) : (
                  <b>{manual}</b>
                )}
              </span>
              {chooseLink('Change')}
              <button type="button" className="v-link v-to-act" data-testid="new-auto" title="Let minbox pick the agent from what you write" onClick={backToAuto}>
                Auto
              </button>
            </>
          )}
        </div>
        {newIn && !picking && (
          <div className="v-rowf v-to-new">
            <input type="text" aria-label="Agent name" placeholder="name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
            <button type="button" className="v-link" data-testid="new-agent-options" title="Choose the agent's kind (Claude Code, Pi, OpenCode), folder and host" onClick={() => setOverlay({ kind: 'new-session', projectId: newIn })}>
              Kind, folder, host…
            </button>
          </div>
        )}
        {picking && <AgentPicker agents={all} projects={projects ?? []} current={dest ?? ''} onPick={choose} onClose={() => (setPicking(false), bodyRef.current?.focus())} />}
        <ComposeFileTiles files={files} onRemove={remove} onPutBack={(f) => (f.pasted ? (setBody((b) => b + f.pasted!.text), remove(f.key)) : undefined)} />
        <div style={{ position: 'relative' }}>
          <textarea
            autoFocus
            ref={bodyRef}
            {...mention.handlers}
            onCompositionStart={() => (setComposing(true), mention.handlers.onCompositionStart())}
            onCompositionEnd={(e) => (setComposing(false), mention.handlers.onCompositionEnd(e))}
            onPaste={io.onPaste}
            onDragOver={io.onDragOver}
            onDrop={io.onDrop}
            aria-label="Message"
            data-testid="new-body"
            placeholder="Ask or tell an agent something… minbox picks the agent from what you write (or @name it)"
            value={body}
            onKeyDown={(e) => {
              if (mention.onKeyDown(e)) return
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                void send()
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              }
            }}
          />
          {mention.popup()}
        </div>
        <div className="v-foot">
          <button type="button" className="v-attach" data-testid="attach-files" aria-label="Attach files" title="Attach files (or paste / drop them)" onClick={() => fileInput.current?.click()}>
            <IconPaperclip size={16} />
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            data-testid="attach-input"
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
          <span className="v-hide-phone">The agent files it under a task when it is work. Esc closes.</span>
          <span className="v-sp" />
          <button type="button" className="v-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="v-btn pri"
            data-testid="new-send"
            disabled={!canSend}
            onClick={() => void send()}
            title={canSend ? `Send to ${newIn ? 'a new agent' : toAgent ? agentName(toAgent) : ''} (${isMac() ? '⌘↵' : 'Ctrl+Enter'})` : state === 'picking' ? 'Waiting for minbox to pick the agent' : 'Choose the agent first'}
          >
            Send
            <SendKey />
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * "Choose agent": every agent (name, then its project, kind and title), Chief, and a new agent in each
 * project, filtered by what is typed. ↑ / ↓ move, Enter picks, Esc closes the list (not the dialog).
 */
function AgentPicker({ agents, projects, current, onPick, onClose }: { agents: Session[]; projects: Project[]; current: string; onPick: (v: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const listId = useId()
  const projectName = (id: string | undefined) => projects.find((p) => p.id === id)?.name ?? ''
  type Item = { id: string; name: string; sub: string; doing: string }
  const items: Item[] = useMemo(() => {
    const out: Item[] = agents.map((a) => {
      const hint = agentHint(agents, a)
      const sub = a.role === 'chief' ? 'every project' : [projectName(a.project_id), agentKindLabel(a.agent), hint].filter(Boolean).join(' · ')
      return { id: a.id, name: agentName(a), sub, doing: a.title ?? '' }
    })
    for (const p of projects) out.push({ id: NEW + p.id, name: 'New agent…', sub: p.name, doing: '' })
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return words.length ? out.filter((it) => words.every((w) => (it.name + ' ' + it.sub + ' ' + it.doing).toLowerCase().includes(w))) : out
  }, [agents, projects, q]) // eslint-disable-line react-hooks/exhaustive-deps
  const [active, setActive] = useState(0)
  const at = Math.min(active, Math.max(0, items.length - 1))
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [at])
  return (
    <div className="v-ap" data-testid="new-agent-picker">
      <input
        type="text"
        autoFocus
        className="v-ap-q"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={items[at] ? `${listId}-${at}` : undefined}
        aria-label="Find an agent"
        data-testid="new-agent-search"
        placeholder="Find an agent or a project…"
        value={q}
        onChange={(e) => (setQ(e.target.value), setActive(0))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown') (e.preventDefault(), setActive(Math.min(at + 1, items.length - 1)))
          else if (e.key === 'ArrowUp') (e.preventDefault(), setActive(Math.max(at - 1, 0)))
          else if (e.key === 'Enter' && items[at]) (e.preventDefault(), onPick(items[at].id))
          else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onClose())
        }}
      />
      <div className="v-ap-list" role="listbox" id={listId} aria-label="Agents" ref={listRef}>
        {items.length === 0 && <div className="v-ap-empty">No agent matches “{q.trim()}”.</div>}
        {items.map((it, i) => (
          <div
            key={it.id}
            id={`${listId}-${i}`}
            data-i={i}
            role="option"
            aria-selected={i === at}
            data-testid="new-agent-option"
            data-id={it.id}
            data-current={it.id === current ? 'true' : undefined}
            className={'v-ap-opt' + (i === at ? ' on' : '') + (it.id.startsWith(NEW) ? ' new' : '')}
            onMouseMove={() => i !== at && setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(it.id)}
          >
            <span className="v-ap-name">{it.name}</span>
            <span className="v-ap-sub">{it.sub}</span>
            {it.doing && <span className="v-ap-doing">{it.doing}</span>}
          </div>
        ))}
      </div>
    </div>
  )
}

/** The session a thread belongs to (a new agent's stream), from the sessions list. */
async function waitSession(threadId: string): Promise<string | undefined> {
  try {
    const r = await fetch('/api/threads/' + threadId)
    const th = await r.json()
    return th.session_id
  } catch {
    return undefined
  }
}
