// minbox v3's screens (docs/v3/usecases.md): the sidebar (Inbox, Search, the agents under their projects; AgentNav),
// and the Inbox / an agent's stream (a task: selected in its agent's page) / Search. On a phone: one column with bottom tabs
// Inbox · Tasks (All agents) · Agents · Chief; Search is a button on the Inbox's and Agents' headers. Keys (lib/shortcuts, changed in Settings › Keyboard; never a single key): ⌘K Ctrl+` ⌥Q by default, ↑/↓ Enter F2 Esc fixed.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type Attachment, type Session } from '../api'
import { opensBeside } from '../lib/attachments'
import { useMentions } from '../components/Mentions'
import { useApp } from '../lib/app'
import { setFaviconCount } from '../lib/alerts'
import { isMac } from '../lib/format'
import { NotificationAsk } from '../components/Sidebar'
import { V3Palette, type PaletteCtx } from './Palette'
import { RenameAgentDialog } from './AgentActions'
import { FLOAT_KINDS, MIN_PANE, MIN_STREAM, Resizer, clamp, fitPanes, readFloatMode, useSidePanes, useWindowWidth, useZoom, writeFloatMode, type FloatKind, type FloatMode, type PaneKind } from './layout'
import { defaultNewProject, rememberNewProject, useProjectReveal } from '../lib/projects'
import { AttachmentViewer } from '../components/AttachmentViewer'
import { ConnectionBanner } from '../components/Banners'
import { PairRequestBanner } from '../components/Devices'
import { InboxView } from './Inbox'
import { attentionCounts, useInboxOverrides } from './inboxState'
import { RENAME_TASK_EVENT, RenameTaskDialog } from './RenameTask'
import { StreamView, type FloatCtl, type SideCtl } from './StreamView'
import { AllTasksPane, TasksPane, cursorOnFirstTask } from './AgentTasks'
import { AgentsList, SidebarNav, setSidebarOpener, useAgentLists } from './AgentNav'
import { AllAgentsView, useAllAgentsOwner } from './AllAgents'
import { useOpenOnboarding } from './Onboarding'
import { SearchView } from './Search'
import { Switcher } from './Switcher'
import { matches, shortcutLabel, useShortcuts, type ShortcutId } from '../lib/shortcuts'
import { isTyping } from '../lib/hotkeys'
import { AgentOptions, NewGoalDialog, NewModeToggle, ProjectPicker, type NewMode } from './NewGoal'
import { useBoard, v3, type BoardTask, type RouteResult, type Task, type V3Message } from './data'
import { RENAME_TASK_DIALOG_EVENT } from './TaskMenu'
import { SendKey, rememberTasks, taskOwner, useNav, useSessionsById } from './parts'
import { quoteIntoComposer, selectedInConversation } from './quote'
import { ComposeFileTiles, clearFiles, fileInputHandlers, uploadIds, useComposeFiles } from '../lib/uploads'
import { IconPaperclip } from '../components/icons'
// The phone's bottom tabs: Lucide icons, one module each (not the barrel), so only these ship. Chief's is
// the sidebar's (Sparkles).
import IconTabInbox from 'lucide-react/icons/inbox'
import IconTabAgents from 'lucide-react/icons/bot'
import IconTabTasks from 'lucide-react/icons/list-checks'
import IconTabChief from 'lucide-react/icons/sparkles'
import { ChiefDialog, useChief } from './Chief'
import { CHIEF_FLOAT_EVENT, useChiefFloat } from './ChiefFloat'
import { BottomBar } from './BottomBar'
import { openRef } from './refs'
import './v3.css'
import './shell.css'

/** The phone's rightmost tab: Chief's stream in one tap, or (never started) the Chief dialog to start it,
 *  as the sidebar's Chief row. Its badge: what waits on the person in Chief's stream (its open requests,
 *  e.g. its confirmations, and its tasks set to needs you). */
function ChiefTab({ on, counts }: { on: boolean; counts?: Record<string, { needs_you: number; requests?: number }> }) {
  const [st] = useChief()
  const nav = useNav()
  const [open, setOpen] = useState(false)
  const c = st?.session_id ? counts?.[st.session_id] : undefined
  const n = (c?.requests ?? 0) + (c?.needs_you ?? 0)
  return (
    <>
      <button type="button" data-testid="tab-chief" className={on ? 'on' : ''} onClick={() => (st?.session_id ? nav.agent(st.session_id) : setOpen(true))}>
        <IconTabChief size={22} strokeWidth={1.75} aria-hidden />
        Chief
        {n > 0 && (
          <span className="v-badge w" data-testid="tab-chief-badge">
            {n}
          </span>
        )}
      </button>
      {open && <ChiefDialog onClose={() => setOpen(false)} />}
    </>
  )
}

