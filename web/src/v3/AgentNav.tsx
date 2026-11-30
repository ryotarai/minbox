// The navigation: one sidebar (desktop and tablet; also beside Slack and My issues: the agents and their
// tasks, SidebarTree.tsx, then Agents, Search, Slack, My issues), the phone's Home tab (PhoneHome: the same list as
// the page) and the Agents screen (AgentsList: the phone's Agents tab,
// and the sidebar's Agents row wider). There is no project list or project scope: the Agents screen is
// the one place that lists the agents by project, and projects are its headings; typed into its filter, it is a
// switcher (the matching agents in one list, ↓ / ↑ and Enter open one). Each heading folds (remembered in this browser; folded, it sums its
// needs-you and unread counts), carries the project's icon and status dot, a ＋ (a new agent in it) and
// a … (the project menu, also on right-click / long press / Shift+F10). A mouse drags a heading to
// reorder the projects; touch (no handle) uses Move up / Move down in its menu. The order is saved on
// the server, so every device shows the same one. Pinned projects stay in their own block at the top: a heading drags within its block, and pinning moves it between blocks.
// Every live project is a heading, also one with no agents (its ＋ starts the first).
import { RequestsBadge } from './Requests'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api, type Project, type Session } from '../api'
import { useApp } from '../lib/app'
import { shortcutLabel, useShortcuts } from '../lib/shortcuts'
import { useLinearStatus } from '../lib/issues'
import { useSlackStatus } from '../lib/slack'
import { agentKindLabel } from '../lib/agents'
import { setProjectCollapsed, statOf, useCollapsedProjects, useProjectReveal, useProjectStats } from '../lib/projects'
import { SessionMenu } from '../components/Sidebar'
import { useContextMenu, useListContextMenu } from '../components/ContextMenu'
import { ProjectBadges, ProjectIcon, unreadText, ProjectMenu, RenameProject } from '../components/ProjectMenu'
import { MenuItem, Popover } from '../components/ui'
import { IconAgent, IconBolt, IconChevronRight, IconCommand, IconLinear, IconMenu, IconMore, IconRefresh, IconSearch, IconSettings, IconSlack } from '../components/icons'
import IconPlus from 'lucide-react/icons/plus'
import { StuckMark } from './StuckAgent'
import { BackButton, agentHint, useNav } from './parts'
import { useOpenOnboarding } from './Onboarding'
import { isStandalone, reloadApp, usePullToRefresh } from '../lib/reload'
import { v3, type Board } from './data'
import { clamp } from './layout'
import { SidebarTree } from './SidebarTree'

/** Per agent: unread agent messages, and its open tasks set to needs you (where their replies go). */
export type Counts = Record<string, { unread: number; needs_you: number; requests?: number }>

type Entry = { id: string; testid: string; label: string; title: string; icon: React.ComponentType<{ size?: number; className?: string }>; active: boolean; run: () => void }

/** Slack and My issues (when connected): screens beside Agents and Search. */
function useScreenEntries(): Entry[] {
  const { route, navigate } = useApp()
  const linear = useLinearStatus()
  const slack = useSlackStatus()
  const out: Entry[] = []
  if (slack.available) out.push({ id: 'slack', testid: 'slack-entry', label: 'Slack', title: 'Slack: threads that need my reply', icon: IconSlack, active: route.view === 'slack', run: () => navigate({ view: 'slack' }, { push: true }) })
  if (linear.available) out.push({ id: 'issues', testid: 'my-issues', label: 'My issues', title: 'My issues (Linear)', icon: IconLinear, active: route.view === 'issues', run: () => navigate({ view: 'issues' }, { push: true }) })
  return out
}

/** Settings always; Decide when it is turned on (the sidebar's foot, the phone's ⋯). */
function useGlobalEntries(): Entry[] {
  const { settings, setOverlay, navigate, goBack, route } = useApp()
  const out: Entry[] = [
    { id: 'settings', testid: 'open-settings', label: 'Settings', title: 'Settings', icon: IconSettings, active: route.view === 'settings', run: () => (route.view === 'settings' ? goBack() : navigate({ view: 'settings' }, { push: true })) },
  ]
  if (settings.decision_mode) out.push({ id: 'decide', testid: 'open-decide', label: 'Decide', title: 'Decide (Shift+D)', icon: IconBolt, active: false, run: () => setOverlay({ kind: 'decide' }) })
  return out
}

