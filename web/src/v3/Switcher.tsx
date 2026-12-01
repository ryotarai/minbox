// The most-recently-used switcher for tasks and agents (as Dia's / Arc's Ctrl+Tab).
//
// Key: ⌃Q by default, on every platform (browsers keep Ctrl+Tab for their own tabs; ⌘Q quits the browser on
// a Mac, so it is the physical Control key there too). Settings › Keyboard changes it (lib/shortcuts: a key
// held with ⌥, ⌃ or ⌘). It is matched by its place on the keyboard (e.code), so a JIS or AZERTY keyboard has
// it in the same spot.
//
// What it lists: the views opened, most recent first, at most KEEP kept in this browser: a task (on its
// agent's page) and an agent's own stream (Chief's too: its stream is a page like any agent's). A task
// opened in Chief's floating panel does not change the page, so it is not one.
//
// A quick press and release flips to the previous view without showing anything (the list waits DELAY ms
// before it shows, so a tap never flashes it); held, the list shows with the previous one highlighted;
// each further press moves to an older one, Shift (or ↑) goes back, ↓ forward, releasing the modifier
// opens the highlighted one, Esc leaves things as they are, a click opens one.
//
// Where: from anywhere, the reply box included (⌃Q types nothing there; the key never reaches it), but not
// in a terminal when the key is a Control letter: ⌃Q is a control character the program in it reads (XON,
// Emacs' quoted-insert). There it goes to the terminal; click outside it (or pick ⌥Q in Settings) to switch.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../lib/app'
import { inTerminal } from '../lib/hotkeys'
import { bindingOf, holdHeld, matchesIgnoringShift, shortcutLabel } from '../lib/shortcuts'
import { span } from '../lib/format'
import type { Board, BoardTask } from './data'
import { StatusDot, taskOwner, useNav } from './parts'
import { openChiefTask } from './chiefRoute'
import { columnOf, needsYouOf } from './taskState'
import { COL_ICON, COL_WORD } from './SidebarTree'
import { WorkRing } from './WorkRing'
import './switcher.css'

const SHOWN = 8
const KEEP = 20
const DELAY = 150

type Kind = 'task' | 'agent'
/** One view opened: a task (with the agent it was on) or an agent's stream. `at`: when (ms; 0 unknown). */
type Entry = { kind: Kind; id: string; title: string; s: string | null; project_id: string; at: number }

const KEY = 'minbox:mru'
const OLD = 'minbox:mru-tasks'

const keyOf = (x: { kind: Kind; id: string }) => (x.kind === 'task' ? 't:' : 'a:') + x.id

function load(): Entry[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw !== null) {
      const v = JSON.parse(raw)
      return Array.isArray(v) ? v.filter((x) => x && (x.kind === 'task' || x.kind === 'agent') && typeof x.id === 'string') : []
    }
    // The tasks-only list of before: its tasks start this one.
    const old = JSON.parse(localStorage.getItem(OLD) ?? '[]')
    const list: Entry[] = Array.isArray(old)
      ? old.filter((x) => x && typeof x.id === 'string').map((x) => ({ kind: 'task', id: x.id, title: x.title ?? '', s: x.s ?? null, project_id: x.project_id ?? '', at: 0 }))
      : []
    localStorage.removeItem(OLD)
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP)))
    return list.slice(0, KEEP)
  } catch {
    return []
  }
}
function save(list: Entry[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP)))
  } catch {
    /* storage off: this page's memory only */
  }
}

/** The key opens or steps the switcher (Shift: back). */
const isSwitcherKey = (e: KeyboardEvent) => matchesIgnoringShift('task-switcher', e)

/** A Control letter (no ⌥, no ⌘): a control character a terminal's program reads. */
function isControlChar(): boolean {
  const b = bindingOf('task-switcher')
  return !!b && !!b.ctrl && !b.alt && !b.meta
}

type Item = { key: string; kind: Kind; id: string; go: () => void; render: React.ReactNode; label: string }

type Open = { items: Item[]; i: number; shown: boolean }