export function V3App() {
  const app = useApp()
  const { route, isPhone, isTablet, overlay, setOverlay, sessions, settings, layout, setLayout } = app
  const [board, reloadBoard, setBoard] = useBoard()
  // The Inbox's own project filter (its chips; this page only, not a scope of anything else).
  const [inboxProject, setInboxProject] = useState('')
  const [renamingTask, setRenamingTask] = useState<Task | null>(null)
  // A task's menu (the Tasks pane, search) renames in the same dialog.
  useEffect(() => {
    const on = (e: Event) => setRenamingTask((e as CustomEvent<Task>).detail)
    window.addEventListener(RENAME_TASK_DIALOG_EVENT, on)
    return () => window.removeEventListener(RENAME_TASK_DIALOG_EVENT, on)
  }, [])
  const nav = useNav()
  // The file open over the conversation (route f: ] / [ in the viewer step through the files).
  const [viewerSession, setViewerSession] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<Session | null>(null)
  // Tablet: the sidebar folds away on a task or an agent (two panes); the ☰ in the header brings it back.
  const [sbOpen, setSbOpen] = useState(false)
  // The agent's Tasks pane where there is no room for it beside the stream: unfolded over the stream.
  const [tasksOver, setTasksOver] = useState(false)
  // Every live agent, most recently active first (plain shells an older build left are listed apart, in AgentNav).
  const { agents } = useAgentLists()
  // The Agents page is the phone's bottom tab. Wider, the sidebar lists the agents (☰ on a tablet), so
  // #v=agents (a link, a back entry, a phone unfolded to a tablet) shows the Inbox; narrowed back to a
  // phone it is the Agents page again. The Board is gone: its links (#v=board) land on the Inbox (App.tsx).
  // #v=task&k=… (the task page is gone: old links, bookmarks, notifications) is on its way to the task's
  // agent (see the redirect below).
  const view = route.view === 'task' && route.k ? 'task' : route.view === 'agent' && route.s ? 'agent' : route.view === 'agents' && isPhone ? 'agents' : route.view === 'alltasks' ? 'alltasks' : route.view === 'search' ? 'search' : 'inbox'
  // All agents with a task picked: that task's agent (see useAllAgentsOwner), its header's and panes'.
  const allOwner = useAllAgentsOwner(board?.tasks ?? [])
  const current = view === 'agent' ? sessions?.find((s) => s.id === route.s) : view === 'alltasks' && allOwner ? sessions?.find((s) => s.id === allOwner) : undefined
  // The view has an agent's panes (terminal | shell | files): an agent's page, or All agents on a task.
  const agentPanes = view === 'agent' || (view === 'alltasks' && !!current)
  const side = useSidePanes(current)
  // The agent's terminal, its shell and its files each float over the content from the right (the
  // default; hidden again on a press or focus elsewhere), or are docked as panes (their header's pin
  // button switches). Each one's choice is kept in this browser. One float shows at a time: opening one
  // hides the others (they stay mounted, their sessions running, the files' tree as it was). A phone has
  // none: its sheet's tabs; a plain shell's terminal is its page, never floating.
  const [floatModes, setFloatModes] = useState<Record<FloatKind, FloatMode>>(() => ({ terminal: readFloatMode('terminal'), shell: readFloatMode('shell'), files: readFloatMode('files') }))
  const floating = (p: PaneKind): p is FloatKind => !isPhone && floatModes[p] === 'float' && !(p === 'terminal' && current?.kind === 'shell')
  const [over, setOver] = useState<FloatKind | null>(null)
  useEffect(() => setOver(null), [view, current?.id, isPhone])
  // A link to the agent's terminal (#…&tab=terminal) shows it.
  useEffect(() => {
    if (route.tab === 'terminal' && floating('terminal')) setOver('terminal')
  }, [route.s, route.tab, current?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // The docked panes (the floating ones are none of them).
  const sideOpen = side.open.filter((p) => !floating(p))
  useEffect(() => setSbOpen(false), [view, route.s, route.k])
  // All agents opened by its key with no room for the Tasks pane beside: it unfolds over the content on arrival.
  const tasksOnArrival = useRef(false)
  useEffect(() => {
    setTasksOver(tasksOnArrival.current && view === 'alltasks')
    tasksOnArrival.current = false
  }, [view, route.s])
  // Task columns are gone: an old #v=columns link lands on the Inbox, and the tasks once checked into
  // an agent's columns (kept in this browser) are forgotten.
  useEffect(() => {
    if (/(^#|&)v=columns(&|$)/.test(location.hash)) app.navigate({ view: 'main', k: null, s: null, m: null }, { push: false })
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith('minbox:v3-columns:')) localStorage.removeItem(k)
    } catch {
      /* storage off: nothing kept */
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // The agent's Tasks pane (desktop and tablet; a plain shell has none). Beside the stream, shown or
  // folded to a strip as the person left it (kept in the layout); with no room for it (the stream would
  // get narrower than MIN_STREAM: a portrait tablet with a side pane or the sidebar open, a narrow window
  // with side panes open) a strip that unfolds over the stream.
  const zoom = useZoom()
  const winW = useWindowWidth() / zoom
  // All agents has the same pane (every agent's tasks).
  const hasTasks = !isPhone && ((view === 'agent' && !!current && current.kind !== 'shell') || view === 'alltasks')
  // A tablet's default is narrower, so the stream keeps its room beside it.
  const tasksW = clamp(layout.v3TasksW ?? (isTablet ? 232 : 260), 200, 480)
  // The sidebar beside them (a tablet's only when the header's ☰ brought it back).
  const sbShownW = !isPhone && (!isTablet || sbOpen) ? clamp(layout.v3SidebarW ?? 236, 200, 480) : 0
  // The agent's side panes (terminal | shell | files after the stream), each its own width. When the stream
  // would get narrower than MIN_STREAM beside them, the Tasks pane folds to its strip first; still too
  // narrow, the panes squeeze toward MIN_PANE and the ones opened longest ago stop showing (fitPanes).
  const wantW = (p: PaneKind) => clamp(layout.v3PaneW?.[p] ?? (p === 'files' ? 400 : layout.v3WideW ?? Math.min(winW * 0.46, 760)), MIN_PANE, 4000)
  const openW = agentPanes ? sideOpen.reduce((n, p) => n + wantW(p), 0) : 0
  const tasksCompact = winW - sbShownW - tasksW - openW < MIN_STREAM
  const tasksShown = tasksCompact ? tasksOver : !layout.v3TasksHidden
  const showTasks = useCallback((show: boolean) => (tasksCompact ? setTasksOver(show) : setLayout({ v3TasksHidden: !show })), [tasksCompact, setLayout])
  const tasksSpace = !hasTasks ? 0 : tasksShown && !tasksCompact ? tasksW : 34
  const fitted = isPhone ? { shown: sideOpen, widths: {} } : fitPanes(sideOpen, wantW, winW - sbShownW - tasksSpace - MIN_STREAM - 2 * sideOpen.length)
  const shownPanes = agentPanes ? fitted.shown : []
  // The stream beside them (each pane's edge and border take a pixel or two): narrow, its header keeps to icons.
  const streamNarrow = !isPhone && shownPanes.length > 0 && winW - sbShownW - tasksSpace - shownPanes.reduce((n, p) => n + (fitted.widths[p] ?? 0), 0) < 480
  // Which panes float now (the callbacks below change with it).
  const floatsNow = FLOAT_KINDS.filter(floating).join(' ')
  const hideFloat = (k: FloatKind) => setOver((o) => (o === k ? null : o))
  const showPane = useCallback((p: PaneKind) => (floating(p) ? setOver(p) : side.show(p)), [floatsNow, side.show]) // eslint-disable-line react-hooks/exhaustive-deps
  const closePane = useCallback((p: PaneKind) => (floating(p) ? hideFloat(p) : side.close(p)), [floatsNow, side.close]) // eslint-disable-line react-hooks/exhaustive-deps
  const togglePane = useCallback(
    (p: PaneKind) => (floating(p) ? setOver((o) => (o === p ? null : p)) : shownPanes.includes(p) ? closePane(p) : showPane(p)),
    [shownPanes.join(' '), showPane, closePane, floatsNow], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // Float ⇄ pane: the one open stays open, the other way.
  const setFloatMode = (k: FloatKind, m: FloatMode) => {
    writeFloatMode(k, m)
    setFloatModes((ms) => ({ ...ms, [k]: m }))
    if (m === 'pane') {
      hideFloat(k)
      side.show(k)
    } else {
      side.close(k)
      setOver(k)
    }
  }
  // A float's width: its pane's (dragged on either), at least 420 to start with.
  const floatW = (k: FloatKind) => Math.round(Math.min(winW - 40, layout.v3PaneW?.[k] ?? Math.max(420, wantW(k))))
  const dragFloat = (k: FloatKind) => (dx: number, start: number) => setLayout({ v3PaneW: { ...layout.v3PaneW, [k]: Math.round(clamp(start - dx / zoom, 320, Math.max(320, winW - 40))) } })
  const floatCtl = (k: FloatKind): FloatCtl => ({
    float: floating(k) && agentPanes,
    open: floating(k) && agentPanes && over === k,
    width: floatW(k),
    close: () => hideFloat(k),
    resize: dragFloat(k),
    setMode: (m) => setFloatMode(k, m),
  })
  // The Inbox's Needs you plus its unread To read (every project): the badge, the phone's tab, the tab
  // title and the favicon count the same cards (inbox.ts).
  useInboxOverrides()
  const att = attentionCounts(board)
  const attention = att.needs + att.read
  const unread = board ? Object.values(board.agents).reduce((n, a) => n + a.unread, 0) : 0
  useEffect(() => {
    const n = settings.tab_count ? attention : 0
    document.title = n > 0 ? `(${n}) minbox` : 'minbox'
    setFaviconCount(n)
  }, [attention, settings.tab_count])
  useEffect(
    () => () => {
      document.title = 'minbox'
      setFaviconCount(0)
    },
    [],
  )
  // The task page is gone: #v=task&k=<task> becomes its agent's page with the task selected
  // (#s=<agent>&v=agent&k=<task>, replacing the entry). With no agent for it (see taskOwner): the Inbox.
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions
  const boardRef = useRef(board)
  boardRef.current = board
  useEffect(() => {
    if (route.view !== 'task' || !route.k || sessions === null) return
    const k = route.k
    const m = route.m
    let gone = false
    const go = (t: BoardTask | undefined) => {
      if (gone) return
      const s = t ? taskOwner(t, sessionsRef.current ?? []) : null
      if (s) return app.navigate({ view: 'agent', s, k, m, tab: 'inbox' }, { push: false })
      app.navigate({ view: 'main', s: null, k: null, m: null, tab: 'inbox' }, { push: false })
      if (!t) return app.toast('That task is gone')
      requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(`[data-testid="inbox-card"][data-task="${k}"]`)?.scrollIntoView({ block: 'nearest' })))
    }
    const known = boardRef.current?.tasks.find((x) => x.id === k)
    if (known) go(known)
    else
      v3.task(k)
        .then((d) => go(d.task))
        .catch(() => go(undefined))
    return () => {
      gone = true
    }
  }, [route.view, route.k, sessions === null]) // eslint-disable-line react-hooks/exhaustive-deps
  // A linked id opened directly (a new tab, a reload): #v=agent&m=<message> without its agent, #r=<request>
  // without its task. Looked up and replaced with where it is (lib/refLinks.ts, refs.ts); an open request
  // of no task (Chief's own card) resolves to the same route, its Inbox row selected.
  const unresolved = route.view === 'agent' && !route.s && route.m ? route.m : route.view === 'main' && !route.k && route.r ? route.r : null
  useEffect(() => {
    if (unresolved && sessions !== null) void openRef(unresolved, app, false)
  }, [unresolved, sessions === null]) // eslint-disable-line react-hooks/exhaustive-deps
  const openNew = useCallback((to?: string, mode?: NewMode) => setOverlay({ kind: 'v3-new', to, mode } as never), [setOverlay])
  // New agent: in the open agent's project by default (the dialog lets the person pick another, or a folder).
  const openNewAgent = useCallback(() => setOverlay({ kind: 'new-session', projectId: current?.project_id || undefined }), [setOverlay, current?.project_id])
  // The ＋ on a project's header in the agent list: the New agent dialog in that project.
  const newAgentIn = useCallback((pid?: string) => setOverlay({ kind: 'new-session', projectId: pid || undefined }), [setOverlay])
  // All agents with the keyboard on its first task (its key, the palette): the Tasks pane unfolds if it was folded.
  const openAllAgents = useCallback(() => {
    if (!isPhone && !tasksCompact && layout.v3TasksHidden) setLayout({ v3TasksHidden: false })
    if (!isPhone && tasksCompact) {
      if (view === 'alltasks') setTasksOver(true)
      else tasksOnArrival.current = true
    }
    app.navigate({ view: 'alltasks', s: null, k: null, m: null, tab: 'inbox' }, { push: route.view !== 'alltasks' || !!route.k })
    cursorOnFirstTask()
  }, [isPhone, tasksCompact, layout.v3TasksHidden, setLayout, app.navigate, route.view, route.k, view]) // eslint-disable-line react-hooks/exhaustive-deps
  const paletteCtx: PaletteCtx = { agent: current, panes: agentPanes && over && floating(over) ? [...shownPanes, over] : shownPanes, togglePane, tasksPane: hasTasks ? { shown: tasksShown, show: showTasks } : undefined, openNew, openNewAgent, openHelp: () => setOverlay({ kind: 'v3-help' } as never), rename: setRenaming, openAllAgents, openChief: isPhone ? undefined : () => window.dispatchEvent(new Event(CHIEF_FLOAT_EVENT)) }

  // ---- keys ----
  const keysRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keysRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement
    const typing = t.matches?.('input, textarea, select, [contenteditable=true]') || !!t.closest?.('.xterm')
    if (overlay) return
    if (e.key === 'Escape') {
      if (typing) return
      // A file open (its viewer's Esc leaves full screen, then closes it), or a menu that took the key.
      if (route.f || e.defaultPrevented || document.querySelector('[data-testid="attachment-viewer"]')) return
      // Back to where the person came from (as the header's ‹ does), else the Inbox.
      if (view !== 'inbox') {
        e.preventDefault()
        app.goBack((view === 'agent' || view === 'alltasks') && route.k ? { k: null } : undefined)
      }
      return
    }
    if (typing) return
    const plainKey = !(e.metaKey || e.ctrlKey || e.altKey)
    // R with text selected in the messages: reply quoting it (as the Reply bubble does). A key of the
    // selection, not a shortcut: without a selection a bare R does nothing.
    if (plainKey && !e.shiftKey && e.code === 'KeyR') {
      const sel = selectedInConversation()
      if (sel) {
        e.preventDefault()
        return quoteIntoComposer(sel)
      }
    }
    // One of the configurable shortcuts (its key from Settings › Keyboard; always with ⌘, ⌃ or ⌥).
    const hit = (id: ShortcutId) => matches(id, e)
    // F2 (or the key picked for it): rename the open task (in place).
    if ((plainKey && !e.shiftKey && e.key === 'F2') || hit('rename')) {
      if ((view === 'agent' || view === 'alltasks' || view === 'inbox') && route.k) {
        e.preventDefault()
        window.dispatchEvent(new Event(RENAME_TASK_EVENT))
        return
      }
    }
    if (hit('help')) {
      e.preventDefault()
      return setOverlay({ kind: 'v3-help' } as never)
    }
    if (hit('search')) {
      e.preventDefault()
      return nav.search()
    }
    if (hit('reply')) {
      // With text selected in the messages: quote it into the reply box (as the Reply bubble does).
      const sel = selectedInConversation()
      if (sel) {
        e.preventDefault()
        return quoteIntoComposer(sel)
      }
      const ta = document.querySelector<HTMLTextAreaElement>('.v-main textarea[data-composer]') ?? document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')
      if (ta) {
        e.preventDefault()
        ta.focus()
      }
      return
    }
    if (agentPanes && hit('files')) {
      e.preventDefault()
      return togglePane('files')
    }
    // The agent's Tasks pane (show / fold), its terminal.
    if ((view === 'agent' || view === 'alltasks') && hit('tasks-pane')) {
      e.preventDefault()
      if (hasTasks) showTasks(!tasksShown)
      return
    }
    if (agentPanes && hit('terminal')) return togglePane('terminal')
    if (hit('next-unread')) {
      // The first agent with unread messages (most recently active first).
      const counts = board?.agents ?? {}
      const next = agents.find((a) => (counts[a.id]?.unread ?? 0) > 0 && a.id !== route.s)
      if (next) nav.agent(next.id)
      else app.toast('Nothing unread')
      return
    }
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keysRef.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
  // All agents (the keyboard on its first task: j / k, h / l, Enter; see AgentTaskList) and the Inbox:
  // also from a text box (the reply box, a search field), caught before it sees the key (their default
  // keys, ⌃⌥A / ⌃⌥I on a Mac, type nothing; ⌥A alone is the box's: "å"). Not in a terminal: there ⌥
  // is Meta (ESC a) for the program in it.
  const navKeysRef = useRef<(e: KeyboardEvent) => void>(() => {})
  navKeysRef.current = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229 || overlay) return
    const id = matches('all-agents', e) ? 'all-agents' : matches('inbox', e) ? 'inbox' : null
    if (!id) return
    const t = (e.composedPath?.()[0] ?? e.target) as HTMLElement
    if (t?.closest?.('.xterm, [data-testid="terminal"]')) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    // Out of the text box, so the list's j / k (off while typing) take the next keys.
    if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur()
    if (id === 'all-agents') openAllAgents()
    else nav.inbox()
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => navKeysRef.current(e)
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])
  // ⌘N / Ctrl+N and ⌃⌥N / Alt+Shift+N (Settings › Keyboard): the New message dialog, from anywhere (also
  // a text box), minbox picking the agent from the words; already open: its text box takes the focus.
  // Ctrl / Alt in a terminal or the palette are theirs (Ctrl+N: next line, next item; Alt is Meta).
  const newKeysRef = useRef<(e: KeyboardEvent) => void>(() => {})
  newKeysRef.current = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return
    if (!matches('new-message', e) && !matches('new-message-alt', e)) return
    const t = (e.composedPath?.()[0] ?? e.target) as HTMLElement
    if (!e.metaKey && t?.closest?.('.xterm, [data-testid="terminal"], [data-testid="palette"]')) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    const open = document.querySelector<HTMLElement>('[data-testid="new-message-dialog"] textarea, [data-testid="new-goal-dialog"] textarea, [data-testid="new-goal-dialog"] input')
    if (open) return open.focus()
    openNew()
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => newKeysRef.current(e)
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])
  // Ctrl+` (Settings › Keyboard) shows and hides the agent's shell, also from inside a terminal (caught before it sees the key).
  const shellRef = useRef(() => {})
  shellRef.current = () => {
    if (agentPanes) togglePane('shell')
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.isComposing || !matches('shell', e)) return
      e.preventDefault()
      e.stopPropagation()
      shellRef.current()
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])

  const tasks = board?.tasks ?? []
  rememberTasks(tasks)
  const onOpenAttachment = (a: Attachment, m: V3Message) => {
    setViewerSession(m.session_id)
    if (a.kind === 'review') app.navigate({ view: 'review', r: a.id }, { push: true })
    else if (!opensBeside(a)) window.open(api.attachmentDownloadUrl(a.id), '_blank')
    else app.navigate({ f: a.id }, { push: true })
  }
  const byId = useSessionsById()
  let main: React.ReactNode
  const sideCtl: SideCtl = {
    shown: shownPanes,
    widths: fitted.widths,
    toggle: togglePane,
    show: showPane,
    close: closePane,
    only: side.only,
    drag: dragPane,
    floats: { terminal: floatCtl('terminal'), shell: floatCtl('shell'), files: floatCtl('files') },
  }
  if (view === 'task') main = <div className="v-empty" data-testid="task-redirect">Opening the task…</div>
  else if (view === 'agent') main = <StreamView id={route.s!} highlight={route.m} tasks={tasks} narrow={streamNarrow} side={sideCtl} sheet={isPhone && route.tab === 'tasks'} onOpenAttachment={onOpenAttachment} />
  else if (view === 'search') main = <SearchView />
  else if (view === 'agents') main = <AgentsList counts={board?.agents ?? {}} tasks={tasks} onNewAgent={newAgentIn} onRename={setRenaming} />
  else if (view === 'alltasks') main = <AllAgentsView agents={agents} tasks={tasks} highlight={route.m} agent={current} narrow={streamNarrow} side={sideCtl} sheet={isPhone && route.tab === 'tasks'} onOpenAttachment={onOpenAttachment} />
  else main = <InboxView board={board} reload={reloadBoard} project={inboxProject} setProject={setInboxProject} onOpenAttachment={onOpenAttachment} />
  const viewerSess = byId.get(viewerSession ?? route.s ?? '')
  // A viewer pushed on top of the view goes back (no duplicate entry of the view stays behind).
  const closeViewer = () => (history.state?.viewer ? history.back() : app.navigate({ f: null }, { push: false }))
  // Tablet: two panes. On a task or an agent the sidebar folds away (the ☰ in the header shows it again).
  const showSidebar = !isPhone && (!isTablet || view === 'inbox' || view === 'search' || view === 'agents' || sbOpen)
  const sidebarFolded = isTablet && !showSidebar
  useEffect(() => {
    setSidebarOpener(sidebarFolded ? () => setSbOpen(true) : null)
    return () => setSidebarOpener(null)
  }, [sidebarFolded])
  // ⌘K ! a project: its heading in the agent list, so a tablet's folded sidebar opens (the phone's palette
  // goes to the Agents tab itself).
  const reveal = useProjectReveal()
  const revealSeen = useRef(reveal.n)
  useEffect(() => {
    if (reveal.n === revealSeen.current) return
    revealSeen.current = reveal.n
    if (sidebarFolded) setSbOpen(true)
  }, [reveal.n]) // eslint-disable-line react-hooks/exhaustive-deps
  // Phone: the agent's sheet (its tasks, terminal, shell, files) is a history entry (#…&tab=tasks): back closes it.
  const sheet = isPhone && (view === 'agent' || view === 'alltasks') && route.tab === 'tasks'
  const wide = (view === 'agent' || view === 'alltasks') && (shownPanes.length > 0 || sheet)
  const sbW = clamp(layout.v3SidebarW ?? 236, 200, 480)
  const style = {
    '--v-sb-w': sbW + 'px',
    '--v-tasks-w': tasksW + 'px',
    ...(layout.v3SideW ? { '--v-side-w': layout.v3SideW + 'px' } : {}),
    ...(layout.v3WideW ? { '--v-wide-w': layout.v3WideW + 'px' } : {}),
  } as React.CSSProperties
  // The side panes' edges: on their left.
  // An agent's side pane's edge (on the stream's side of it): up to as wide as leaves the stream MIN_STREAM.
  // (A declaration: StreamView above gets it.)
  function dragPane(p: PaneKind) {
    return (dx: number, start: number) => {
      const now = document.querySelector<HTMLElement>(`.v-main > [data-side-pane="${p}"]`)?.offsetWidth ?? start
      const col = document.querySelector<HTMLElement>('.v-main > .v-col')?.offsetWidth ?? MIN_STREAM
      const w = clamp(start + -dx / zoom, MIN_PANE, Math.max(MIN_PANE, now + col - MIN_STREAM))
      // The others keep the widths they show now (squeezed ones too), so only this one moves.
      const others = Object.fromEntries(shownPanes.filter((q) => q !== p).map((q) => [q, fitted.widths[q]]))
      setLayout({ v3PaneW: { ...layout.v3PaneW, ...others, [p]: Math.round(w) } })
    }
  }
  const dragTasks = (dx: number, start: number) => setLayout({ v3TasksW: Math.round(clamp(start + dx / zoom, 200, 480)) })
  const dragSidebar = (dx: number, start: number) => setLayout({ v3SidebarW: Math.round(clamp(start + dx / zoom, 200, Math.max(200, Math.min(480, winW - 360)))) })
  const layoutKind = isPhone ? 'phone' : isTablet ? 'tablet' : 'desktop'
  // Chief's stream is open: its tab is on (not Agents').
  const onChief = view === 'agent' && byId.get(route.s ?? '')?.role === 'chief'
  // The bottom bar (desktop and tablet) while it has items: for now Chief's (once it has a session; on
  // Chief's own page its items hide, the bar stays). Its panel floats above the bar's right end.
  const chiefFloat = useChiefFloat({ tasks: board?.tasks ?? [], counts: board?.agents, hidden: isPhone || onChief, onOpenAttachment })
  const bottomBar = !isPhone && chiefFloat.available
  return (
    <div className="v-app" data-testid="v3-app" data-view={view} data-layout={layoutKind} data-panes={agentPanes ? shownPanes.join(' ') : undefined} data-bottombar={bottomBar || undefined} style={style}>
      {showSidebar && (
        <nav className="v-sidebar" data-testid="sidebar">
          <ConnectionBanner />
          <PairRequestBanner />
          <NotificationAsk />
          <SidebarNav view={view} board={board} selAgent={route.s} onRename={setRenaming} onNewAgent={newAgentIn} />
        </nav>
      )}
      {showSidebar && <Resizer testid="sidebar-resizer" className="v-rz-sb" measure={() => document.querySelector<HTMLElement>('.v-sidebar')?.offsetWidth ?? sbW} onDrag={dragSidebar} />}
      {hasTasks && view === 'agent' && <TasksPane tasks={board?.tasks ?? []} sessionId={route.s!} shown={tasksShown} overlay={tasksCompact} onToggle={showTasks} />}
      {hasTasks && view === 'alltasks' && <AllTasksPane tasks={board?.tasks ?? []} agents={agents} shown={tasksShown} overlay={tasksCompact} onToggle={showTasks} />}
      {hasTasks && tasksShown && !tasksCompact && <Resizer testid="tasks-resizer" className="v-rz-tasks" measure={() => document.querySelector<HTMLElement>('.v-tasks')?.offsetWidth ?? tasksW} onDrag={dragTasks} />}
      {isPhone && (
        <>
          <ConnectionBanner />
          <PairRequestBanner />
          <NotificationAsk />
        </>
      )}
      <main className={'v-main' + (wide ? ' wide' : '') + ((view === 'agent' || view === 'alltasks') && !wide ? ' conv' : '')}>
        {main}
      </main>
      {isPhone && (
        <div className="v-tabs" data-testid="phone-tabs">
          {(
            [
              ['inbox', IconTabInbox, 'Inbox', attention, 'w'],
              ['alltasks', IconTabTasks, 'Tasks', 0, ''],
              ['agents', IconTabAgents, 'Agents', unread, 'u'],
            ] as const
          ).map(([v, I, l, c, k]) => (
            <button
              type="button"
              key={v}
              data-testid={'tab-' + (v === 'alltasks' ? 'tasks' : v)}
              className={view === v || (v === 'agents' && view === 'agent' && !onChief) || (v === 'inbox' && view === 'task') ? 'on' : ''}
              onClick={() => (v === 'inbox' ? nav.inbox() : v === 'agents' ? nav.agents() : app.navigate({ view: 'alltasks', s: null, k: null, m: null, tab: 'inbox' }, { push: view !== 'alltasks' || !!route.k }))}
            >
              <I size={22} strokeWidth={1.75} aria-hidden />
              {l}
              {c > 0 && <span className={'v-badge ' + k}>{c}</span>}
            </button>
          ))}
          <ChiefTab on={onChief} counts={board?.agents} />
        </div>
      )}
      {bottomBar && <BottomBar end={chiefFloat.items} />}
      {chiefFloat.panel}
      <Switcher view={view} tasks={board?.tasks ?? []} />
      {overlay?.kind === 'palette' && <V3Palette ctx={paletteCtx} onClose={() => setOverlay(null)} />}
      {renaming && <RenameAgentDialog session={renaming} onClose={() => setRenaming(null)} />}
      {renamingTask && (
        <RenameTaskDialog
          task={renamingTask}
          onClose={() => setRenamingTask(null)}
          onShow={(title) => setBoard((b) => (b ? { ...b, tasks: b.tasks.map((x) => (x.id === renamingTask.id ? { ...x, title } : x)) } : b))}
          onSaved={reloadBoard}
        />
      )}
      {overlay &&
        (overlay as { kind: string }).kind === 'v3-new' &&
        ((overlay as { mode?: NewMode }).mode === 'goal' ? (
          <NewGoalDialog agents={agents} initialTo={(overlay as { to?: string }).to} onMode={(mode) => openNew((overlay as { to?: string }).to, mode)} onClose={() => setOverlay(null)} />
        ) : (
          <NewMessageDialog agents={agents} tasks={board?.tasks ?? []} initialTo={(overlay as { to?: string }).to} onMode={(mode) => openNew((overlay as { to?: string }).to, mode)} onClose={() => setOverlay(null)} />
        ))}
      {overlay && (overlay as { kind: string }).kind === 'v3-help' && <HelpDialog onClose={() => setOverlay(null)} />}
      {route.f && (
        <div className="v-overlay" style={{ padding: 0, alignItems: 'stretch' }} data-testid="attachment-overlay" onClick={closeViewer}>
          <div style={{ flex: 1, background: 'var(--mb-bg)', display: 'flex', flexDirection: 'column', minWidth: 0 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', padding: 6 }}>
              <button type="button" className="v-btn" data-testid="close-viewer" onClick={closeViewer}>
                Close · Esc
              </button>
            </div>
            <div style={{ flex: 1, minHeight: 0 }}>
              <AttachmentViewer attachmentId={route.f} sessionName={viewerSess?.name ?? ''} sessionCwd={viewerSess?.cwd ?? ''} phone={isPhone} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * ⌘N (or ⌃⌥N, the button, the palette): a message to an agent or to a new agent. The agent decides
 * what it is. As the person types (600 ms after they stop, and again on Send if not yet done) minbox
 * picks the agent from the words (POST /api/v3/route: a task id, @agent, #project, keywords, else the
 * helper model) and maybe one of its open tasks; the pick shows in To marked "auto", with its reason.
 * Not sure: To stays empty, a notice asks the person to choose, Send waits for it. Picking an agent,
 * a task, "Let minbox choose" or a new agent by hand sticks (no more auto changes). Opened from an
 * agent's page (the palette), To is that agent. Nothing is sent before the person presses Send.
 *
 * "Let minbox choose" (picked by hand, or by picking another project): the server's helper picks one of
 * that project's running agents whose work fits, else a new agent starts in it (POST /api/v3/new with
 * project_id and without to).
 */
function NewMessageDialog({ agents, tasks, initialTo, onMode, onClose }: { agents: Session[]; tasks: BoardTask[]; initialTo?: string; onMode: (m: NewMode) => void; onClose: () => void }) {
  const { error, projects, toast, setOverlay, sessions } = useApp()
  const nav = useNav()
  const chief = (sessions ?? []).find((s) => s.role === 'chief' && !s.archived_at)
  const agentOf = (id: string) => (id && id !== 'new' && id !== 'auto' ? (agents.find((a) => a.id === id) ?? (chief?.id === id ? chief : undefined)) : undefined)
  const [picked, setPicked] = useState(() => defaultNewProject(projects, initialTo ? agentOf(initialTo) : undefined))
  // The person's pick of To (null: minbox picks from the text).
  const [toPick, setTo] = useState<string | null>(initialTo ?? null)
  // The person's pick of the task (null: the auto one, if any; '': none).
  const [taskPick, setTaskPick] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  // The last routing answer, for the text it was asked for.
  const [route, setRoute] = useState<{ text: string; res: RouteResult } | null>(null)
  const [routing, setRouting] = useState(false)
  const routeAbort = useRef<AbortController | null>(null)
  const text = body.trim()
  const fresh = route && route.text === text ? route.res : null
  const auto = toPick === null
  const autoTo = auto && fresh?.session_id && agentOf(fresh.session_id) ? fresh.session_id : ''
  const to = auto ? autoTo : toPick
  // Projects may load after the dialog opens; an agent's project follows the agent.
  const project = agentOf(to)?.project_id || picked || defaultNewProject(projects, initialTo ? agentOf(initialTo) : undefined)
  const canAuto = !!project
  const agentTasks = agentOf(to) ? tasks.filter((t) => t.status !== 'done' && t.agents.some((a) => a.session_id === to)) : []
  const autoTask = autoTo && fresh?.task_id ? fresh.task_id : ''
  const task = agentOf(to) ? (taskPick ?? autoTask) : ''
  const resolve = useCallback(async (t: string): Promise<RouteResult | null> => {
    routeAbort.current?.abort()
    const ac = new AbortController()
    routeAbort.current = ac
    setRouting(true)
    try {
      const res = await v3.route(t, ac.signal)
      if (ac.signal.aborted) return null
      setRoute({ text: t, res })
      return res
    } catch {
      if (ac.signal.aborted) return null
      const res: RouteResult = { session_id: '', confidence: 0, reason: 'minbox could not pick', source: 'none' }
      setRoute({ text: t, res })
      return res
    } finally {
      if (routeAbort.current === ac) setRouting(false)
    }
  }, [])
  // Asked 600 ms after the person stops typing, while To is minbox's.
  useEffect(() => {
    if (!auto || !text || (route && route.text === text)) return
    const id = window.setTimeout(() => void resolve(text), 600)
    return () => window.clearTimeout(id)
  }, [auto, text, route, resolve])
  useEffect(() => () => routeAbort.current?.abort(), [])
  const pickProject = (id: string) => {
    setPicked(id)
    // An agent of another project is not where this goes any more: minbox chooses in the new one.
    if (agentOf(to) && agentOf(to)!.project_id !== id) setTo('auto')
  }
  const pickTo = (v: string) => {
    setTaskPick(null)
    if (v === '') return setTo(null) // back to minbox's pick
    setTo(v)
    const a = agentOf(v)
    if (a?.project_id) setPicked(a.project_id)
  }
  const compose = useComposeFiles('v3:new')
  const { files, addFiles, addPastedText, remove } = compose
  const io = fileInputHandlers(addFiles, addPastedText)
  const fileInput = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const mention = useMentions({ sessionId: agentOf(to) ? to : null, value: body, onChange: setBody, inputRef: bodyRef, agents: false })
  const uploading = files.some((f) => f.state === 'uploading')
  const hasContent = !!text || files.some((f) => f.state === 'done')
  // minbox's pick, asked and not sure (or nothing to pick from): the person chooses.
  const unsure = auto && ((!!fresh && !autoTo) || (!text && hasContent))
  const canSend = hasContent && !uploading && !busy && !unsure && (auto || to !== 'auto' || canAuto)
  const send = async () => {
    if (!canSend) return
    setBusy(true)
    try {
      let dest = to
      let about = task
      if (auto && !autoTo) {
        // Not asked yet for these words: ask now; sent only to a sure pick (else the notice shows).
        const res = await resolve(text)
        if (!res?.session_id || !agentOf(res.session_id)) return setBusy(false)
        dest = res.session_id
        about = taskPick ?? res.task_id ?? ''
      }
      const sendTo = dest === 'auto' ? '' : dest
      const ups = uploadIds('v3:new')
      const pid = agentOf(dest)?.project_id || project
      const m = await v3.newMessage({ to: sendTo, project_id: pid, words: text, name: dest === 'new' ? name.trim() : undefined, uploads: ups.length ? ups : undefined, task_id: agentOf(dest) && about ? about : undefined })
      if (pid) rememberNewProject(pid)
      clearFiles('v3:new')
      onClose()
      const a = agentOf(dest)
      if (a) {
        // Sent to a known agent: the person stays where they are; the toast opens the message.
        const t = about ? tasks.find((x) => x.id === about) : undefined
        toast(`Sent to ${a.role === 'chief' ? 'Chief' : a.name}${t ? ' · ' + t.title : ''}`, { action: 'View', onAction: () => nav.agent(a.id, m.id) })
        return
      }
      if (dest === 'new') toast('Started a new agent')
      // A new agent, or minbox's pick at send: the message lands in that agent's stream.
      const target = await waitSession(m.thread_id)
      if (target) nav.agent(target)
    } catch (e) {
      error(e)
      setBusy(false)
    }
  }
  const pending = auto && !!text && !fresh
  const chiefOption = chief && !agents.some((a) => a.id === chief.id)
  return (
    <div className="v-overlay" onMouseDown={onClose} data-testid="new-message-dialog">
      <div className="v-dialog" role="dialog" aria-label="New message" onMouseDown={(e) => e.stopPropagation()}>
        <div className="v-dhead">
          <h3>New message</h3>
          <NewModeToggle mode="message" onMode={onMode} />
        </div>
        {!project && (
          <div className="v-rowf" data-testid="no-project">
            There is no project yet: start an agent in a folder first, then write to it.
            <button type="button" className="v-btn pri" onClick={() => setOverlay({ kind: 'new-session' })}>
              New agent…
            </button>
          </div>
        )}
        <ProjectPicker value={project} onChange={pickProject} />
        <div className="v-rowf">
          To
          <select className="v-route-sel" aria-label="To" data-testid="new-to" data-auto={autoTo ? 'true' : undefined} value={to} onChange={(e) => pickTo(e.target.value)}>
            <option value="">{pending || routing ? 'Picking from what you write…' : auto ? 'Choose an agent (or write and minbox picks)' : 'Pick from what you write'}</option>
            {canAuto && <option value="auto">Let minbox choose in the project at send (an agent whose work fits, else a new one)</option>}
            {chiefOption && <option value={chief.id}>Chief</option>}
            <AgentOptions agents={agents} />
            <option value="new">New agent…</option>
          </select>
          {autoTo && (
            <span className="v-route-auto" data-testid="new-route-auto" title={fresh?.reason}>
              auto
            </span>
          )}
          {to === 'new' && <input type="text" aria-label="Agent name" placeholder="name (optional)" value={name} onChange={(e) => setName(e.target.value)} />}
          {to === 'new' && (
            <button type="button" className="v-link" data-testid="new-agent-options" title="Choose the agent's kind (Claude Code, Pi, OpenCode), folder and host" onClick={() => setOverlay({ kind: 'new-session', projectId: project || undefined })}>
              Kind, folder, host…
            </button>
          )}
        </div>
        {agentOf(to) && (
          <div className="v-rowf">
            About
            <select className="v-route-sel" aria-label="Task" data-testid="new-task" data-auto={task && taskPick === null && autoTask ? 'true' : undefined} value={task} onChange={(e) => setTaskPick(e.target.value)}>
              <option value="">No task: the agent files it</option>
              {task && !agentTasks.some((t) => t.id === task) && <option value={task}>{task}</option>}
              {agentTasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
            {task && taskPick === null && autoTask && (
              <span className="v-route-auto" data-testid="new-task-auto" title={fresh?.reason}>
                auto
              </span>
            )}
          </div>
        )}
        {autoTo && fresh?.reason && (
          <div className="v-route-why" data-testid="new-route-reason">
            minbox picked {agentOf(autoTo)?.role === 'chief' ? 'Chief' : agentOf(autoTo)?.name}: {fresh.reason}. Pick another to change it.
          </div>
        )}
        {unsure && (
          <div className="v-route-why warn" data-testid="new-route-notice" role="status">
            Couldn't pick an agent — choose one{fresh?.reason && text ? ` (${fresh.reason})` : ''}.
          </div>
        )}
        <ComposeFileTiles files={files} onRemove={remove} onPutBack={(f) => (f.pasted ? (setBody((b) => b + f.pasted!.text), remove(f.key)) : undefined)} />
        <div style={{ position: 'relative' }}>
          <textarea
            autoFocus
            ref={bodyRef}
            {...mention.handlers}
            onPaste={io.onPaste}
            onDragOver={io.onDragOver}
            onDrop={io.onDrop}
            data-testid="new-body"
            placeholder="Ask or tell an agent something… minbox picks the agent from what you write (@agent, #project, or just the subject)"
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
          <button type="button" className="v-btn pri" data-testid="new-send" disabled={!canSend} onClick={() => void send()} title={`Send (${isMac() ? '⌘↵' : 'Ctrl+Enter'})`}>
            Send
            <SendKey />
          </button>
        </div>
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

function HelpDialog({ onClose }: { onClose: () => void }) {
  const openOnboarding = useOpenOnboarding()
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [onClose])
  useShortcuts()
  const { navigate } = useApp()
  const k = shortcutLabel
  const sw = k('task-switcher')
  // The configurable keys show as picked in Settings › Keyboard.
  const both = (a: string, b: string) => [a, b].filter(Boolean).join(' · ')
  // Shortcuts with no key (the default for most) are left out: they are on buttons and in the palette.
  const rows: [string, string][] = (
    [
      [k('help'), 'This help'],
      [k('palette'), 'Quick actions: go to a task, an agent or a project (its heading in the agent list), or run an action (> actions · @ agents · # tasks · ! projects)'],
      [both(k('new-message'), k('new-message-alt')), `New message: minbox picks the agent from what you write (${k('new-message') || 'the first key'} only where the browser lets it through: an installed app's window; ${k('new-message-alt') || 'the second key'} everywhere)`],
      [k('search'), 'Search'],
      [k('inbox'), 'Inbox'],
      [k('all-agents'), 'All agents, on its first task'],
      ['J / K', 'Inbox: next / previous item (↓ / ↑ in the list; folded groups are skipped)'],
      ['O · Enter', "Inbox: the selected item's reply box (Esc there: back to the list)"],
      ['J / K', 'All agents: next / previous task'],
      ['H / L', 'All agents: previous / next section (open, blocked, recently done, quiet for 24h+, done this week; folded ones skipped)'],
      ['Enter', 'All agents: open the task (Esc leaves the list)'],
      ['⌘↵', 'Send the message (with any answers picked in the task or stream)'],
      [both(k('rename'), 'F2'), 'Rename the open task'],
      [k('undo'), 'Undo the last action (done, archive)'],
      [k('next-unread'), 'Next agent with unread messages'],
      [k('reply'), 'Reply: quote the selected text, or focus the reply box'],
      ['R with text selected', 'Reply quoting it (the selected text in a message)'],
      [k('terminal'), 'Terminal of the agent (show / hide; it stands beside the shell and the files)'],
      [k('tasks-pane'), 'Tasks pane of the agent (show / fold); check tasks there to see them side by side'],
      [k('shell'), 'Shell of the agent (show / hide)'],
      [sw, 'Recent tasks of every agent: tap to flip to the previous one; hold and press again for older ones (⇧ back), release to open, Esc to stay'],
      [k('files'), 'Files of the agent (show / hide)'],
      [k('decide'), 'Decision mode (when on in Settings)'],
      ['Esc', 'Close / back (where you came from, else the Inbox)'],
    ] as [string, string][]
  ).filter(([key]) => key)
  return (
    <div className="v-overlay" onMouseDown={onClose} data-testid="help-dialog">
      <div className="v-dialog v-help" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Keyboard</h3>
        <table>
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k + v}>
                <td>
                  <span className="v-kbd">{k}</span>
                </td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="v-help-note">New agent: the ＋ beside a project&apos;s name in the agent list (or {k('palette')} › New agent). A project heading folds with a click, drags to reorder, and has the project&apos;s menu on … (or right-click, Shift+F10).</p>
        <p className="v-help-note">
          <button
            type="button"
            className="v-link"
            data-testid="help-change-keys"
            onClick={() => {
              onClose()
              navigate({ view: 'settings', ss: 'keyboard' }, { push: true })
            }}
          >
            Change the keys
          </button>{' '}
          in Settings › Keyboard. Apart from R on selected text and the moves in a list (J / K, H / L in All agents, J / K, O and ⇧L in the Inbox), there are no single-key shortcuts: the other actions (search, new message, reply, the agent&apos;s panes…) are on their buttons and in {k('palette')}, and take a key with ⌘, ⌃ or ⌥ there.
        </p>
        <p className="v-help-note">
          New to minbox?{' '}
          <button type="button" className="v-link" data-testid="help-introduction" onClick={openOnboarding}>
            Show the introduction
          </button>{' '}
          (projects, agents and tasks, step by step).
        </p>
      </div>
    </div>
  )
}