/** The live agents (not archived, not plain shells), most recently active first; and the plain shells. */
export function useAgentLists(): { agents: Session[]; shells: Session[] } {
  const { sessions } = useApp()
  return useMemo(() => {
    // Chief is not one among the agents (its entry is the float; the sidebar lists it while it has tasks).
    const live = (sessions ?? []).filter((s) => !s.archived_at && s.role !== 'chief')
    const agents = live.filter((s) => s.kind !== 'shell').sort((a, b) => ((a.last_activity ?? '') < (b.last_activity ?? '') ? 1 : -1))
    return { agents, shells: live.filter((s) => s.kind === 'shell') }
  }, [sessions])
}

// ---- tablet: the ☰ that brings the folded sidebar back sits in the agent's header ----

let sidebarOpener: (() => void) | null = null
const openerListeners = new Set<() => void>()
/** V3App sets it while the tablet's sidebar is folded away (null otherwise). */
export function setSidebarOpener(f: (() => void) | null) {
  if (sidebarOpener === f) return
  sidebarOpener = f
  openerListeners.forEach((l) => l())
}

export function SidebarButton() {
  const open = useSyncExternalStore(
    (l) => {
      openerListeners.add(l)
      return () => void openerListeners.delete(l)
    },
    () => sidebarOpener,
  )
  if (!open) return null
  return (
    <button type="button" className="v-sbbtn" data-testid="sidebar-toggle" aria-label="Show the sidebar" title="The sidebar: agents and tasks, Agents, Search" onClick={open}>
      <IconMenu size={18} />
    </button>
  )
}

// ---- the sidebar ----

/** The sidebar, top to bottom: the list (SidebarTree: its view switch, then the agents with their tasks,
 *  the tasks by status, or the open requests), a spacer, then New message (⌘N), Agents (the Agents screen, #v=agents:
 *  every agent to pick from), Search, Slack, My issues at the bottom; Quick actions (its key as bound now),
 *  then Settings and Decide at the foot. Chief has no row (its float, the phone's tab, ⌘K). With no agent
 *  and no project yet, a way to start the first one instead of the list. `board` gives the tasks and
 *  counts (V3App's; the Slack and My issues screens load their own). */
