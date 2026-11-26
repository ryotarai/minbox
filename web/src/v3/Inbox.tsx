// The Inbox (home), as a mail app: a list on the left and the selected item on the right.
// It is the one place for tasks: the list groups every task by its status (inboxState.ts), in this
// order: NEEDS YOU, TO READ (finished work whose report is unread), WORKING (its quiet ones, read and
// still for 24 hours, folded inside it), WAITING ON OTHERS, LATER and DONE (today or this week, the
// group's scope chip; older ones through Search); each group's header says how many and folds it (kept
// in this browser). A row's right-click / long press is the task's menu (rename, done, its agent…). Each open request is a row of its own at the
// top of Needs you (blocking) or To read (InboxRequestCards.tsx); a task in Needs you only for its
// requests has no row of its own. A row is one item in two lines: its status dot, its title (bold while
// unread), its age, then agent · project and the one line on where it stands, with its open requests.
// The selected item lives in the URL (#k=<task>, a request row #k=<task>&r=<request>, a request of no
// task #r=<request> alone), so links, reloads and back / forward keep it. The right pane is the task as
// its agent's page shows it (TaskView: its card, its conversation, its requests answerable in place, the
// reply box; seeing it reads it), under a bar with where it is, the agent's headline (its state, name and
// ⋯ menu), why it needs you, Later, the links out and the agent's terminal / shell / files (beside the
// Inbox, as on the agent's page; V3App holds them); a request of no task is the request alone. While selected, a task keeps its place in the list
// (as in a mail app: it moves once another is picked).
// Keys (not while typing or with a dialog open): j / k the next and previous item (folded groups are
// skipped), ↓ / ↑ too in the list, o or ↵ the detail's reply box, Esc (in the detail) back to the list,
// ⇧L Later. The list and the detail are split by a draggable edge. On a phone the list is the page and
// an item opens full screen with a back button (a sideways swipe steps, drawerSwipe.ts).
// Later (as in a mail app): the person sets an item aside (its button, or ⇧L; optionally until a time);
// it waits in LATER, out of the counts, and comes back by itself when something new happens on its task
// (the server's rule, store/later.go) or at the time picked, or at once with Move back.
// At the list's foot: the questions and reports that left on their own today, with why.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Attachment, Project, Session } from '../api'
import { backTarget, useApp } from '../lib/app'
import { agentKindLabel } from '../lib/agents'
import { ProjectIcon } from '../components/ProjectMenu'
import { IconAgentKind, IconArrowLeft, IconCheck, IconChevronDown, IconChevronRight, IconClock, IconGoal, IconPlus, IconSearch, IconUndo } from '../components/icons'
import { MenuItem, MenuLabel, Popover } from '../components/ui'
import { usePullToRefresh } from '../lib/reload'
import { shortcutLabel } from '../lib/shortcuts'
import { ago, isTaskRead, hhmm, leaves, standing, v3, type Board, type BoardTask, type V3Message } from './data'
import type { Route } from '../lib/app'
import { useListContextMenu } from '../components/ContextMenu'
import { TaskMenu } from './TaskMenu'
import { AgentHeadline, AgentPaneToggles } from './AgentPanes'
import { StaleAgentBanner } from './StaleAgent'
import type { SideCtl } from './StreamView'
import { ProjectChips, StatusDot, useNav, useSessionsById } from './parts'
import { RequestPager, pageTitle } from './Requests'
import { ChiefProposalsBatch } from './ChiefProposal'
import { RequestCard, cardOf, laterText, requestCards, untilText, type ReqCard } from './InboxRequestCards'
import { preselect, type Request } from './requestData'
import { TaskView } from './TaskView'
import { useDrawerSwipe } from './drawerSwipe'
import { Resizer, clamp, useZoom } from './layout'
import { COLS, DAY, asksOf, baseColumnOf, clearedReasons, columns, isQuiet, laterOf, loadCleared, saveCleared, setDoneScope, setLaterLocal, useDoneScope, useInboxOverrides, type Cleared, type Col, type DoneScope, type Seen } from './inboxState'

type Ctx = {
  byId: Map<string, Session>
  projectOf: (id: string) => Project | undefined
  /** The list shows more than one project: the rows name theirs. */
  manyProjects: boolean
  glow: Set<string>
  reload: () => void
  onOpenAttachment: (a: Attachment, m: V3Message) => void
  /** The person acted on the task here (answered, read): the cleared list leaves it out. */
  acted: (id: string) => void
  phone: boolean
  /** The open requests of the shown projects (a row each; a task row counts its own). */
  requests: Request[]
  /** The selected item's key ('k:<task>' or 'r:<request>'), and selecting one. */
  sel: string | null
  select: (s: Stop, push?: boolean) => void
  /** Selects it and puts the keys in the detail's reply box (↵ on a row). */
  selectAndReply: (s: Stop) => void
  /** Finds a task by id (a request row names its task). */
  taskOf: (id: string) => BoardTask | undefined
  /** Sets an item aside (until: when it comes back by itself), or brings it back when it is in Later. */
  later: (it: LaterItem, until?: Date) => void
  /** Every task on the board (the detail's conversation names them). */
  tasks: BoardTask[]
  /** A row's right-click / long press / Shift+F10: the task's menu (its props for the row). */
  rowMenu: RowMenu
  /** The Done group's scope (today or this week). */
  scope: DoneScope
}

type RowMenu = (t: BoardTask) => ReturnType<ReturnType<typeof useListContextMenu<BoardTask>>['props']>

/** What Later acts on: a task row or a request row. */
type LaterItem = { t: BoardTask } | { c: ReqCard }

/** The "Later until…" choices: in an hour, tomorrow at 9:00, next Monday at 9:00. */
const UNTIL: { id: string; label: string; at: () => Date }[] = [
  { id: 'hour', label: 'In 1 hour', at: () => new Date(Date.now() + 3600_000) },
  {
    id: 'tomorrow',
    label: 'Tomorrow morning',
    at: () => {
      const d = new Date()
      d.setDate(d.getDate() + 1)
      d.setHours(9, 0, 0, 0)
      return d
    },
  },
  {
    id: 'week',
    label: 'Next week',
    at: () => {
      const d = new Date()
      d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7))
      d.setHours(9, 0, 0, 0)
      return d
    },
  },
]

/** The item's Later state (null: in its group). */
const laterState = (it: LaterItem) => ('t' in it ? laterOf(it.t.id, it.t) : it.c.later)

/** One item of the list, in the order of j / k: a request row or a task row. shown: not in a folded group. */
type Stop = { key: string; task: string; r: string | null; shown?: boolean }

const agentOf = (t: BoardTask, byId: Map<string, Session>): Session | undefined => byId.get(t.last_agent) ?? byId.get(t.agents[0]?.session_id ?? '')

