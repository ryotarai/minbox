// Most-recently-used switchers (as Dia's / Arc's Ctrl+Tab): one for the agents, one for the tasks.
//
// Keys: browsers keep Ctrl+Tab for their own tabs (Chrome, Safari, Firefox, Arc and Dia never hand it
// to the page), and Ctrl+` is the agent's shell here, so the switchers hold Option (Alt):
//   ⌥Tab  the agents (All agents too), most recent first. Alt+W does the same where Alt+Tab is the
//         system's (Windows, Linux); Ctrl+Tab too, in a window that hands it to the page.
//   ⌥Q    the tasks the person opened, of every agent and project.
// The keys are matched by their place on the keyboard (e.code), so a JIS or AZERTY keyboard has them
// in the same spot. A quick press and release flips to the previous item without showing anything; held
// a moment, the list shows (5 items); each Tab / Q moves to an older one, Shift goes back, releasing the
// modifier opens the highlighted one, Esc leaves things as they are. They work from anywhere: the
// reply box (Option+Q types no œ), the terminal (the key never reaches it).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../api'
import { useApp } from '../lib/app'
import { agentKindLabel } from '../lib/agents'
import { isMac } from '../lib/format'
import { IconTasks } from '../components/icons'
import type { BoardTask } from './data'
import { StatusDot, statusLabel, useNav } from './parts'

const SHOWN = 5
const KEEP = 30
const DELAY = 150
const ALL = '@all'

type AgentEntry = { id: string }
type TaskEntry = { id: string; title: string; s: string | null; project_id: string }
type Kind = 'agents' | 'tasks'

const KEY: Record<Kind, string> = { agents: 'minbox:mru-agents', tasks: 'minbox:mru-tasks' }

function load<T>(kind: Kind): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY[kind]) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
function save(kind: Kind, list: unknown[]) {
  try {
    localStorage.setItem(KEY[kind], JSON.stringify(list.slice(0, KEEP)))
  } catch {
    /* storage off: this page's memory only */
  }
}

/** The keys shown in the help, for this platform. */
export const switcherKeys = () => (isMac() ? { agents: '⌥Tab', tasks: '⌥Q' } : { agents: 'Alt+W', tasks: 'Alt+Q' })

/** Which switcher a key opens or steps (null: not one of ours). */
function switcherOf(e: KeyboardEvent): { kind: Kind; hold: 'Alt' | 'Control' } | null {
  if (e.metaKey) return null
  if (e.altKey && !e.ctrlKey) {
    if (e.code === 'Tab' || e.code === 'KeyW') return { kind: 'agents', hold: 'Alt' }
    if (e.code === 'KeyQ') return { kind: 'tasks', hold: 'Alt' }
  }
  if (e.ctrlKey && !e.altKey && e.code === 'Tab') return { kind: 'agents', hold: 'Control' }
  return null
}

type Item = { key: string; go: () => void; render: React.ReactNode; label: string }

type Open = { kind: Kind; hold: 'Alt' | 'Control'; items: Item[]; i: number; shown: boolean }

