// The most-recently-used switcher for the tasks (as Dia's / Arc's Ctrl+Tab).
//
// Key: ⌥Q by default (browsers keep Ctrl+Tab for their own tabs); Settings › Keyboard changes it
// (lib/shortcuts: a key held with ⌥, ⌃ or ⌘). It is matched by its place on the keyboard (e.code), so a
// JIS or AZERTY keyboard has it in the same spot. A quick press and release flips to the previous task
// without showing anything; held a moment, the list shows (5 items); each further press moves to an
// older one, Shift goes back, releasing the modifier opens the highlighted one, Esc leaves things as they
// are. It works from anywhere: the reply box (Option+Q types no œ), the terminal (the key never reaches it).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../lib/app'
import { holdHeld, matchesIgnoringShift, shortcutLabel } from '../lib/shortcuts'
import type { BoardTask } from './data'
import { StatusDot, statusLabel, taskOwner, useNav } from './parts'

const SHOWN = 5
const KEEP = 30
const DELAY = 150

type TaskEntry = { id: string; title: string; s: string | null; project_id: string }

const KEY = 'minbox:mru-tasks'

// The agents' switcher (⌥Tab) is gone: drop the order it kept.
try {
  localStorage.removeItem('minbox:mru-agents')
} catch {
  /* storage off */
}

function load(): TaskEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
function save(list: unknown[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP)))
  } catch {
    /* storage off: this page's memory only */
  }
}

/** The key opens or steps the switcher (Shift: back). */
const isSwitcherKey = (e: KeyboardEvent) => matchesIgnoringShift('task-switcher', e)

type Item = { key: string; go: () => void; render: React.ReactNode; label: string }

type Open = { items: Item[]; i: number; shown: boolean }

export function Switcher({ view, projectId, tasks }: { view: string; projectId: string; tasks: BoardTask[] }) {
  const app = useApp()
  const { route, sessions, navigate, overlay } = app
  const nav = useNav()
  const [tasksMru, setTasksMru] = useState<TaskEntry[]>(load)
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
  const curTask = (view === 'agent' || view === 'alltasks') && route.k ? route.k : null
  const curTaskInfo = curTask ? taskById.get(curTask) : undefined
  const curOwner = useMemo(() => {
    if (!curTaskInfo) return null
    const o = taskOwner(curTaskInfo, sessions ?? [])
    return o && (o === curTaskInfo.last_agent || curTaskInfo.agents.some((a) => a.session_id === o)) ? o : null
  }, [curTaskInfo, sessions])
  // In the same commit as the route (a layout effect), so a key pressed right after the page shows sees it.
  useLayoutEffect(() => {
    if (!curTask) return
    // On All agents (no agent in the route): the agent the task is in (as its row there names), so from
    // an agent's page it opens on that agent's page.
    const s = view === 'agent' ? route.s : curOwner
    setTasksMru((l) => {
      const was = l.find((x) => x.id === curTask)
      const title = curTaskInfo?.title ?? was?.title ?? ''
      const project_id = curTaskInfo?.project_id ?? was?.project_id ?? ''
      if (l[0]?.id === curTask && was?.title === title && was.s === (s ?? was.s)) return l
      const next = [{ id: curTask, title, s: s ?? was?.s ?? null, project_id }, ...l.filter((x) => x.id !== curTask)]
      save(next)
      return next
    })
  }, [curTask, view, route.s, curTaskInfo?.title, curOwner]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- forget the gone: tasks the Board of their project no longer lists ----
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
      save(next)
      return next
    })
  }, [tasks, taskById, projectId])

  // ---- the list, most recent first; the current one (when it is first) is where the highlight starts from ----
  const taskItems = (): { items: Item[]; cur: string | null } => {
    const items: Item[] = []
    for (const x of tasksMru) {
      const t = taskById.get(x.id)
      const title = t?.title ?? x.title
      if (!title) continue
      const owner = x.s && byId.get(x.s) && !byId.get(x.s)!.archived_at ? x.s : null
      // On All agents, a task it can show (one of the selected project's) opens there, as a click in its
      // Tasks pane does; elsewhere, on its agent's page (or the task page when it has no live agent).
      const here = view === 'alltasks' && !!t && (!projectId || t.project_id === projectId)
      items.push({
        key: x.id,
        label: title,
        go: () =>
          here
            ? navigate({ view: 'alltasks', s: null, k: x.id, m: null, tab: 'inbox' }, { push: true })
            : owner
              ? navigate({ view: 'agent', s: owner, k: x.id, m: null, tab: 'inbox' }, { push: true })
              : nav.task(x.id),
        render: <TaskLine title={title} t={t} agent={owner ? byId.get(owner)!.name : undefined} />,
      })
    }
    return { items, cur: curTask }
  }

  const listsRef = useRef({ taskItems })
  listsRef.current = { taskItems }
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
        if (isSwitcherKey(e)) {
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
        if (!holdHeld('task-switcher', e)) {
          commitRef.current(o)
          return
        }
        if (e.key !== 'Alt' && e.key !== 'Control' && e.key !== 'Meta' && e.key !== 'Shift') stop(e)
        return
      }
      if (e.isComposing || e.repeat) return
      if (!isSwitcherKey(e) || blockedRef.current) return
      stop(e)
      const { items, cur } = listsRef.current.taskItems()
      // The current one first, even if its visit is not recorded yet.
      const at = items.findIndex((x) => x.key === cur)
      if (at > 0) items.unshift(...items.splice(at, 1))
      const list = items.slice(0, SHOWN)
      const start = list[0]?.key === cur ? 1 : 0
      if (list.length === 0 || (start === 1 && list.length === 1)) {
        app.toast('No other task opened yet')
        return
      }
      // Shift first: the oldest shown.
      const i = e.shiftKey ? list.length - 1 : start
      setOpen({ items: list, i, shown: false })
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setOpen((x) => (x ? { ...x, shown: true } : x)), DELAY)
    }
    const up = (e: KeyboardEvent) => {
      const o = openRef.current
      if (!o) return
      if (!holdHeld('task-switcher', e)) {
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
  const title = 'Recent tasks'
  return (
    <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center p-4" data-testid="switcher" data-kind="tasks">
      <div role="dialog" aria-label={title} className="pointer-events-auto w-[min(480px,100%)] overflow-hidden rounded-[14px] border border-linestrong bg-overlay text-fg shadow-pop">
        <div className="flex items-center gap-2 border-b border-line2 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.06em] text-subtle">
          <span className="flex-1">{title}</span>
          <span className="font-medium normal-case tracking-normal">
            <kbd className="text-fg2">{shortcutLabel('task-switcher')}</kbd> next · <kbd className="text-fg2">⇧</kbd> back · <kbd className="text-fg2">Esc</kbd> cancel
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