/** The agent of the Inbox's selected item (its detail bar's headline, and the terminal / shell / files
 *  beside it): the selected task's (its last agent, else its first), else the asker of a selected request
 *  of no task. null: nothing selected, or no agent known. */
export function inboxAgentId(board: Board | null, route: Route, byId: Map<string, Session>): string | null {
  if (route.view !== 'main') return null
  if (route.k) {
    const t = board?.tasks.find((x) => x.id === route.k)
    const a = t ? agentOf(t, byId) : undefined
    if (a) return a.id
  }
  const r = route.r ? board?.requests?.find((x) => x.id === route.r) : undefined
  return r && byId.has(r.session_id) ? r.session_id : null
}
const since = (iso: string | null | undefined) => {
  const a = ago(iso)
  return !a ? '' : a === 'now' ? 'just now' : a + ' ago'
}
/** When the row last changed, as its group orders it. */
const cardAt = (t: BoardTask) => (t.status === 'done' ? (t.done_at ?? t.updated_at) : t.status === 'needs_you' ? (t.status_at ?? t.last_activity) : t.last_activity)
const progressOf = (t: BoardTask): [number, number] => {
  const items = t.kind === 'goal' && (t.criteria?.length ?? 0) > 0 ? t.criteria : leaves(t.steps ?? [])
  return [items.filter((s) => s.done).length, items.length]
}

// ---- the list's folded groups (this browser) ----

const FOLD_KEY = 'minbox:inbox-folded'
function readFolded(): Col[] {
  try {
    const v = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is Col => COLS.some((c) => c.id === x)) : []
  } catch {
    return []
  }
}
function useFolded(): [Set<Col>, (c: Col) => void] {
  const [folded, setFolded] = useState(() => new Set(readFolded()))
  const toggle = (c: Col) =>
    setFolded((f) => {
      const n = new Set(f)
      if (n.has(c)) n.delete(c)
      else n.add(c)
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify([...n]))
      } catch {
        /* storage off: kept for this page only */
      }
      return n
    })
  return [folded, toggle]
}

/** Whether WORKING's "Quiet for 24h+" fold is open (this browser; folded by default). */
const QUIET_OPEN_KEY = 'minbox:quiet-tasks-open'
function useQuietOpen(): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(QUIET_OPEN_KEY) === '1'
    } catch {
      return false
    }
  })
  const set = (v: boolean) => {
    setOpen(v)
    try {
      if (v) localStorage.setItem(QUIET_OPEN_KEY, '1')
      else localStorage.removeItem(QUIET_OPEN_KEY)
    } catch {
      /* storage off: this page only */
    }
  }
  return [open, set]
}

/** The selector of an item's row in the list. */
const rowSel = (key: string) => (key.startsWith('r:') ? `[data-testid="inbox-request-card"][data-request="${key.slice(2)}"]` : `[data-testid="inbox-card"][data-task="${key.slice(2)}"]`)
const rowEl = (key: string | null) => (key ? document.querySelector<HTMLElement>(rowSel(key)) : null)

/** A dialog, the palette, a menu or a file open: the list's keys are off. */
const covered = () => !!document.querySelector('[data-testid="attachment-viewer"], .v-overlay, [role="dialog"]:not(.v-chieffloat), [role="menu"], [role="listbox"], [data-testid="palette"]')

/** Puts the keys in the detail's reply box (once it is there). */
function focusReply() {
  let n = 0
  const tick = () => {
    const ta = document.querySelector<HTMLTextAreaElement>('[data-testid="inbox-detail"] textarea[data-composer]')
    if (ta) ta.focus()
    else if (++n < 40) setTimeout(tick, 50)
  }
  tick()
}