export function Switcher({ view, projectId, tasks, unread }: { view: string; projectId: string; tasks: BoardTask[]; unread: Record<string, { unread: number; needs_you: number }> }) {
  const app = useApp()
  const { route, sessions, navigate, overlay } = app
  const nav = useNav()
  const [agentsMru, setAgentsMru] = useState<AgentEntry[]>(() => load<AgentEntry>('agents'))
  const [tasksMru, setTasksMru] = useState<TaskEntry[]>(() => load<TaskEntry>('tasks'))
  const [open, setOpenState] = useState<Open | null>(null)
  // The keys read it at once: a quick press and release may come before React renders.
  const openRef = useRef(open)
  const setOpen = (v: Open | null | ((x: Open | null) => Open | null)) => {
    openRef.current = typeof v === 'function' ? v(openRef.current) : v
    setOpenState(openRef.current)
  }
  const timer = useRef<number | undefined>(undefined)

  const byId = useMemo(() => new Map((sessions ?? []).map((s) => [s.id, s])), [sessions])
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])

  // ---- record what becomes selected (a click, a link, a key, a notification: every path ends in the route) ----
  const curAgent = view === 'agent' && route.s ? route.s : view === 'alltasks' ? ALL : null
  const curTask = (view === 'agent' || view === 'alltasks') && route.k ? route.k : null
  // In the same commit as the route (a layout effect), so a key pressed right after the page shows sees it.
  useLayoutEffect(() => {
    if (!curAgent) return
    setAgentsMru((l) => {
      if (l[0]?.id === curAgent) return l
      const next = [{ id: curAgent }, ...l.filter((x) => x.id !== curAgent)]
      save('agents', next)
      return next
    })
  }, [curAgent])
  const curTaskInfo = curTask ? taskById.get(curTask) : undefined
  useLayoutEffect(() => {
    if (!curTask) return
    const s = view === 'agent' ? route.s : null
    setTasksMru((l) => {
      const was = l.find((x) => x.id === curTask)
      const title = curTaskInfo?.title ?? was?.title ?? ''
      const project_id = curTaskInfo?.project_id ?? was?.project_id ?? ''
      if (l[0]?.id === curTask && was?.title === title && was.s === (s ?? was.s)) return l
      const next = [{ id: curTask, title, s: s ?? was?.s ?? null, project_id }, ...l.filter((x) => x.id !== curTask)]
      save('tasks', next)
      return next
    })
  }, [curTask, view, route.s, curTaskInfo?.title]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- forget the gone: archived or deleted agents; tasks the Board of their project no longer lists ----
  useEffect(() => {
    if (sessions === null) return
    setAgentsMru((l) => {
      const next = l.filter((x) => x.id === ALL || (byId.has(x.id) && !byId.get(x.id)!.archived_at))
      if (next.length === l.length) return l
      save('agents', next)
      return next
    })
  }, [sessions, byId])
  // Only a Board of one project that has loaded (its tasks all of it): one being swapped for another
  // project's must not drop the new project's tasks.
  useEffect(() => {
    if (!projectId || tasks.length === 0 || tasks.some((t) => t.project_id !== projectId)) return
    setTasksMru((l) => {
      const next = l
        .filter((x) => x.project_id !== projectId || taskById.has(x.id))
        .map((x) => {
          const t = taskById.get(x.id)
          return t && t.title !== x.title ? { ...x, title: t.title } : x
        })
      if (next.length === l.length && next.every((x, i) => x === l[i])) return l
      save('tasks', next)
      return next
    })
  }, [tasks, taskById, projectId])

  // ---- the lists, most recent first; the current one (when it is first) is where the highlight starts from ----
  const agentItems = (): { items: Item[]; cur: string | null } => {
    const items: Item[] = []
    for (const x of agentsMru) {
      if (x.id === ALL) {
        items.push({
          key: ALL,
          label: 'All agents',
          go: () => navigate({ view: 'alltasks', s: null, k: null, m: null, tab: 'inbox' }, { push: true }),
          render: (
            <>
              <span className="flex w-4 shrink-0 justify-center text-muted">
                <IconTasks size={13} />
              </span>
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium">All agents</span>
              <span className="shrink-0 text-[12px] text-subtle">every agent&apos;s tasks</span>
            </>
          ),
        })
        continue
      }
      const a = byId.get(x.id)
      if (!a || a.archived_at) continue
      items.push({ key: a.id, label: a.name, go: () => navigate({ view: 'agent', s: a.id, m: null, tab: a.kind === 'shell' ? 'terminal' : 'inbox' }, { push: true }), render: <AgentLine a={a} counts={unread[a.id]} /> })
    }
    return { items, cur: curAgent }
  }
  const taskItems = (): { items: Item[]; cur: string | null } => {
    const items: Item[] = []
    for (const x of tasksMru) {
      const t = taskById.get(x.id)
      const title = t?.title ?? x.title
      if (!title) continue
      const owner = x.s && byId.get(x.s) && !byId.get(x.s)!.archived_at ? x.s : null
      items.push({
        key: x.id,
        label: title,
        go: () => (owner ? navigate({ view: 'agent', s: owner, k: x.id, m: null, tab: 'inbox' }, { push: true }) : nav.task(x.id)),
        render: <TaskLine title={title} t={t} agent={owner ? byId.get(owner)!.name : undefined} />,
      })
    }
    return { items, cur: curTask }
  }

  const listsRef = useRef({ agentItems, taskItems })
  listsRef.current = { agentItems, taskItems }
  const blockedRef = useRef(false)
  blockedRef.current = !!overlay

  const close = () => {
    window.clearTimeout(timer.current)
    setOpen(null)
  }
  const commit = (o: Open | null, i?: number) => {
    close()
    const it = o?.items[i ?? o.i]
    if (it) it.go()
  }
  const commitRef = useRef(commit)
  commitRef.current = commit

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const o = openRef.current
      if (o) {
        // Open: our keys step, Esc cancels, Enter opens; anything else is swallowed while it shows.
        const sw = switcherOf(e)
        if (e.key === 'Escape') {
          stop(e)
          close()
          return
        }
        if (e.key === 'Enter') {
          stop(e)
          commitRef.current(o)
          return
        }
        if (sw && sw.kind === o.kind) {
          stop(e)
          const n = o.items.length
          const i = (o.i + (e.shiftKey ? -1 : 1) + n) % n
          setOpen({ ...o, i })
          return
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          stop(e)
          const n = o.items.length
          setOpen({ ...o, i: (o.i + (e.key === 'ArrowUp' ? -1 : 1) + n) % n })
          return
        }
        // The hold key released without a keyup we saw (another window took it): open the highlight.
        if (!(o.hold === 'Alt' ? e.altKey : e.ctrlKey)) {
          commitRef.current(o)
          return
        }
        if (e.key !== 'Alt' && e.key !== 'Control' && e.key !== 'Shift') stop(e)
        return
      }
      if (e.isComposing || e.repeat) return
      const sw = switcherOf(e)
      if (!sw || blockedRef.current) return
      stop(e)
      const { items, cur } = sw.kind === 'agents' ? listsRef.current.agentItems() : listsRef.current.taskItems()
      // The current one first, even if its visit is not recorded yet.
      const at = items.findIndex((x) => x.key === cur)
      if (at > 0) items.unshift(...items.splice(at, 1))
      const list = items.slice(0, SHOWN)
      const start = list[0]?.key === cur ? 1 : 0
      if (list.length === 0 || (start === 1 && list.length === 1)) {
        app.toast(sw.kind === 'agents' ? 'No other agent opened yet' : 'No other task opened yet')
        return
      }
      // Shift first: the oldest shown.
      const i = e.shiftKey ? list.length - 1 : start
      setOpen({ kind: sw.kind, hold: sw.hold, items: list, i, shown: false })
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setOpen((x) => (x ? { ...x, shown: true } : x)), DELAY)
    }
    const up = (e: KeyboardEvent) => {
      const o = openRef.current
      if (!o) return
      if (e.key === o.hold || (o.hold === 'Alt' ? !e.altKey : !e.ctrlKey)) {
        stop(e)
        commitRef.current(o)
      }
    }
    const blur = () => openRef.current && close()
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blur)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const listRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open?.i, open?.shown])

  if (!open?.shown) return null
  const keys = switcherKeys()
  const title = open.kind === 'agents' ? 'Recent agents' : 'Recent tasks'
  return (
    <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center p-4" data-testid="switcher" data-kind={open.kind}>
      <div role="dialog" aria-label={title} className="pointer-events-auto w-[min(480px,100%)] overflow-hidden rounded-[14px] border border-linestrong bg-overlay text-fg shadow-pop">
        <div className="flex items-center gap-2 border-b border-line2 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.06em] text-subtle">
          <span className="flex-1">{title}</span>
          <span className="font-medium normal-case tracking-normal">
            <kbd className="text-fg2">{open.kind === 'agents' ? keys.agents : keys.tasks}</kbd> next · <kbd className="text-fg2">⇧</kbd> back · <kbd className="text-fg2">Esc</kbd> cancel
          </span>
        </div>
        <div ref={listRef} role="listbox" aria-label={title} className="py-1.5" data-testid="switcher-list">
          {open.items.map((it, i) => (
            <div
              key={it.key}
              role="option"
              aria-selected={i === open.i}
              aria-label={it.label}
              data-testid="switcher-item"
              data-key={it.key}
              className={'flex min-h-10 cursor-default items-center gap-2.5 px-4 py-1.5 ' + (i === open.i ? 'bg-sel' : 'bg-transparent')}
              onMouseMove={() => i !== open.i && setOpen({ ...open, i })}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commit(open, i)}
            >
              {it.render}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function stop(e: KeyboardEvent) {
  e.preventDefault()
  e.stopPropagation()
}

function AgentLine({ a, counts }: { a: Session; counts?: { unread: number; needs_you: number } }) {
  const waits = (counts?.needs_you ?? 0) > 0
  const u = counts?.unread ?? 0
  return (
    <>
      <span className="flex w-4 shrink-0 justify-center">
        <span className={'v-dot ' + (a.status === 'working' ? 'd-work v-live' : waits ? 'd-wait' : a.status === 'ended' ? 'd-done' : 'd-idle')} />
      </span>
      <span className="min-w-0 truncate text-[14px] font-medium">{a.name}</span>
      <span className="mono min-w-0 flex-1 truncate text-[12px] text-muted">{a.kind === 'shell' ? 'shell' : agentKindLabel(a.agent)}</span>
      {u > 0 && <span className="v-badge u">{u}</span>}
      <span className="shrink-0 text-[12px] text-subtle">{a.status === 'working' ? 'working' : a.status === 'ended' ? 'ended' : a.status === 'starting' ? 'starting' : waits ? 'needs you' : 'idle'}</span>
    </>
  )
}

function TaskLine({ title, t, agent }: { title: string; t?: BoardTask; agent?: string }) {
  return (
    <>
      <span className="flex w-4 shrink-0 justify-center">{t ? <StatusDot t={t} /> : <span className="v-dot d-idle" />}</span>
      <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{title}</span>
      {agent && <span className="mono max-w-[40%] shrink-0 truncate rounded bg-chip px-1.5 text-[11.5px] leading-[18px] text-muted">{agent}</span>}
      {t && <span className="shrink-0 text-[12px] text-subtle">{statusLabel(t)}</span>}
    </>
  )
}