export function SidebarNav({ view, board }: { view: string; board: Board | null }) {
  const { setOverlay, projects, navigate, route } = useApp()
  const nav = useNav()
  const screens = useScreenEntries()
  const globals = useGlobalEntries()
  const { agents, shells } = useAgentLists()
  const onAgents = view === 'agents'
  useShortcuts() // the Quick actions key, re-read when it is rebound
  const none = agents.length === 0 && shells.length === 0
  return (
    <>
      <div style={{ height: 6 }} />
      {!none && <SidebarTree board={board} />}
      <div className="sb-fill">{none && view !== 'agents' && <NoAgents noProjects={!projects?.length} onNewAgent={() => setOverlay({ kind: 'new-session' })} />}</div>
      <div className="sb-bottom" data-testid="sidebar-nav">
        {!none && (
          <button
            type="button"
            className="v-sb-item"
            data-testid="new-message"
            title="New message: minbox picks the agent from what you write"
            onClick={() => {
              // The New message dialog is V3App's: from another screen (Slack, My issues), the Agents screen first.
              if (!['main', 'agent', 'agents', 'search', 'task'].includes(route.view)) navigate({ view: 'agents', s: null, k: null, m: null, tab: 'inbox' }, { push: true })
              setOverlay({ kind: 'v3-new' } as never)
            }}
          >
            <IconPlus size={15} /> New message{' '}
            {shortcutLabel('new-message') && (
              <span className="v-cnt">
                <span className="v-kbd">{shortcutLabel('new-message')}</span>
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          className={'v-sb-item' + (onAgents ? ' sel' : '')}
          data-testid="nav-agents"
          aria-current={onAgents || undefined}
          title={'Agents: pick one to open its page (stream, terminal, shell, files)' + (shortcutLabel('all-agents') ? ` (${shortcutLabel('all-agents')})` : '')}
          onClick={() => openAgents(navigate, onAgents)}
        >
          <IconAgent size={15} /> Agents
        </button>
  
        <button type="button" className={'v-sb-item' + (view === 'search' ? ' sel' : '')} data-testid="nav-search" onClick={nav.search}>
          <IconSearch /> Search{' '}
          {shortcutLabel('search') && (
            <span className="v-cnt">
              <span className="v-kbd">{shortcutLabel('search')}</span>
            </span>
          )}
        </button>
        {screens.map((e) => (
          <button key={e.id} type="button" className={'v-sb-item' + (e.active ? ' sel' : '')} data-testid={e.testid} aria-label={e.label} aria-pressed={e.active} title={e.title} onClick={e.run}>
            <e.icon size={15} /> {e.label}
          </button>
        ))}
      </div>
      <div className="v-sb-foot" data-testid="sidebar-foot">
        <button type="button" className="v-sb-item" data-testid="open-palette" onClick={() => setOverlay({ kind: 'palette' })}>
          <IconCommand /> Quick actions{' '}
          <span className="v-cnt">
            <span className="v-kbd">{shortcutLabel('palette')}</span>
          </span>
        </button>
        <div className="v-sb-foot-row">
          {globals.map((e) => (
            <button key={e.id} type="button" className={'v-sb-item' + (e.active ? ' sel' : '')} data-testid={e.testid} aria-label={e.label} title={e.title} onClick={e.run}>
              <e.icon size={15} /> {e.label}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

/**
 * The agent the home address opens (desktop and tablet): the first one the sidebar's Agent view lists,
 * attention first (open requests or tasks waiting on the person, then unread messages), else the most
 * recently active. null: no agent (the Agents screen instead).
 */
export function homeAgent(agents: Session[], board: Board | null): string | null {
  const counts = board?.agents ?? {}
  const rank = (a: Session) => {
    const c = counts[a.id]
    return (c?.needs_you ?? 0) > 0 || (c?.requests ?? 0) > 0 ? 0 : (c?.unread ?? 0) > 0 ? 1 : 2
  }
  let best: Session | null = null
  for (const a of agents) if (!best || rank(a) < rank(best)) best = a
  return best?.id ?? null
}

/**
 * The phone's Home tab: the sidebar's list (SidebarTree: Agent / Status / Actions, its density and filter)
 * as the page, under a header with New message, Search and Quick actions. With no agent yet, a way to
 * start the first one.
 */
export function PhoneHome({ board }: { board: Board | null }) {
  const { setOverlay, projects } = useApp()
  const nav = useNav()
  const { agents, shells } = useAgentLists()
  const col = useRef<HTMLDivElement>(null)
  usePullToRefresh(col)
  const none = agents.length === 0 && shells.length === 0
  return (
    <div className="v-col v-home" data-testid="phone-home" ref={col}>
      <div className="v-head">
        <div className="v-r1">
          <h1>Home</h1>
          <button type="button" className="v-btn" data-testid="new-message" onClick={() => setOverlay({ kind: 'v3-new' } as never)}>
            <IconPlus size={14} /> New
          </button>
          <button type="button" className="v-btn" data-testid="phone-search" aria-label="Search" onClick={nav.search}>
            <IconSearch size={14} />
          </button>
          <button type="button" className="v-btn" data-testid="open-palette" aria-label="Quick actions" onClick={() => setOverlay({ kind: 'palette' })}>
            <IconCommand size={14} />
          </button>
        </div>
      </div>
      <div className="v-scroll v-home-scroll">{none ? <NoAgents noProjects={!projects?.length} onNewAgent={() => setOverlay({ kind: 'new-session' })} /> : <SidebarTree board={board} />}</div>
    </div>
  )
}

/** Slack and My issues: the same sidebar, with the tasks loaded on its own for the counts. Those screens are
 *  not V3App's, so it brings its own .v-app around it: the sidebar's type (13px, its line height, the
 *  buttons' font) and colours come from .v-app (v3.css), and outside it the items fell back to the
 *  browser's 16px. Its width is the one V3App's sidebar has (dragged there). */
export function StandaloneSidebar() {
  const { route, layout } = useApp()
  const [board, setBoard] = useState<Board | null>(null)
  useEffect(() => {
    let live = true
    const load = () =>
      v3
        .board('')
        .then((b) => live && setBoard(b))
        .catch(() => {})
    load()
    window.addEventListener('minbox:v3', load)
    return () => {
      live = false
      window.removeEventListener('minbox:v3', load)
    }
  }, [])
  return (
    <div className="v-app" style={{ width: 'auto', flex: 'none' }}>
      <nav className="v-sidebar" data-testid="sidebar" style={{ width: clamp(layout.v3SidebarW ?? 236, 200, 480) }}>
        <SidebarNav view={route.view} board={board} />
      </nav>
    </div>
  )
}

// ---- the agents under their projects ----

/** The ＋ on a project's heading: a new agent in that project (its folder, host and default agent). */
function NewAgentButton({ project, onNewAgent }: { project: { id: string; name: string }; onNewAgent: (projectId?: string) => void }) {
  return (
    <button
      type="button"
      className="v-proj-new"
      data-testid="project-new-agent"
      data-project={project.id}
      aria-label={'New agent in ' + project.name}
      title={'New agent in ' + project.name}
      onClick={(e) => {
        e.stopPropagation()
        onNewAgent(project.id)
      }}
    >
      <IconPlus size={14} strokeWidth={2} aria-hidden />
    </button>
  )
}

type Group = { id: string; project?: Project; name: string; rows: Session[]; pinned: boolean }

/** A heading being dragged: the project, its block, where it would go (an index among the block's
 *  other headings) and whether the pointer has moved far enough to be a drag (not a click). */
type Drag = { id: string; pinned: boolean; startY: number; active: boolean; over: number; pointerId: number }

/** The agents, under their project's heading (every live project, also one with no agents), then the agents
 *  of no project, then the plain shells. */
function AgentGroups({ agents, shells, sel, counts, onRename, onNewAgent }: { agents: Session[]; shells: Session[]; sel: string | null; counts: Counts; onRename: (s: Session) => void; onNewAgent: (projectId?: string) => void }) {
  const { projects, reloadProjects, error } = useApp()
  const stats = useProjectStats()
  const collapsed = useCollapsedProjects()
  // The order just dragged to, shown until the server's list comes back with it.
  const [localOrder, setLocalOrder] = useState<string[] | null>(null)
  useEffect(() => setLocalOrder(null), [projects])
  const groups = useMemo<Group[]>(() => {
    const by = new Map<string, Session[]>()
    for (const a of agents) {
      const k = a.project_id ?? ''
      if (!by.has(k)) by.set(k, [])
      by.get(k)!.push(a)
    }
    let list = [...(projects ?? [])]
    if (localOrder) list = localOrder.map((id) => list.find((p) => p.id === id)).filter((p): p is Project => !!p).concat(list.filter((p) => !localOrder.includes(p.id)))
    // Pinned first (the server sorts them so too), then the rest, each in the person's order.
    list = [...list.filter((p) => p.pinned_at), ...list.filter((p) => !p.pinned_at)]
    const out: Group[] = list.map((p) => ({ id: p.id, project: p, name: p.name, rows: by.get(p.id) ?? [], pinned: !!p.pinned_at }))
    const known = new Set(out.map((g) => g.id))
    const orphans = agents.filter((a) => !known.has(a.project_id ?? ''))
    if (orphans.length) out.push({ id: '', name: 'No project', rows: orphans, pinned: false })
    return out
  }, [agents, projects, localOrder])

  // ---- the project menu (… / right-click / long press / Shift+F10 on a heading) ----
  const menu = useListContextMenu<Project>({ key: (p) => p.id })
  const [menuAnchor, setMenuAnchor] = useState<{ project: Project; el: HTMLElement } | null>(null)
  const [renaming, setRenaming] = useState<Project | null>(null)

  // ---- reorder (drag a heading, or Move up / Move down in its menu) ----
  const saveOrder = (ids: string[]) => {
    setLocalOrder(ids)
    api
      .setProjectOrder(ids)
      .then(() => reloadProjects())
      .catch((e) => (setLocalOrder(null), error(e)))
  }
  const blockOf = (pinned: boolean) => groups.filter((g) => g.project && g.pinned === pinned).map((g) => g.id)
  const place = (id: string, pinned: boolean, index: number) => {
    const block = blockOf(pinned).filter((x) => x !== id)
    block.splice(Math.max(0, Math.min(index, block.length)), 0, id)
    const ids = pinned ? [...block, ...blockOf(false)] : [...blockOf(true), ...block]
    const before = groups.filter((g) => g.project).map((g) => g.id)
    if (ids.join() !== before.join()) saveOrder(ids)
  }
  const moveBy = (p: Project, d: -1 | 1) => {
    const block = blockOf(!!p.pinned_at)
    const i = block.indexOf(p.id)
    return i + d < 0 || i + d >= block.length ? undefined : () => place(p.id, !!p.pinned_at, i + d)
  }
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const swallowClick = useRef(false)
  const setDragBoth = (d: Drag | null) => {
    dragRef.current = d
    setDrag(d)
  }
  const overIndex = (d: Drag, y: number) => {
    const heads = [...(listRef.current?.querySelectorAll<HTMLElement>(`[data-testid="agent-group-head"][data-block="${d.pinned ? 'pinned' : 'rest'}"]`) ?? [])].filter((el) => el.dataset.project !== d.id)
    return heads.filter((el) => {
      const r = el.getBoundingClientRect()
      return r.top + r.height / 2 < y
    }).length
  }
  const startDrag = (g: Group, e: React.PointerEvent<HTMLElement>) => {
    if (!g.project || e.button !== 0) return
    setDragBoth({ id: g.id, pinned: g.pinned, startY: e.clientY, active: false, over: 0, pointerId: e.pointerId })
  }
  useEffect(() => {
    if (!drag) return
    const move = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId) return
      if (!d.active && Math.abs(e.clientY - d.startY) < 5) return
      e.preventDefault()
      const over = overIndex(d, e.clientY)
      if (!d.active || over !== d.over) setDragBoth({ ...d, active: true, over })
    }
    const up = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId) return
      setDragBoth(null)
      if (!d.active) return
      swallowClick.current = true
      setTimeout(() => (swallowClick.current = false), 0)
      place(d.id, d.pinned, overIndex(d, e.clientY))
    }
    const cancel = () => setDragBoth(null)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && dragRef.current?.active && (e.preventDefault(), cancel())
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key, true)
    }
  }, [!!drag]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- ⌘K ! a project: unfold (done by revealProject), scroll to it and flash it ----
  const reveal = useProjectReveal()
  const [flash, setFlash] = useState('')
  useEffect(() => {
    if (!reveal.id) return
    setFlash(reveal.id)
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-testid="agent-group"][data-project="${CSS.escape(reveal.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
    const t = setTimeout(() => setFlash(''), 1600)
    return () => clearTimeout(t)
  }, [reveal.n]) // eslint-disable-line react-hooks/exhaustive-deps

  // Where the dragged heading would land: a line before the group at that index of its block (or after the last).
  const dropAt = (g: Group): 'before' | 'after' | null => {
    if (!drag?.active || !g.project || g.pinned !== drag.pinned || g.id === drag.id) return null
    const block = blockOf(drag.pinned).filter((x) => x !== drag.id)
    const i = block.indexOf(g.id)
    if (i === drag.over) return 'before'
    if (i === block.length - 1 && drag.over === block.length) return 'after'
    return null
  }

  return (
    <div ref={listRef} data-testid="agent-groups" data-dragging={drag?.active ? drag.id : undefined}>
      {groups.map((g) => {
        const fold = !!g.project && collapsed.includes(g.id)
        const stat = g.project ? stats.get(g.id) : undefined
        // Folded: the needs-you of the project and the unread of its agents, summed on the heading.
        const sum = statOf(g.rows, stat?.needsYou ?? 0)
        const drop = dropAt(g)
        const props = g.project ? menu.props(g.project) : {}
        const p = g.project
        return (
          <div
            key={g.id || 'none'}
            className={'v-pg' + (drop ? ' drop-' + drop : '') + (drag?.active && drag.id === g.id ? ' dragging' : '') + (flash && flash === g.id ? ' flash' : '')}
            data-testid="agent-group"
            data-project={g.id}
            data-collapsed={fold || undefined}
          >
            <div
              className="v-ag-proj v-pg-h"
              data-testid="agent-group-head"
              data-project={g.id}
              data-block={g.pinned ? 'pinned' : 'rest'}
              title={p ? `${p.name}\n${p.dir || 'no folder'}${p.host_name && p.host_id !== 'local' ? ` · ${p.host_name}` : ''}\nDrag to reorder · right-click for the project menu` : undefined}
              {...props}
              onPointerDown={(e) => {
                ;(props as { onPointerDown?: (e: React.PointerEvent<HTMLElement>) => void }).onPointerDown?.(e)
                // A mouse drags the whole heading (from a few pixels' move, so a click still folds it). A
                // finger does not drag (a press scrolls, or opens the menu when held: Move up / Move down).
                if (e.pointerType === 'mouse' && !(e.target as HTMLElement).closest('button:not(.v-pg-fold)')) startDrag(g, e)
              }}
            >
              <button
                type="button"
                className="v-pg-fold"
                data-testid="project-fold"
                aria-expanded={p ? !fold : undefined}
                disabled={!p}
                onClick={(e) => {
                  if (swallowClick.current) return e.preventDefault()
                  if (p) setProjectCollapsed(p.id, !fold)
                }}
              >
                {p && <IconChevronRight size={11} className="v-pg-chev" aria-hidden />}
                {p?.icon && (
                  <span className="v-pg-icon">
                    <ProjectIcon icon={p.icon} size={16} />
                  </span>
                )}
                <span className="v-ag-proj-nm" data-testid="agent-group-name">
                  {g.name}
                </span>
                {p && <ProjectBadges stat={fold ? sum : { ...sum, unread: 0 }} />}
              </button>
              {p && <NewAgentButton project={p} onNewAgent={onNewAgent} />}
              {p && (
                <button
                  type="button"
                  className="v-proj-new v-pg-more"
                  data-testid="project-menu"
                  aria-label={`Project menu: ${p.name}`}
                  title="Rename, folder, icon, pin, move, archive, delete"
                  onClick={(e) => {
                    e.stopPropagation()
                    setMenuAnchor({ project: p, el: e.currentTarget })
                  }}
                >
                  <IconMore size={14} />
                </button>
              )}
            </div>
            {!fold && g.rows.map((a) => <AgentRow key={a.id} a={a} sel={sel === a.id} counts={counts[a.id]} onRename={onRename} />)}
            {!fold && p && g.rows.length === 0 && (
              <div className="v-pg-empty" data-testid="project-empty">
                No agents.{' '}
                <button type="button" className="v-link" onClick={() => onNewAgent(p.id)}>
                  Start one
                </button>
              </div>
            )}
          </div>
        )
      })}
      {shells.length > 0 && (
        <div className="v-shells" data-testid="shell-group">
          <div className="v-ag-proj">SHELLS</div>
          {shells.map((a) => (
            <AgentRow key={a.id} a={a} sel={sel === a.id} onRename={onRename} />
          ))}
        </div>
      )}
      {menuAnchor && (
        <ProjectMenu
          project={menuAnchor.project}
          anchor={menuAnchor.el}
          onClose={() => setMenuAnchor(null)}
          onRename={() => setRenaming(menuAnchor.project)}
          onMove={{ up: moveBy(menuAnchor.project, -1), down: moveBy(menuAnchor.project, 1) }}
        />
      )}
      {menu.item && (
        <ProjectMenu
          project={menu.item}
          anchor={null}
          at={menu.at}
          onClose={menu.close}
          onRename={() => setRenaming(menu.item)}
          onMove={{ up: moveBy(menu.item, -1), down: moveBy(menu.item, 1) }}
        />
      )}
      {renaming && <RenameProject project={renaming} onClose={() => setRenaming(null)} />}
    </div>
  )
}

function AgentRow({ a, sel, counts, onRename }: { a: Session; sel: boolean; counts?: Counts[string]; onRename: (s: Session) => void }) {
  const { sessions, navigate } = useApp()
  const hint = agentHint(sessions ?? [], a)
  const u = counts?.unread ?? 0
  // Amber when one of its tasks is set to needs you (an open question alone does not count).
  const waits = (counts?.needs_you ?? 0) > 0
  // Right-click / long press / Shift+F10: the session menu (rename, restart, stop, archive, delete).
  const menu = useContextMenu()
  const shell = a.kind === 'shell'
  // One meaning per colour: blue = working, amber = needs you, grey = idle or ended.
  const dot = a.status === 'working' ? 'd-work v-live' : waits ? 'd-wait' : a.status === 'ended' ? 'd-done' : 'd-idle'
  const dotTitle = a.status === 'working' ? 'Working' : waits ? 'Needs you' : a.status === 'ended' ? 'Ended' : a.status === 'starting' ? 'Starting' : 'Idle'
  return (
    <>
      <button
        type="button"
        className={'v-ag' + (sel ? ' sel' : '')}
        data-testid="agent-row"
        data-session={a.id}
        data-kind={a.kind}
        title={shell ? 'A plain shell: opens on its terminal' : 'Double-click to rename · right-click for actions'}
        {...menu.props}
        onClick={() => navigate({ view: 'agent', s: a.id, m: null, tab: shell ? 'terminal' : 'inbox' }, { push: true })}
        onDoubleClick={() => onRename(a)}
      >
        <span className={'v-dot ' + dot} data-testid="agent-dot" data-state={dotTitle} role="img" aria-label={dotTitle} title={dotTitle} />
        <span className="v-nm v-tline">
          <span>{a.name}</span>
          <small>
            {hint ? hint + ' · ' : ''}
            {shell ? 'shell' : agentKindLabel(a.agent)}
            {a.host_name && a.host_id !== 'local' ? ' · ' + a.host_name : ''}
          </small>
        </span>
        <span className="v-ag-marks" data-testid="agent-marks">
          <StuckMark session={a} />
          <RequestsBadge n={counts?.requests ?? 0} testid="agent-requests" />
          {u > 0 && (
            <span className="v-badge u" data-testid="agent-unread" title={unreadText(u)}>
              {u}
            </span>
          )}
        </span>
        <span className="v-doing">
          {a.status === 'working' ? 'working…' + (a.title ? ' · ' : '') : ''}
          {a.title || (a.status === 'working' ? '' : a.status === 'ended' ? 'ended' : a.status === 'starting' ? 'starting' : 'idle')}
        </span>
      </button>
      <SessionMenu s={a} anchor={null} at={menu.at} onClose={menu.close} onRename={() => onRename(a)} />
    </>
  )
}

/** No agents and no project yet: the New agent dialog (a folder) from here. */
function NoAgents({ noProjects, onNewAgent }: { noProjects: boolean; onNewAgent: (projectId?: string) => void }) {
  const openOnboarding = useOpenOnboarding()
  if (!noProjects) return null
  return (
    <div className="v-empty">
      No agents yet.{' '}
      <button type="button" className="v-link" data-testid="first-agent" onClick={() => onNewAgent()}>
        Start one in a folder…
      </button>
      {' · '}
      <button type="button" className="v-link" data-testid="no-agents-introduction" onClick={openOnboarding}>
        Show the introduction
      </button>
    </div>
  )
}

// ---- the Agents screen: the phone's Agents tab, the sidebar's Agents row ----

const AGENTS_FOCUS_EVENT = 'minbox:agents-focus'

/** Opens the Agents screen (the sidebar's Agents row, its key, the palette); already there: the keys go
 *  to its filter again. */
export function openAgents(navigate: ReturnType<typeof useApp>['navigate'], here: boolean) {
  if (here) window.dispatchEvent(new Event(AGENTS_FOCUS_EVENT))
  else navigate({ view: 'agents', s: null, k: null, m: null, tab: 'inbox' }, { push: true })
}

/** An agent's words the filter matches: its name, what it is doing, its kind, host and project. */
const agentWords = (a: Session, projects: Project[] | null) => [a.name, a.title, agentKindLabel(a.agent), a.host_name, projects?.find((p) => p.id === a.project_id)?.name].filter(Boolean).join(' ').toLowerCase()

/** The Agents screen: the agents under their projects (each heading folds, its ＋ starts one there), or,
 *  with words in its filter (desktop and tablet), the matching agents in one list, most recently active
 *  first: a switcher (↓ from the filter, then ↓ / ↑ between the rows; Enter opens the first match, or the
 *  row). A row opens the agent's page (its stream, terminal, shell, files, tasks). On a phone it is the
 *  Agents tab, its ⋯ holding Slack, My issues, Settings and Decide. */
export function AgentsList({ counts, onNewAgent, onRename }: { counts: Counts; onNewAgent: (projectId?: string) => void; onRename: (s: Session) => void }) {
  const { setOverlay, projects, isPhone, isTablet, navigate } = useApp()
  const nav = useNav()
  const { agents, shells } = useAgentLists()
  const entries =[...useScreenEntries(), ...useGlobalEntries()]
  // The installed app has no browser reload: ⋯ offers one (and a pull down at the top of the list).
  if (isStandalone()) entries.push({ id: 'reload', testid: 'phone-reload', label: 'Reload', title: 'Reload minbox', icon: IconRefresh, active: false, run: reloadApp })
  const [more, setMore] = useState<HTMLElement | null>(null)
  const col = useRef<HTMLDivElement>(null)
  usePullToRefresh(col)
  const [q, setQ] = useState('')
  const filter = useRef<HTMLInputElement>(null)
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = words.length ? [...agents, ...shells].filter((a) => words.every((w) => agentWords(a, projects).includes(w))) : []
  // The keys in the filter on arrival with a keyboard (not a touch screen's: its keyboard would cover the list).
  useEffect(() => {
    if (isPhone || isTablet) return
    filter.current?.focus()
    const again = () => filter.current?.focus()
    window.addEventListener(AGENTS_FOCUS_EVENT, again)
    return () => window.removeEventListener(AGENTS_FOCUS_EVENT, again)
  }, [isPhone, isTablet])
  const rows = () => [...(col.current?.querySelectorAll<HTMLElement>('[data-testid="agent-row"]') ?? [])]
  // ↓ / ↑ between the rows (and from the filter to the first one, back up to it from the first).
  const onKeys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const all = rows()
    const i = all.findIndex((r) => r === document.activeElement)
    const inFilter = document.activeElement === filter.current
    if (!inFilter && i < 0) return
    e.preventDefault()
    if (inFilter) return void (e.key === 'ArrowDown' && all[0]?.focus())
    if (e.key === 'ArrowUp' && i === 0 && filter.current) return void filter.current.focus()
    all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
  }
  return (
    <div className="v-col v-agents" data-testid="agents-view" ref={col} onKeyDown={onKeys}>
      <div className="v-head">
        <div className="v-r1">
          <BackButton />
          <h1>Agents</h1>
          {!isPhone && (
            <input
              ref={filter}
              type="search"
              className="v-agfilter"
              data-testid="agents-filter"
              aria-label="Find an agent"
              placeholder="Find an agent…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matches[0] && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  const a = matches[0]
                  navigate({ view: 'agent', s: a.id, m: null, tab: a.kind === 'shell' ? 'terminal' : 'inbox' }, { push: true })
                } else if (e.key === 'Escape' && q) {
                  e.preventDefault()
                  e.stopPropagation()
                  setQ('')
                }
              }}
            />
          )}
          <button type="button" className="v-btn" data-testid="phone-new-agent" aria-label="New agent" title="New agent: in a project's folder, or another folder" onClick={() => onNewAgent()}>
            <IconPlus size={14} strokeWidth={2} aria-hidden />
            {!isPhone && ' New agent'}
          </button>
          {isPhone && (
            <>
              <button type="button" className="v-btn" data-testid="phone-search" aria-label="Search" onClick={nav.search}>
                <IconSearch size={14} />
              </button>
              <button type="button" className="v-btn" data-testid="open-palette" aria-label="Quick actions" onClick={() => setOverlay({ kind: 'palette' })}>
                <IconCommand size={14} />
              </button>
              <button type="button" className="v-btn" data-testid="phone-more" aria-label="More: Settings, Slack, My issues" aria-haspopup="menu" onClick={(e) => setMore(e.currentTarget)}>
                <IconMore size={14} />
              </button>
            </>
          )}
        </div>
      </div>
      <div className="v-scroll v-agents-scroll" style={{ background: 'var(--mb-surface)' }}>
        {words.length ? (
          <div data-testid="agents-matches">
            {matches.map((a) => (
              <AgentRow key={a.id} a={a} sel={false} counts={counts[a.id]} onRename={onRename} />
            ))}
            {!matches.length && (
              <div className="v-empty" data-testid="agents-no-match">
                No agent matches “{q.trim()}”.
              </div>
            )}
          </div>
        ) : (
          <AgentGroups agents={agents} shells={shells} sel={null} counts={counts} onRename={onRename} onNewAgent={onNewAgent} />
        )}
        {agents.length === 0 && shells.length === 0 && <NoAgents noProjects={!projects?.length} onNewAgent={onNewAgent} />}
      </div>
      <Popover anchor={more} open={!!more} onClose={() => setMore(null)} align="end" className="w-[220px]" testid="phone-more-menu">
        {entries.map((e) => (
          <MenuItem key={e.id} testid={e.testid} onClick={() => (setMore(null), e.run())}>
            <span className="flex items-center gap-2">
              <e.icon size={15} /> {e.label}
            </span>
          </MenuItem>
        ))}
      </Popover>
    </div>
  )
}