export function InboxView({
  board,
  reload,
  project,
  setProject,
  onOpenAttachment,
  side,
}: {
  /** Every project's tasks (the chips narrow them here). */
  board: Board | null
  reload: () => void
  project: string
  setProject: (id: string) => void
  onOpenAttachment: (a: Attachment, m: V3Message) => void
  /** The selected item's agent's panes (desktop and tablet; see inboxAgentId): the detail bar's toggles. */
  side?: SideCtl
}) {
  const app = useApp()
  const { setOverlay, projects, isPhone, isTablet, route, navigate, overlay, layout, setLayout } = app
  const byId = useSessionsById()
  const nav = useNav()
  const zoom = useZoom()
  useInboxOverrides()
  const scroll = useRef<HTMLDivElement>(null)
  usePullToRefresh(scroll, !!board && isPhone)
  const live = !!project && !!projects?.some((p) => p.id === project)
  const all = board?.tasks ?? null
  const shown = useMemo(() => (all && live ? all.filter((t) => t.project_id === project) : all), [all, live, project])
  const scope = useDoneScope()
  const now = Date.now()
  const byCol = columns(shown ?? [], now, scope)
  const { cleared, acted } = useCleared(all, byId)
  const projectOf = (id: string) => projects?.find((p) => p.id === id) ?? undefined
  const [folded, toggleFold] = useFolded()
  const [older, setOlder] = useState(false)
  const [quietOpen, setQuietOpen] = useQuietOpen()
  // The open requests (of the shown project) are rows: the blocking ones at the top of Needs you, the
  // others at the top of To read (Needs you stays what stops an agent). A task in Needs you only for its
  // blocking requests has no row of its own there (its requests are).
  const reqs = useMemo(() => (board?.requests ?? []).filter((r) => r.status === 'open' && (!live || r.project_id === project)), [board, live, project])
  const rc = requestCards(reqs)
  const cardsOf = [...rc.needs, ...rc.read, ...rc.later]
  // A task in Needs you for its blocking requests has no row of its own, also while they are in Later.
  const asked = new Set([...rc.needs, ...rc.later.filter((c) => c.blocking)].map((c) => c.task))
  const cols: Record<Col, BoardTask[]> = { ...byCol, needs: byCol.needs.filter((t) => !asked.has(t.id)) }
  // The selection: the task named in the URL (#k=…), or a request of it (&r=…), or a request of no task
  // (Chief's confirmations, a stream's own asks: &r=… alone).
  const openId = route.view === 'main' ? route.k || null : null
  const openCard = route.view === 'main' ? cardOf(cardsOf, route.r) : undefined
  const sel = openCard ? openCard.key : openId ? 'k:' + openId : null
  const selRef = useRef(sel)
  selRef.current = sel
  // The counts are the groups as they are now.
  const counted = Object.fromEntries(COLS.map((c) => [c.id, cols[c.id].length])) as Record<Col, number>
  // A report seen here keeps its place in To read (read, no longer bold) while the Inbox stays open, as a
  // mail app's list does (seeing it reads it, which would move it to Done under the cursor, and k would
  // not find it again). Other moves (a status changed, an answer sent, the agent at work again) show at once.
  const stay = useRef(new Set<string>())
  const colNow = (id: string) => COLS.find((c) => cols[c.id].some((t) => t.id === id))?.id ?? null
  if (sel?.startsWith('k:') && colNow(sel.slice(2)) === 'read') stay.current.add(sel.slice(2))
  for (const id of [...stay.current]) {
    const now = colNow(id)
    if (now === 'read') continue
    if (now !== 'done') {
      stay.current.delete(id)
      continue
    }
    const t = cols.done.find((x) => x.id === id)!
    cols.done = cols.done.filter((x) => x.id !== id)
    cols.read = [...cols.read, t].sort((a, z) => ((a.done_at ?? a.last_activity) < (z.done_at ?? z.last_activity) ? 1 : -1))
  }
  // WORKING's quiet tasks (read, no blocking request, nothing new for 24 hours: inboxState isQuiet) fold
  // inside it. The selected one does not fold while it stays selected (its row does not move under the
  // click); one selected while quiet stays in the fold.
  const pin = useRef<{ sel: string | null; quiet: boolean }>({ sel: null, quiet: false })
  if (pin.current.sel !== openId) {
    const st = cols.work.find((t) => t.id === openId)
    pin.current = { sel: openId, quiet: !!st && isQuiet(st, now) }
  }
  const quietRow = (t: BoardTask) => isQuiet(t, now) && !(t.id === pin.current.sel && !pin.current.quiet)
  const workQuiet = cols.work.filter(quietRow)
  const workActive = cols.work.filter((t) => !quietRow(t))
  const glow = useArrivals(cols)
  const reqsIn = (c: Col) => (c === 'needs' ? rc.needs : c === 'read' ? rc.read : c === 'later' ? rc.later : [])
  // To read: the reports of the last day first; older unread ones fold at the bottom of the group.
  const readRecent = cols.read.filter((t) => Date.now() - Date.parse(t.done_at ?? t.last_activity) < DAY)
  const readOld = cols.read.filter((t) => !readRecent.includes(t))
  const rowsIn = (c: Col) => (c === 'read' ? readRecent : c === 'work' ? workActive : cols[c])
  // A group's fold inside it: To read's older reports, WORKING's quiet tasks. j / k skip a closed one.
  const foldOf = (c: Col): Fold | null =>
    c === 'read' && readOld.length
      ? { id: 'older', rows: readOld, open: older, setOpen: setOlder }
      : c === 'work' && workQuiet.length
        ? { id: 'quiet', rows: workQuiet, open: quietOpen, setOpen: setQuietOpen }
        : null
  const order: Stop[] = COLS.flatMap((c) => {
    const f = foldOf(c.id)
    return [
      ...reqsIn(c.id).map((x) => ({ key: x.key, task: x.task, r: x.reqs[0]!.id, shown: !folded.has(c.id) })),
      ...rowsIn(c.id).map((t) => ({ key: 'k:' + t.id, task: t.id, r: null, shown: !folded.has(c.id) })),
      ...(f?.rows ?? []).map((t) => ({ key: 'k:' + t.id, task: t.id, r: null, shown: !folded.has(c.id) && f!.open })),
    ]
  })
  const select = (s: Stop, push = true) => {
    if (s.key === sel) return
    navigate({ view: 'main', k: s.task || null, r: s.r, m: null }, { push })
  }
  // A request answered (here or elsewhere) while it is selected: the selection stays on its task. One of
  // no task: nothing is selected.
  const goneReq = !!board && route.view === 'main' && !!route.r && !openCard
  useEffect(() => {
    if (goneReq) navigate({ r: null }, { push: false })
  }, [goneReq]) // eslint-disable-line react-hooks/exhaustive-deps
  const nextStop = (d: number): Stop | null => {
    const i = order.findIndex((x) => x.key === sel)
    if (i < 0) return order.find((x) => x.shown) ?? null
    for (let j = i + d; j >= 0 && j < order.length; j += d) if (order[j]!.shown) return order[j]!
    return null
  }
  const step = (d: number) => {
    const next = nextStop(d)
    if (!next) return
    // Stepping replaces the selection's entry (back does not walk every row passed); the first one is a
    // new entry, so back returns to the list as it was.
    select(next, !sel)
  }
  // The selected row stays in view (j / k, a link, a reload).
  useLayoutEffect(() => {
    if (!sel) return
    const id = requestAnimationFrame(() => rowEl(sel)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    return () => cancelAnimationFrame(id)
  }, [sel, !board]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Back to the list: the keys on the selected row (else the list). */
  const toList = () => {
    const el = rowEl(sel) ?? document.querySelector<HTMLElement>('[data-testid="inbox-list"]')
    el?.focus({ preventScroll: false })
  }
  // Later: the row moves at once; Undo (or Move back) brings it back.
  const later = (it: LaterItem, until?: Date) => {
    const task = 't' in it ? it.t.id : it.c.task
    const items = 't' in it ? [{ kind: 'task' as const, id: it.t.id, x: it.t }] : it.c.reqs.map((r) => ({ kind: 'request' as const, id: r.id, x: r }))
    const what = 't' in it ? `“${it.t.title}”` : 'The request'
    acted(task)
    const back = () => {
      items.forEach((i) => setLaterLocal(i.id, i.x, null))
      Promise.all(items.map((i) => v3.unlater(i.id)))
        .then(reload)
        .catch(app.error)
    }
    if (laterState(it)) {
      back()
      app.toast(`${what} is back in its group`)
      return
    }
    const at = new Date().toISOString()
    const u = until?.toISOString() ?? null
    items.forEach((i) => setLaterLocal(i.id, i.x, at, u))
    Promise.all(items.map((i) => v3.later(i.kind, i.id, u ?? undefined)))
      .then(reload)
      .catch((e) => {
        items.forEach((i) => setLaterLocal(i.id, i.x, null))
        app.error(e)
      })
    app.toast(`${what} moved to Later${u ? ' until ' + untilText(u) : ''} — back when anything new happens`, { action: 'Undo', undo: true, onAction: back })
  }
  // An item set aside until a time comes back then: reload the board when the first such time passes.
  const nextUntil = Math.min(
    Infinity,
    ...[...cols.later.map((t) => laterOf(t.id, t)?.until), ...rc.later.map((c) => c.later?.until)].map((u) => (u ? Date.parse(u) : Infinity)),
  )
  useEffect(() => {
    if (!Number.isFinite(nextUntil)) return
    const id = setTimeout(reload, Math.min(2 ** 31 - 1, Math.max(0, nextUntil - Date.now()) + 500))
    return () => clearTimeout(id)
  }, [nextUntil]) // eslint-disable-line react-hooks/exhaustive-deps
  const openTask = openId ? (all?.find((t) => t.id === openId) ?? null) : null
  const selCol = openTask ? (openId ? colNow(openId) : null) ?? baseColumnOf(openTask) : null
  // What Later acts on in the detail: the request row it was opened on, else the task (not a done one).
  const laterIt: LaterItem | null = openCard ? { c: openCard } : openTask && selCol && selCol !== 'done' ? { t: openTask } : null
  /** What Later acts on for a row of the list (not one in Done). */
  const rowItem = (el: HTMLElement): LaterItem | null => {
    const row = el.closest?.<HTMLElement>('[data-testid="inbox-card"], [data-testid="inbox-request-card"]')
    if (!row) return null
    if (row.dataset.testid === 'inbox-request-card') {
      const c = cardOf(cardsOf, row.dataset.request ?? null)
      return c ? { c } : null
    }
    const t = all?.find((x) => x.id === row.dataset.task)
    return t && row.dataset.col !== 'done' ? { t } : null
  }
  // The keys: j / k (and ↓ / ↑ in the list), o / ↵, ⇧L. Not while typing, nor with a dialog, the
  // palette or a menu open. Esc in the detail is the detail's (InboxDetail).
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || overlay || covered()) return
    const el = e.target as HTMLElement
    if (el.matches?.('input, textarea, select, [contenteditable=""], [contenteditable=true]') || el.closest?.('.xterm, .v-chieffloat')) return
    const inList = !!el.closest?.('[data-testid="inbox-list"]')
    if (e.key === 'L' && e.shiftKey) {
      // The row with the keys (Tab), else the selected item.
      const it = rowItem(el) ?? laterIt
      if (!it) return
      e.preventDefault()
      later(it)
      return
    }
    if (e.shiftKey) return
    if (e.key === 'j' || (inList && e.key === 'ArrowDown')) {
      e.preventDefault()
      step(1)
      if (inList) requestAnimationFrame(() => rowEl(selRef.current)?.focus({ preventScroll: true }))
    } else if (e.key === 'k' || (inList && e.key === 'ArrowUp')) {
      e.preventDefault()
      step(-1)
      if (inList) requestAnimationFrame(() => rowEl(selRef.current)?.focus({ preventScroll: true }))
    } else if (!isPhone && sel && (e.key === 'o' || (e.key === 'Enter' && (el === document.body || el.matches?.('[data-testid="inbox-list"]'))))) {
      e.preventDefault()
      focusReply()
    }
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
  // A row's menu (right-click, long press, Shift+F10): the task's (TaskMenu), with its agent's page.
  const menu = useListContextMenu<BoardTask>({ key: (t) => t.id })
  const menuTask = menu.item ? (all?.find((x) => x.id === menu.item!.id) ?? menu.item) : null
  const menuAgent = menuTask ? agentOf(menuTask, byId) : undefined
  const ctx: Ctx = {
    byId,
    projectOf: (id) => (id ? projectOf(id) : undefined),
    manyProjects: !live && (projects?.length ?? 0) > 1,
    glow,
    reload,
    onOpenAttachment,
    acted,
    phone: isPhone,
    requests: reqs,
    sel,
    select,
    selectAndReply: (s) => {
      select(s)
      if (!isPhone) focusReply()
    },
    taskOf: (id) => all?.find((t) => t.id === id),
    later,
    tasks: all ?? [],
    rowMenu: menu.props,
    scope,
  }
  const shownCleared = cleared.filter((c) => !live || c.project === project)
  if (!board) return <div className="v-col"><div className="v-empty">Loading…</div></div>
  // A group counts its request rows too.
  const n = (c: Col) => counted[c] + reqsIn(c).length
  const where = live ? ' in ' + (projectOf(project)?.name ?? 'this project') : ''
  const head = (
    <div className="v-head">
      <div className="v-r1">
        <h1>Inbox</h1>
        <button type="button" className="v-btn" data-testid="new-message" onClick={() => setOverlay({ kind: 'v3-new' } as never)}>
          <IconPlus size={14} /> {isPhone ? 'New' : 'New message'} {shortcutLabel('new-message') && <span className="v-kbd v-hide-phone">{shortcutLabel('new-message')}</span>}
        </button>
        {isPhone && (
          // The phone has no Search tab: its button is here (and on the Agents tab's header).
          <button type="button" className="v-btn" data-testid="phone-search" aria-label="Search" onClick={nav.search}>
            <IconSearch size={14} />
          </button>
        )}
        <ChiefProposalsBatch reqs={reqs} agentName={(r) => byId.get(r.session_id)?.name ?? 'agent'} onDone={reload} phone={isPhone} />
        {!isPhone && (
          <button type="button" className="v-btn" data-testid="new-goal" title="A goal: an outcome an agent keeps working toward until its criteria are met" onClick={() => setOverlay({ kind: 'v3-new', mode: 'goal' } as never)}>
            <IconGoal size={14} /> New goal
          </button>
        )}
      </div>
      {!isPhone && (
        <div className="v-r2 v-sum" data-testid="inbox-summary">
          <span>
            <b className="ib-sum-needs" data-testid="needs-count">{n('needs')} need you</b> · <b className="ib-sum-read">{n('read')} to read</b> · {n('work')} working · {n('wait')} waiting ·{' '}
            <span data-testid="later-count">{n('later')} later</span> · {n('done')} done {scope === 'week' ? 'this week' : 'today'}
          </span>
        </div>
      )}
      <ProjectChips value={project} onChange={setProject} testid="inbox-project-chips" />
    </div>
  )
  const list = (
    <div className="ib-groups">
      {COLS.map((c) => {
        const isFolded = folded.has(c.id)
        return (
          <section key={c.id} className={'ib-g c-' + c.id + (isFolded ? ' folded' : '')} data-testid={'inbox-group-' + c.id} aria-label={c.name}>
            {c.id === 'done' ? (
              // Done's header carries its scope (today / this week) beside the fold toggle.
              <div className="ib-g-hrow">
                <GroupToggle c={c} hint={scope === 'week' ? 'Finished this week' : 'Finished today'} folded={isFolded} n={n(c.id)} onToggle={() => toggleFold(c.id)} />
                <DoneScopeChips scope={scope} />
              </div>
            ) : (
              <GroupToggle c={c} hint={c.hint} folded={isFolded} n={n(c.id)} onToggle={() => toggleFold(c.id)} />
            )}
            {!isFolded && <GroupRows col={c.id} tasks={rowsIn(c.id)} fold={foldOf(c.id)} reqCards={reqsIn(c.id)} ctx={ctx} where={where} />}
          </section>
        )
      })}
      <div className="ib-foot">
        <ClearedFold items={shownCleared} />
      </div>
      {menuTask && (
        <TaskMenu
          t={menuTask}
          at={menu.at}
          onClose={menu.close}
          onOpen={sel === 'k:' + menuTask.id ? undefined : () => select({ key: 'k:' + menuTask.id, task: menuTask.id, r: null })}
          onOpenAgent={menuAgent ? { name: menuAgent.name, go: () => nav.agent(menuAgent.id) } : undefined}
          onChanged={reload}
        />
      )}
    </div>
  )
  const has = !!(openId || openCard)
  // The phone's back: to the list it was opened from (so the browser's back agrees), else just the list.
  const back = () => {
    const b = backTarget()
    if (b && b.view === 'main' && !b.k && !b.r) app.goBack()
    else navigate({ k: null, r: null }, { push: false })
  }
  const detail = has ? (
    <InboxDetail key={openId ?? openCard?.key} id={openId ?? ''} task={openTask} col={selCol} card={openCard ?? null} laterIt={laterIt} ctx={ctx} side={side} onBack={back} onStep={step} canStep={(d) => !!nextStop(d)} toList={toList} />
  ) : null
  if (isPhone)
    return (
      <div className="v-col ph" data-testid="inbox">
        {head}
        <div className="v-scroll ib-list" ref={scroll} data-scroll="inbox" data-testid="inbox-list" tabIndex={-1}>
          {list}
        </div>
        {detail && createPortal(<div className="ib-ph-detail" data-testid="inbox-detail-wrap">{detail}</div>, document.body)}
      </div>
    )
  const listW = Math.round(clamp(layout.v3InboxListW ?? (isTablet ? 320 : 400), 280, 640))
  return (
    <div className="v-col" data-testid="inbox">
      {head}
      <div className="ib-split" data-testid="inbox-split">
        <div className="v-scroll ib-list" ref={scroll} data-scroll="inbox" data-testid="inbox-list" tabIndex={-1} style={{ width: listW }}>
          {list}
        </div>
        <Resizer testid="inbox-resizer" className="ib-rz" measure={() => document.querySelector<HTMLElement>('[data-testid="inbox-list"]')?.offsetWidth ?? listW} onDrag={(dx, start) => setLayout({ v3InboxListW: Math.round(clamp(start + dx / zoom, 280, 640)) })} />
        <div className="ib-pane">
          {detail ?? (
            <div className="ib-detail-empty" data-testid="inbox-detail-empty">
              <b>{order.length ? 'Nothing selected' : `Nothing here${where}`}</b>
              <span>
                {order.length ? (
                  <>
                    Pick an item on the left, or press <kbd>j</kbd> for the first one.
                  </>
                ) : (
                  'New questions, reports and tasks show up on the left.'
                )}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** A group's header: its fold toggle (chevron, name, hint, count). */
function GroupToggle({ c, hint, folded, n, onToggle }: { c: (typeof COLS)[number]; hint: string; folded: boolean; n: number; onToggle: () => void }) {
  return (
    <button type="button" className="ib-g-h" data-testid="inbox-group-toggle" aria-expanded={!folded} title={hint} onClick={onToggle}>
      <span className="chev">
        <IconChevronRight size={12} />
      </span>
      <span className="nm">{c.name}</span>
      <span className="d">{hint}</span>
      <span className="n" data-testid="inbox-group-count">
        {n}
      </span>
    </button>
  )
}

/** Done's scope: Today (since the start of the day) or This week (the last 7 days); kept in this browser. */
function DoneScopeChips({ scope }: { scope: DoneScope }) {
  return (
    <span className="ib-scope" role="radiogroup" aria-label="Done since" data-testid="inbox-done-scope">
      {(['today', 'week'] as const).map((s) => (
        <button key={s} type="button" role="radio" aria-checked={scope === s} data-testid={'inbox-done-scope-' + s} onClick={() => setDoneScope(s)}>
          {s === 'today' ? 'Today' : 'This week'}
        </button>
      ))}
    </span>
  )
}

/** A fold inside a group: To read's older reports, WORKING's quiet tasks. */
type Fold = { id: 'older' | 'quiet'; rows: BoardTask[]; open: boolean; setOpen: (v: boolean) => void }

function GroupRows({ col, tasks, fold, reqCards, ctx, where }: { col: Col; tasks: BoardTask[]; fold: Fold | null; reqCards: ReqCard[]; ctx: Ctx; where: string }) {
  const nav = useNav()
  // Done: what is older than the scope is in Search.
  const more =
    col === 'done' ? (
      <button type="button" className="ib-g-more" data-testid="inbox-done-search" title="Search finds every task, also ones done long ago" onClick={nav.search}>
        <IconSearch size={12} /> {ctx.scope === 'today' ? 'Done before today: This week above, older in Search' : 'Done before this week: Search'}
      </button>
    ) : null
  if (!tasks.length && !reqCards.length && !fold?.rows.length)
    return (
      <>
        <Empty col={col} where={where} scope={ctx.scope} />
        {more}
      </>
    )
  // The group's request rows come first (the newest on top).
  const rqs = reqCards.map((c) => {
    const r = c.reqs[0]!
    const stop: Stop = { key: c.key, task: c.task, r: r.id }
    return (
      <RequestCard
        key={c.key}
        c={c}
        agent={ctx.byId.get(r.session_id)}
        project={ctx.manyProjects ? ctx.projectOf(r.project_id) : undefined}
        taskTitle={ctx.taskOf(c.task)?.title ?? r.task_title ?? ''}
        sel={ctx.sel === c.key}
        onOpen={() => ctx.select(stop)}
        onReply={() => ctx.selectAndReply(stop)}
        laterButton={<LaterButton it={{ c }} ctx={ctx} />}
        onSent={() => {
          ctx.acted(c.task)
          ctx.reload()
        }}
      />
    )
  })
  return (
    <div className="ib-rows">
      {rqs}
      {tasks.map((t) => <Row key={t.id} t={t} col={col} ctx={ctx} />)}
      {fold && fold.rows.length > 0 && (
        <div className={'ib-fold ib-older-fold' + (fold.id === 'quiet' ? ' ib-quiet-fold' : '') + (fold.open ? ' open' : '')} data-testid={fold.id === 'quiet' ? 'inbox-quiet' : undefined}>
          <button
            type="button"
            data-testid={fold.id === 'quiet' ? 'inbox-quiet-toggle' : 'inbox-older'}
            aria-expanded={fold.open}
            title={fold.id === 'quiet' ? 'Read, and nothing new for 24 hours (no message, no status change). An unread message or new activity brings a task back.' : undefined}
            onClick={() => fold.setOpen(!fold.open)}
          >
            <span className="chev"><IconChevronRight size={12} /></span>
            {fold.id === 'quiet' ? (
              <>
                Quiet for 24h+ · <span data-testid="inbox-quiet-count">{fold.rows.length}</span>
              </>
            ) : (
              <>
                {fold.rows.length} older {fold.rows.length === 1 ? 'report' : 'reports'}
              </>
            )}
          </button>
          {fold.open && <div className="ib-older">{fold.rows.map((t) => <Row key={t.id} t={t} col={col} ctx={ctx} />)}</div>}
        </div>
      )}
      {more}
    </div>
  )
}

function Empty({ col, where, scope }: { col: Col; where: string; scope: DoneScope }) {
  if (col === 'needs')
    return (
      <div className="ib-g-empty big" data-testid="inbox-empty-needs">
        <span className="ok">
          <IconCheck size={14} />
        </span>
        <span>
          <b>Nothing needs you{where}</b> · No task is stopped on your answer.
        </span>
      </div>
    )
  const text = {
    read: `Every report${where} is read.`,
    work: `No agent is working${where}.`,
    wait: `Nothing waits on CI or another agent${where}.`,
    later: `Nothing set aside${where}. Later (⇧L) puts an item here until something new happens.`,
    done: `Nothing finished ${scope === 'week' ? 'this week' : 'today'}${where}.`,
  }[col]
  return <div className="ib-g-empty">{text}</div>
}

// ---- a row of the list ----

/** The row's one line: what the task needs, waits on, or where it stands. */
function lineOf(t: BoardTask, col: Col): { text: string; kind: string } {
  const st = standing(t)
  if (col === 'needs') return t.reason ? { text: t.reason, kind: 'needs' } : { text: st?.text || 'No reason given', kind: st ? 'now' : 'none' }
  if (col === 'wait' && t.reason) return { text: 'Waiting on ' + t.reason, kind: 'wait' }
  if (t.status === 'needs_you' && t.answered_at) return { text: 'Working on your answer' + (st && st.from === 'summary' ? ' · ' + st.text : ''), kind: 'now' }
  return st ? { text: st.text, kind: 'now' } : { text: 'No summary yet', kind: 'none' }
}

function Row({ t, col, ctx }: { t: BoardTask; col: Col; ctx: Ctx }) {
  const p = ctx.manyProjects ? ctx.projectOf(t.project_id) : undefined
  const a = agentOf(t, ctx.byId)
  const reqs = ctx.requests.filter((r) => r.task_id === t.id)
  const blocking = reqs.some((r) => r.blocking)
  const [done, total] = progressOf(t)
  const line = lineOf(t, col === 'later' ? (baseColumnOf(t) ?? 'work') : col)
  const at = cardAt(t)
  const sel = ctx.sel === 'k:' + t.id
  const lt = col === 'later' ? laterOf(t.id, t) : null
  const stop: Stop = { key: 'k:' + t.id, task: t.id, r: null }
  const unread = !isTaskRead(t)
  const menu = ctx.rowMenu(t)
  return (
    <div
      {...menu}
      role="button"
      tabIndex={0}
      className={'ib-row s-' + (t.kind === 'goal' && t.status === 'working' ? 'goal' : t.status) + (col === 'done' ? ' done-c' : '') + (lt ? ' later-c' : '') + (unread ? ' unread' : '') + (sel ? ' sel' : '') + (ctx.glow.has(t.id) ? ' arrive' : '')}
      data-testid="inbox-card"
      data-task={t.id}
      data-col={col}
      aria-current={sel || undefined}
      onClick={() => ctx.select(stop)}
      onKeyDown={(e) => {
        menu.onKeyDown(e)
        if (e.defaultPrevented || e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return
        if (e.key === 'Enter') {
          e.preventDefault()
          ctx.selectAndReply(stop)
        } else if (e.key === ' ') {
          e.preventDefault()
          ctx.select(stop)
        }
      }}
    >
      <span className="t" title={t.title}>
        {col === 'done' ? <span className="tagx ok">✓</span> : <StatusDot t={t} />}
        {t.kind === 'goal' && <IconGoal size={12} className="v-goal" />}
        <span className={'tt' + (isTaskRead(t) ? ' is-read' : '')} data-testid="inbox-card-title">{t.title}</span>
        {reqs.length > 0 && (
          <span className={'k-req' + (blocking ? ' b' : '')} data-testid="inbox-card-requests" title={reqs.length === 1 ? '1 open request' : `${reqs.length} open requests`}>
            ? {reqs.length}
          </span>
        )}
        {lt ? (
          <span className="age" data-testid="inbox-later-since" title={'Set aside ' + new Date(lt.at).toLocaleString() + (lt.until ? ' · back at ' + new Date(lt.until).toLocaleString() : '')}>
            {laterText(lt)}
          </span>
        ) : (
          <span className="age" title={new Date(at).toLocaleString()}>
            {col === 'done' ? 'Done · ' + since(at) : since(at)}
          </span>
        )}
      </span>
      <span className="w">
        <IconAgentKind kind={a?.agent} size={12} />
        <span className="ag">{a?.name ?? 'agent'}</span>
        {p && (
          <>
            <span className="sep">·</span>
            {p.icon && <ProjectIcon icon={p.icon} size={12} />}
            <span className="pj">{p.name}</span>
          </>
        )}
        {col !== 'done' && (
          <>
            <span className="sep">—</span>
            <span className={'now k-' + line.kind} data-testid="inbox-now" title={line.text}>
              {line.text}
            </span>
          </>
        )}
        {total > 0 && (
          <span className="k-steps" data-testid="inbox-card-steps" title={`${done} of ${total} ${t.kind === 'goal' && t.criteria?.length ? 'criteria met' : 'steps done'}`}>
            <IconCheck size={11} strokeWidth={2.5} />
            {done}/{total}
          </span>
        )}
        {col !== 'done' && <LaterButton it={{ t }} ctx={ctx} />}
      </span>
    </div>
  )
}

/** A row's Later button (an icon; in Later: Move back). */
function LaterButton({ it, ctx }: { it: LaterItem; ctx: Ctx }) {
  const inLater = !!laterState(it)
  return (
    <button
      type="button"
      className={'k-later' + (inLater ? ' back' : '')}
      data-testid={inLater ? 'inbox-move-back' : 'inbox-later'}
      aria-label={inLater ? 'Move back' : 'Later'}
      title={inLater ? 'Move back to its group now' : 'Later (⇧L): set it aside until something new happens'}
      onClick={(e) => {
        e.stopPropagation()
        ctx.later(it)
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {inLater ? (
        <>
          <IconUndo size={11} /> Move back
        </>
      ) : (
        <IconClock size={12} />
      )}
    </button>
  )
}

/** The detail's Later: the button (⇧L), a menu of times to come back, or Move back when in Later. */
function DetailLater({ it, ctx }: { it: LaterItem; ctx: Ctx }) {
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const lt = laterState(it)
  if (lt)
    return (
      <button type="button" className="v-btn sm" data-testid="inbox-detail-move-back" title="Move back to its group now (⇧L)" onClick={() => ctx.later(it)}>
        <IconUndo size={13} /> Move back
      </button>
    )
  return (
    <span className="ib-later-btns">
      <button type="button" className="v-btn sm" data-testid="inbox-detail-later" title="Set it aside until something new happens on it (⇧L)" onClick={() => ctx.later(it)}>
        <IconClock size={13} /> Later
      </button>
      <button type="button" className="v-btn sm ic" data-testid="inbox-detail-later-menu" aria-label="Later until…" title="Later until…" aria-haspopup="menu" onClick={(e) => setMenu(menu ? null : e.currentTarget)}>
        <IconChevronDown size={13} />
      </button>
      <Popover anchor={menu} open={!!menu} onClose={() => setMenu(null)} side="bottom" align="end" testid="inbox-detail-later-until" className="w-[230px]">
        <MenuLabel>Later until…</MenuLabel>
        {UNTIL.map((u) => (
          <MenuItem
            key={u.id}
            testid={'inbox-later-until-' + u.id}
            hint={untilText(u.at().toISOString())}
            onClick={() => {
              setMenu(null)
              ctx.later(it, u.at())
            }}
          >
            {u.label}
          </MenuItem>
        ))}
      </Popover>
    </span>
  )
}

// ---- the detail: the selected item ----

function kindOf(open: Request[]): [string, string] {
  if (open.some((r) => r.kind === 'question' || r.kind === 'approval')) return ['Decision', 'ans']
  if (open.some((r) => r.kind === 'action')) return ['To do on your side', 'dev']
  if (open.some((r) => r.kind === 'command')) return ['Approve a command', 'cmd']
  return ['Needs you', 'ans']
}

function InboxDetail({
  id,
  task,
  col,
  card,
  laterIt,
  ctx,
  side,
  onBack,
  onStep,
  canStep,
  toList,
}: {
  id: string
  task: BoardTask | null
  col: Col | null
  card: ReqCard | null
  laterIt: LaterItem | null
  ctx: Ctx
  side?: SideCtl
  onBack: () => void
  onStep: (d: number) => void
  canStep: (d: number) => boolean
  toList: () => void
}) {
  const nav = useNav()
  const app = useApp()
  const box = useRef<HTMLDivElement>(null)
  // Leaving for the task or the stream: on a phone the full-screen item's entry becomes the plain list
  // first, so back from there lands on the list (on a wider screen, back comes to the selection again).
  const go = (f: () => void) => {
    if (ctx.phone) app.navigate({ k: null, r: null }, { push: false })
    f()
  }
  // On a phone, a sideways swipe steps like j / k (drawerSwipe.ts).
  useDrawerSwipe(box, { enabled: ctx.phone, can: canStep, step: onStep })
  // A request row of a task: the task's requests show that one (its tray or its pane), once loaded, its
  // recommended choice picked (as a draft: nothing is sent).
  const reveal = card && id ? card.reqs[0]!.id : null
  useLayoutEffect(() => {
    if (card) preselect(card.reqs)
  }, [card?.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = task
  const agent = t ? agentOf(t, ctx.byId) : undefined
  const p = t ? ctx.projectOf(t.project_id) : undefined
  const reqs = ctx.requests.filter((r) => r.task_id === id)
  const meta = (card ? card.reqs : reqs).map((r) => r.meta).find((m) => m?.stopped || m?.holds_up?.length)
  const lt = laterIt ? laterState(laterIt) : null
  const alone = !id && card ? card : null
  const asker = alone ? ctx.byId.get(alone.reqs[0]!.session_id) : t ? undefined : card ? ctx.byId.get(card.reqs[0]!.session_id) : undefined
  const who = agent ?? asker
  // Leaving for the agent's page: the Inbox entry stays as it is, so back comes here again.
  const streamTo = agent ?? asker
  const title = alone ? pageTitle(alone.reqs) : (t?.title ?? '')
  const bar = (
    <div className="ib-dt-h" data-testid="inbox-detail-bar">
      {ctx.phone && (
        <button type="button" className="v-btn sm ic ib-dt-back" data-testid="inbox-detail-back" aria-label="Back to the Inbox" title="Back" onClick={onBack}>
          <IconArrowLeft size={16} />
        </button>
      )}
      <div className="ib-where">
        {ctx.phone && alone && <b className="ib-dt-title">{title}</b>}
        {p && (
          <>
            <span className="proj">
              {p.icon && <ProjectIcon icon={p.icon} size={14} />}
              {p.name}
            </span>
            <span className="sep">›</span>
          </>
        )}
        {who ? (
          // The agent's headline (as its page's header: state, name, kind, ⋯ menu, also on a right-click
          // on the name); the name opens its stream.
          <span className="ib-hl" data-testid="inbox-agent-headline" data-session={who.id}>
            <AgentHeadline sess={who} compact onOpen={() => go(() => nav.agent(who.id))} />
          </span>
        ) : (
          <span className="agent">
            <IconAgentKind size={13} />
            agent
            <small>{agentKindLabel(undefined)}</small>
          </span>
        )}
        {card ? (
          <span className={'ib-kind ' + kindOf(card.reqs)[1]}>{kindOf(card.reqs)[0]}</span>
        ) : (
          col === 'needs' && <span className={'ib-kind ' + kindOf(reqs)[1]}>{kindOf(reqs)[0]}</span>
        )}
        <span className="age">{since(card ? card.at : t ? cardAt(t) : null)}</span>
      </div>
      <div className="ib-dt-acts">
        {laterIt && <DetailLater it={laterIt} ctx={ctx} />}
        {t && (
          <button type="button" className="v-btn sm" data-testid="inbox-open-task" title="Open the task in its agent's page" onClick={() => go(() => nav.task(t.id))}>
            Open task
          </button>
        )}
        {streamTo && (
          <button type="button" className="v-btn sm" data-testid="inbox-open-stream" title="The agent's whole stream" onClick={() => go(() => nav.agent(streamTo.id, card?.reqs[0]!.message_id ?? t?.report_message?.id ?? t?.open_messages?.at(-1)?.id))}>
            Stream
          </button>
        )}
        {/* The agent's terminal, shell and files, beside the Inbox (desktop and tablet; see inboxAgentId). */}
        {side && who && (
          <span className="ib-panes" data-testid="inbox-pane-toggles">
            <AgentPaneToggles sess={who} side={side} />
          </span>
        )}
        {!ctx.phone && (
          <span className="ib-dt-keys" aria-hidden>
            <kbd>j</kbd>
            <kbd>k</kbd> next · <kbd>o</kbd> reply · <kbd>⇧L</kbd> later
          </span>
        )}
      </div>
    </div>
  )
  // Why it is here: set aside, what it needs, what it waits on, what it stops.
  const why = (lt || (t && !card && t.status === 'needs_you' && !t.answered_at) || (t?.status === 'blocked' && t.reason) || meta || t?.detail) && (
    <div className="ib-dt-why">
      {lt && (
        <div className="ib-dr-later" data-testid="inbox-detail-later-note">
          <IconClock size={13} />
          <span>
            In Later since {hhmm(lt.at)} — back {lt.until ? `at ${untilText(lt.until)} or ` : ''}when anything new happens.
          </span>
        </div>
      )}
      {t && !card && t.status === 'needs_you' && !t.answered_at && (
        <p className={'ib-ctx' + (t.reason ? '' : ' none')} data-testid="inbox-reason">
          <b>Needs:</b> {t.reason || 'No reason given'}
        </p>
      )}
      {t?.status === 'blocked' && t.reason && (
        <p className="ib-ctx" data-testid="inbox-waitfor">
          <b>Waiting on</b> {t.reason}
        </p>
      )}
      {meta && <Stopped meta={meta} />}
      {t?.detail && (
        <details className="ib-dt-about" data-testid="inbox-detail-about">
          <summary>Detail</summary>
          <div className="ib-dt-about-b">{t.detail}</div>
        </details>
      )}
    </div>
  )
  return (
    <div
      ref={box}
      className={'ib-dt' + (ctx.phone ? ' ph' : '')}
      data-testid="inbox-detail"
      data-task={id || undefined}
      data-request={card?.reqs[0]!.id}
      role="region"
      aria-label={title || 'Task'}
      onKeyDownCapture={(e) => {
        // Esc in the reply box (which would only let go of the keys): back to the list; an open popup in
        // it (@ completions, a menu) takes the key first.
        if (e.key !== 'Escape' || ctx.phone || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return
        if (!(e.target as HTMLElement).matches?.('textarea[data-composer]')) return
        if (e.currentTarget.querySelector('[data-testid="completions"], [role="menu"], [role="listbox"], .v-tagpop')) return
        e.preventDefault()
        e.stopPropagation()
        ;(e.target as HTMLElement).blur()
        toList()
      }}
      onKeyDown={(e) => {
        // Esc anywhere else in the detail (not taken by a field or a menu): back to the list.
        if (e.key !== 'Escape' || ctx.phone || e.defaultPrevented || e.nativeEvent.isComposing) return
        if ((e.target as HTMLElement).matches?.('input, textarea, select, [contenteditable=""], [contenteditable=true]')) return
        e.preventDefault()
        toList()
      }}
    >
      <div className="ib-dt-head">
        {bar}
        {why}
      </div>
      {who && <StaleAgentBanner session={who} />}
      <div className="ib-dt-body">
        {alone ? (
          <div className="ib-dt-alone" data-testid="inbox-detail-alone">
            <h2 className="ib-dt-alone-h" data-testid="inbox-detail-title">
              {title}
            </h2>
            <div className="ib-dr-req">
              <RequestPager key={alone.key} reqs={alone.reqs} phone={ctx.phone} testid="inbox-detail-request" onSent={() => ctx.reload()} />
            </div>
          </div>
        ) : (
          <div className="v-colsone" data-testid="inbox-detail-task">
            <div className="v-colcell">
              <TaskView key={id} id={id} highlight={null} tasks={ctx.tasks} onOpenAttachment={ctx.onOpenAttachment} reveal={reveal} />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Stopped({ meta }: { meta: Request['meta'] }) {
  return (
    <div className="ib-stop" data-testid="inbox-stopped">
      {meta.stopped && (
        <>
          <span className="ib-tag stop">Stopped</span>
          <span>{meta.stopped}</span>
        </>
      )}
      {(meta.holds_up?.length ?? 0) > 0 && (
        <>
          <span className="ib-tag holds">Holds up</span>
          <span>{meta.holds_up!.join('; ')}</span>
        </>
      )}
    </div>
  )
}

// ---- moves and what cleared ----

/** The rows that changed group since the last render glow for a moment where they land. */
function useArrivals(cols: Record<Col, BoardTask[]>): Set<string> {
  const prev = useRef<Map<string, Col> | null>(null)
  const [glow, setGlow] = useState<Set<string>>(() => new Set())
  const key = COLS.map((c) => c.id + ':' + cols[c.id].map((t) => t.id).join(',')).join(';')
  useEffect(() => {
    const cur = new Map<string, Col>()
    for (const c of COLS) for (const t of cols[c.id]) cur.set(t.id, c.id)
    const p = prev.current
    prev.current = cur
    if (!p) return
    const moved = [...cur].filter(([id, c]) => p.has(id) && p.get(id) !== c).map(([id]) => id)
    if (!moved.length) return
    setGlow((g) => new Set([...g, ...moved]))
    setTimeout(
      () =>
        setGlow((g) => {
          const n = new Set(g)
          moved.forEach((id) => n.delete(id))
          return n
        }),
      1800,
    )
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return glow
}

/** Today's questions and reports that left Needs you / To read without the person acting here, with why
 *  (inbox.ts clearedReasons), from one load of the tasks to the next. */
function useCleared(tasks: BoardTask[] | null, byId: Map<string, Session>): { cleared: Cleared[]; acted: (id: string) => void } {
  const [items, setItems] = useState<Cleared[]>(loadCleared)
  const prev = useRef<Map<string, Seen> | null>(null)
  const actedAt = useRef(new Map<string, number>())
  useEffect(() => {
    if (!tasks) return
    const now = Date.now()
    const next = new Map<string, Seen>()
    const byTask = new Map(tasks.map((t) => [t.id, t]))
    for (const t of tasks) {
      const c = baseColumnOf(t, now)
      if (c === 'needs' || c === 'read') next.set(t.id, { col: c, title: t.title, project: t.project_id, agent: agentOf(t, byId)?.name ?? 'the agent', asks: asksOf(t) })
    }
    const p = prev.current
    prev.current = next
    if (!p) return
    const add: Cleared[] = []
    for (const [id, s] of p) {
      const at = actedAt.current.get(id)
      if (at && now - at < 120_000) continue
      const t = byTask.get(id)
      for (const r of clearedReasons(s, t, t ? baseColumnOf(t, now) : null)) add.push({ id: `${id}:${now}:${add.length}`, task: id, ...r, project: s.project, at: new Date(now).toISOString() })
    }
    if (!add.length) return
    setItems((cur) => {
      const out = [...add, ...cur]
      saveCleared(out)
      return out
    })
  }, [tasks]) // eslint-disable-line react-hooks/exhaustive-deps
  return { cleared: items, acted: (id) => actedAt.current.set(id, Date.now()) }
}

function ClearedFold({ items }: { items: Cleared[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={'ib-fold' + (open ? ' open' : '')} data-testid="inbox-cleared">
      <button type="button" data-testid="inbox-cleared-toggle" aria-expanded={open} disabled={!items.length} onClick={() => setOpen(!open)}>
        <span className="chev">
          <IconChevronRight size={12} />
        </span>
        {items.length ? `${items.length} ${items.length === 1 ? 'question or report' : 'questions and reports'} cleared automatically today` : 'Nothing cleared automatically today'}
        {items.length > 0 && <span style={{ marginLeft: 'auto' }}>why?</span>}
      </button>
      {open && (
        <div className="body">
          {items.map((c) => (
            <div key={c.id} className="ib-cl" data-testid="inbox-cleared-item">
              <span className="why">{c.why}</span>
              <span className="what">
                {c.what}
                <small>{c.sub}</small>
              </span>
              <span className="tm">{new Date(c.at).toTimeString().slice(0, 5)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