export function Switcher({ view, board }: { view: string; board: Board | null }) {
  const app = useApp()
  const { route, sessions, navigate, overlay } = app
  const nav = useNav()
  const tasks = useMemo(() => board?.tasks ?? [], [board])
  const [mru, setMru] = useState<Entry[]>(load)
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
  const curTask = view === 'agent' && route.k ? route.k : null
  const curAgent = view === 'agent' && !route.k && route.s ? route.s : null
  const cur = curTask ? 't:' + curTask : curAgent ? 'a:' + curAgent : null
  const curTaskInfo = curTask ? taskById.get(curTask) : undefined
  const curAgentInfo = curAgent ? byId.get(curAgent) : undefined
  const curOwner = useMemo(() => {
    if (!curTaskInfo) return null
    const o = taskOwner(curTaskInfo, sessions ?? [])
    return o && (o === curTaskInfo.last_agent || curTaskInfo.agents.some((a) => a.session_id === o)) ? o : null
  }, [curTaskInfo, sessions])
  const curAgentName = curAgentInfo ? (curAgentInfo.role === 'chief' ? 'Chief' : curAgentInfo.name) : undefined
  // In the same commit as the route (a layout effect), so a key pressed right after the page shows sees it.
  useLayoutEffect(() => {
    if (!cur) return
    setMru((l) => {
      const kind: Kind = curTask ? 'task' : 'agent'
      const id = (curTask ?? curAgent)!
      const was = l.find((x) => x.kind === kind && x.id === id)
      const s = kind === 'task' ? (route.s ?? curOwner ?? was?.s ?? null) : id
      const title = (kind === 'task' ? curTaskInfo?.title : curAgentName) ?? was?.title ?? ''
      const project_id = (kind === 'task' ? curTaskInfo?.project_id : undefined) ?? was?.project_id ?? ''
      if (l[0] && keyOf(l[0]) === cur && was?.title === title && was.s === s) return l
      const next = [{ kind, id, title, s, project_id, at: l[0] && keyOf(l[0]) === cur ? l[0].at : Date.now() }, ...l.filter((x) => keyOf(x) !== cur)].slice(0, KEEP)
      save(next)
      return next
    })
  }, [cur, route.s, curTaskInfo?.title, curOwner, curAgentName]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- keep the titles current (renamed on the Board). A task the Board does not list stays (it lists
  // only open and recently done ones, so one missing there may still be there). ----
  useEffect(() => {
    if (tasks.length === 0) return
    setMru((l) => {
      const next = l.map((x) => {
        const t = x.kind === 'task' ? taskById.get(x.id) : undefined
        return t && t.title !== x.title ? { ...x, title: t.title } : x
      })
      if (next.every((x, i) => x === l[i])) return l
      save(next)
      return next
    })
  }, [tasks, taskById])

  const needs = useMemo(() => needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent, [board, sessions])

  // ---- the list, most recent first; the current one (when it is first) is where the highlight starts from ----
  const items = (): Item[] => {
    const out: Item[] = []
    for (const x of mru) {
      if (x.kind === 'task') {
        const t = taskById.get(x.id)
        const title = t?.title ?? x.title
        if (!title) continue
        const owner = x.s && byId.get(x.s) && !byId.get(x.s)!.archived_at ? x.s : null
        const a = owner ? byId.get(owner)! : undefined
        // On its agent's page (or the task page when it has no live agent).
        out.push({
          key: keyOf(x),
          kind: 'task',
          id: x.id,
          label: title,
          go: () => (openChiefTask(x.id, owner) ? undefined : owner ? navigate({ view: 'agent', s: owner, k: x.id, m: null, tab: 'inbox' }, { push: true }) : nav.task(x.id)),
          render: <TaskLine title={title} t={t} agent={a ? (a.role === 'chief' ? 'Chief' : a.name) : undefined} at={x.at} />,
        })
      } else {
        // An agent gone (archived, or not among the sessions any more once they are loaded) is left out.
        const a = byId.get(x.id)
        if ((sessions && !a) || a?.archived_at) continue
        const name = a ? (a.role === 'chief' ? 'Chief' : a.name) : x.title
        if (!name) continue
        const waits = (needs.get(x.id)?.total ?? 0) > 0
        const state = a?.status === 'working' ? 'Working' : waits ? 'Needs you' : a?.status === 'ended' ? 'Ended' : a?.status === 'starting' ? 'Starting' : 'Idle'
        out.push({
          key: keyOf(x),
          kind: 'agent',
          id: x.id,
          label: `${name} (agent)`,
          go: () => nav.agent(x.id),
          render: <AgentLine name={name} state={state} doing={a?.title} at={x.at} />,
        })
      }
    }
    return out
  }

  const listsRef = useRef({ items, cur })
  listsRef.current = { items, cur }
  const blockedRef = useRef(false)
  blockedRef.current = !!overlay

  // Focus: the list takes it while it shows (its options are read through aria-activedescendant) and gives
  // it back to where it was when it closes.
  const backTo = useRef<HTMLElement | null>(null)
  const close = () => {
    window.clearTimeout(timer.current)
    setOpen(null)
    const el = backTo.current
    backTo.current = null
    if (el && el.isConnected && document.activeElement !== el) el.focus({ preventScroll: true })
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
      // A Control letter in a terminal is the program's (⌃Q: XON, quoted-insert).
      if (isControlChar() && inTerminal(e.composedPath?.()[0] ?? e.target)) return
      stop(e)
      const { items, cur } = listsRef.current
      const list = items()
      // The current one first, even if its visit is not recorded yet.
      const at = list.findIndex((x) => x.key === cur)
      if (at > 0) list.unshift(...list.splice(at, 1))
      const shown = list.slice(0, SHOWN)
      const start = shown[0]?.key === cur ? 1 : 0
      if (shown.length === 0 || (start === 1 && shown.length === 1)) {
        app.toast('Nothing else opened yet')
        return
      }
      // Shift first: the oldest shown.
      const i = e.shiftKey ? shown.length - 1 : start
      setOpen({ items: shown, i, shown: false })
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
  // Shown: the list takes the focus (kept to give back).
  useLayoutEffect(() => {
    if (!open?.shown || !listRef.current) return
    if (document.activeElement !== listRef.current) {
      backTo.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
      listRef.current.focus({ preventScroll: true })
    }
  }, [open?.shown])
  useLayoutEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open?.i, open?.shown])

  if (!open?.shown) return null
  const title = 'Recent'
  const key = shortcutLabel('task-switcher')
  return (
    <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center p-4" data-testid="switcher" data-kind="recent">
      <div role="dialog" aria-label="Recent tasks and agents" className="v-switcher pointer-events-auto w-[min(520px,100%)] overflow-hidden rounded-[14px] border border-linestrong bg-overlay text-fg shadow-pop">
        <div className="flex items-center gap-2 border-b border-line2 px-4 py-2 text-[11px] text-subtle">
          <span className="flex-1 font-semibold text-muted">{title}</span>
          <span>
            <kbd className="mono text-fg2">{key}</kbd> next · <kbd className="mono text-fg2">⇧</kbd> back · release to open · <kbd className="mono text-fg2">Esc</kbd> cancel
          </span>
        </div>
        <div
          ref={listRef}
          role="listbox"
          tabIndex={-1}
          aria-label="Recent tasks and agents"
          aria-activedescendant={`switcher-opt-${open.i}`}
          className="max-h-[min(60vh,420px)] overflow-y-auto py-1.5 outline-none"
          data-testid="switcher-list"
        >
          {open.items.map((it, i) => (
            <div
              key={it.key}
              id={`switcher-opt-${i}`}
              role="option"
              aria-selected={i === open.i}
              aria-label={it.label}
              data-testid="switcher-item"
              data-key={it.id}
              data-kind={it.kind}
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

/** "now", "12 min", "3 h", "2 d" since it was opened; '' when not known (a visit kept from before). */
function ago(at: number): string {
  if (!at) return ''
  if (Date.now() - at < 60_000) return 'now'
  return span(new Date(at).toISOString())
}

function When({ at }: { at: number }) {
  const s = ago(at)
  return s ? <span className="w-12 shrink-0 text-right text-[11.5px] tabular-nums text-faint">{s}</span> : <span className="w-12 shrink-0" />
}

function TaskLine({ title, t, agent, at }: { title: string; t?: BoardTask; agent?: string; at: number }) {
  return (
    <>
      <span className="flex w-4 shrink-0 justify-center">
        <TaskMark t={t} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{title}</span>
      {agent && <span className="mono max-w-[35%] shrink-0 truncate rounded bg-chip px-1.5 text-[11.5px] leading-[18px] text-muted">{agent}</span>}
      <When at={at} />
    </>
  )
}

/** The task's status mark as the sidebar draws it (Working: the turning ring); a task the Board does not
 *  list: a plain dot. */
function TaskMark({ t }: { t?: BoardTask }) {
  const col = t ? columnOf(t) : null
  if (!t || !col) return t ? <StatusDot t={t} /> : <span className="v-dot d-idle" />
  const ic = COL_ICON[col]
  const label = col === 'later' ? 'Later' : COL_WORD[col].label
  return (
    <span role="img" aria-label={label} title={label} className={'sb-ic t-' + ic.tone} data-testid="switcher-mark" data-state={col}>
      {col === 'work' ? <WorkRing spin /> : ic.icon}
    </span>
  )
}

/** An agent's stream: its dot as in the sidebar, its name, what it says it is doing. */
function AgentLine({ name, state, doing, at }: { name: string; state: string; doing?: string; at: number }) {
  const dot = state === 'Working' ? 'd-work' : state === 'Needs you' ? 'd-wait' : state === 'Ended' ? 'd-done' : 'd-idle'
  return (
    <>
      <span className="flex w-4 shrink-0 justify-center">
        <span className={'v-dot ' + dot} role="img" aria-label={state} title={state} />
      </span>
      <span className="min-w-0 shrink-0 truncate text-[14px] font-medium" style={{ maxWidth: doing ? '45%' : undefined }}>
        {name}
      </span>
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-subtle">{doing || 'Stream'}</span>
      <When at={at} />
    </>
  )
}
