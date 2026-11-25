// The Inbox (home): every task as one compact card in five fixed-width columns, by its status (inbox.ts):
// NEEDS YOU, TO READ (finished work whose report is unread; each open request is a card of its own in
// one of the two: InboxRequestCards.tsx), WORKING, WAITING ON OTHERS and DONE (the last
// day). The board scrolls sideways when it is wider than the window; each column scrolls on its own. A card
// says only what the task is and where it stands (title, agent, the one-line summary, open requests, steps,
// age); a click (or ↵) opens the task in a drawer from the right (#k=<task>), with its status, report,
// steps, its open requests answerable in place and its latest messages; a request card opens it on that
// request (#k=<task>&r=<request>), answerable there, with its task underneath. Nothing is dragged: a card moves
// when its status or read state changes, and glows where it lands. A footer lists the questions and
// reports that left on their own today, with why. On a phone the columns snap one by one and the drawer
// is full screen. The project chips narrow every column.
// Later (as in a mail app): the person sets a card aside (its button, or ⇧L on the card or in the drawer;
// optionally until a time); it waits in the LATER column, out of the counts, and comes back by itself
// when something new happens on its task (the server's rule, store/later.go) or at the time picked, or
// at once with Move back.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Attachment, Project, Session } from '../api'
import { backTarget, useApp } from '../lib/app'
import { agentKindLabel } from '../lib/agents'
import { MessageBody } from '../components/MessageBody'
import { ProjectIcon } from '../components/ProjectMenu'
import { IconAgentKind, IconCheck, IconChevronDown, IconChevronRight, IconClock, IconClose, IconGoal, IconMoreV, IconPencil, IconPlus, IconSearch, IconUndo } from '../components/icons'
import { MenuItem, MenuLabel, Popover, type MenuAt } from '../components/ui'
import { usePullToRefresh } from '../lib/reload'
import { shortcutLabel } from '../lib/shortcuts'
import { STATUS_LABEL, ago, isTaskRead, hhmm, leaves, standing, useLive, v3, type Board, type BoardTask, type TaskDetail, type TaskStatus, type V3Message } from './data'
import { ProjectChips, StatusDot, Steps, toggled, useNav, useSessionsById } from './parts'
import { RequestPager, pageTitle } from './Requests'
import { ChiefProposalsBatch } from './ChiefProposal'
import { RequestCard, cardOf, laterText, requestCards, untilText, type ReqCard } from './InboxRequestCards'
import type { Request } from './requestData'
import { renameTask } from './RenameTask'
import { TaskMenu } from './TaskMenu'
import { useDrawerSwipe } from './drawerSwipe'
import { COLS, DAY, asksOf, baseColumnOf, clearedReasons, columns, laterOf, loadCleared, moveCard, saveCleared, setLaterLocal, undoMove, useInboxOverrides, type Cleared, type Col, type Seen } from './inboxState'

type Ctx = {
  byId: Map<string, Session>
  projectOf: (id: string) => Project | undefined
  /** The board shows more than one project: the cards name theirs. */
  manyProjects: boolean
  glow: Set<string>
  reload: () => void
  onOpenAttachment: (a: Attachment, m: V3Message) => void
  /** The person acted on the task here (answered, read): the cleared list leaves it out. */
  acted: (id: string) => void
  phone: boolean
  /** The open requests of the shown projects (a card each in Needs you; a task card counts its own). */
  requests: Request[]
  /** The task open in the drawer, and opening one. */
  openId: string | null
  open: (id: string) => void
  /** The request card open in the drawer (its key), and opening one. */
  openCard: string | null
  openReq: (c: ReqCard) => void
  /** Finds a task by id (a request card names its task). */
  taskOf: (id: string) => BoardTask | undefined
  /** Sets a card aside (until: when it comes back by itself), or brings it back when it is in Later. */
  later: (it: LaterItem, until?: Date) => void
}

/** What Later acts on: a task card or a request card. */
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

/** The item's Later state (null: in its column). */
const laterState = (it: LaterItem) => ('t' in it ? laterOf(it.t.id, it.t) : it.c.later)

/** One stop of j / k: a request card or a task card. */
type Stop = { key: string; task: string; r: string | null }

const agentOf = (t: BoardTask, byId: Map<string, Session>): Session | undefined => byId.get(t.last_agent) ?? byId.get(t.agents[0]?.session_id ?? '')
const since = (iso: string | null | undefined) => {
  const a = ago(iso)
  return !a ? '' : a === 'now' ? 'just now' : a + ' ago'
}
/** When the card last changed, as its column orders it. */
const cardAt = (t: BoardTask) => (t.status === 'done' ? (t.done_at ?? t.updated_at) : t.status === 'needs_you' ? (t.status_at ?? t.last_activity) : t.last_activity)
const progressOf = (t: BoardTask): [number, number] => {
  const items = t.kind === 'goal' && (t.criteria?.length ?? 0) > 0 ? t.criteria : leaves(t.steps ?? [])
  return [items.filter((s) => s.done).length, items.length]
}

export function InboxView({
  board,
  reload,
  project,
  setProject,
  onOpenAttachment,
}: {
  /** Every project's tasks (the chips narrow them here). */
  board: Board | null
  reload: () => void
  project: string
  setProject: (id: string) => void
  onOpenAttachment: (a: Attachment, m: V3Message) => void
}) {
  const app = useApp()
  const { setOverlay, projects, isPhone, route, navigate } = app
  const byId = useSessionsById()
  const nav = useNav()
  useInboxOverrides()
  const scroll = useRef<HTMLDivElement>(null)
  usePullToRefresh(scroll, !!board)
  const live = !!project && !!projects?.some((p) => p.id === project)
  const all = board?.tasks ?? null
  const shown = useMemo(() => (all && live ? all.filter((t) => t.project_id === project) : all), [all, live, project])
  const byCol = columns(shown ?? [])
  const glow = useArrivals(byCol)
  const { cleared, acted } = useCleared(all, byId)
  const projectOf = (id: string) => projects?.find((p) => p.id === id) ?? undefined
  // The open requests (of the shown project) are cards: the blocking ones at the top of Needs you, the
  // others at the top of To read (Needs you stays what stops an agent). A task in Needs you only for its
  // blocking requests has no card of its own there (its requests are).
  const reqs = useMemo(() => (board?.requests ?? []).filter((r) => r.status === 'open' && (!live || r.project_id === project)), [board, live, project])
  const rc = requestCards(reqs)
  const cardsOf = [...rc.needs, ...rc.read, ...rc.later]
  // A task in Needs you for its blocking requests has no card of its own, also while they are in Later.
  const asked = new Set([...rc.needs, ...rc.later.filter((c) => c.blocking)].map((c) => c.task))
  const cols: Record<Col, BoardTask[]> = { ...byCol, needs: byCol.needs.filter((t) => !asked.has(t.id)) }
  // The drawer: the task named in the URL (#k=…), opened by a card, or a request of it (&r=…), opened by a
  // request card; j / k and the arrows step through the cards (request cards included).
  // A request of no task (Chief's confirmations, a stream's own asks) opens the drawer on itself (&r=… alone).
  const openId = route.view === 'main' ? route.k || null : null
  const openCard = route.view === 'main' ? cardOf(cardsOf, route.r) : undefined
  const openKey = openCard ? openCard.key : openId ? 'k:' + openId : null
  const reqsIn = (c: Col) => (c === 'needs' ? rc.needs : c === 'read' ? rc.read : c === 'later' ? rc.later : [])
  const order: Stop[] = COLS.flatMap((c) => [
    ...reqsIn(c.id).map((x) => ({ key: x.key, task: x.task, r: x.reqs[0]!.id })),
    ...cols[c.id].map((t) => ({ key: 'k:' + t.id, task: t.id, r: null })),
  ])
  const cardEl = (key: string | null) =>
    !key ? null : key.startsWith('r:') ? document.querySelector<HTMLElement>(`[data-testid="inbox-request-card"][data-request="${key.slice(2)}"]`) : document.querySelector<HTMLElement>(`[data-testid="inbox-card"][data-task="${key.slice(2)}"]`)
  const open = (id: string) => navigate({ view: 'main', k: id, r: null, m: null }, { push: !openId && !openCard })
  const openReq = (c: ReqCard) => navigate({ view: 'main', k: c.task || null, r: c.reqs[0]!.id, m: null }, { push: !openId && !openCard })
  // A request answered (here or elsewhere) while the drawer shows it: the drawer stays on its task.
  // One of no task: the drawer closes.
  const goneReq = !!board && route.view === 'main' && !!route.r && !openCard
  useEffect(() => {
    if (goneReq) navigate({ r: null }, { push: false })
  }, [goneReq]) // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => {
    const was = openKey
    // Opened from the board: back to it (so the browser's back and × agree); a link or a reload: just close.
    const b = backTarget()
    if (b && b.view === 'main' && !b.k) app.goBack()
    else navigate({ k: null, r: null }, { push: false })
    setTimeout(() => cardEl(was)?.focus({ preventScroll: true }), 30)
  }
  const nextStop = (d: number) => {
    if (!order.length) return null
    const i = order.findIndex((x) => x.key === openKey)
    const next = order[i < 0 ? 0 : Math.min(order.length - 1, Math.max(0, i + d))]!
    return next.key === openKey ? null : next
  }
  const step = (d: number) => {
    const next = nextStop(d)
    if (!next) return
    navigate({ view: 'main', k: next.task || null, r: next.r, m: null }, { push: false })
    setTimeout(() => cardEl(next.key)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 30)
  }
  // Later: the card moves at once; Undo (or Move back) brings it back.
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
      app.toast(`${what} is back in its column`)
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
  // A card set aside until a time comes back then: reload the board when the first such time passes.
  const nextUntil = Math.min(
    Infinity,
    ...[...cols.later.map((t) => laterOf(t.id, t)?.until), ...rc.later.map((c) => c.later?.until)].map((u) => (u ? Date.parse(u) : Infinity)),
  )
  useEffect(() => {
    if (!Number.isFinite(nextUntil)) return
    const id = setTimeout(reload, Math.min(2 ** 31 - 1, Math.max(0, nextUntil - Date.now()) + 500))
    return () => clearTimeout(id)
  }, [nextUntil]) // eslint-disable-line react-hooks/exhaustive-deps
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
    openId,
    open,
    openCard: openCard?.key ?? null,
    openReq,
    taskOf: (id) => all?.find((t) => t.id === id),
    later,
  }
  const shownCleared = cleared.filter((c) => !live || c.project === project)
  if (!board) return <div className="v-col"><div className="v-empty">Loading…</div></div>
  // A column counts its request cards too.
  const n = (c: Col) => cols[c].length + reqsIn(c).length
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
            <span data-testid="later-count">{n('later')} later</span> · {n('done')} done today
          </span>
        </div>
      )}
      <ProjectChips value={project} onChange={setProject} testid="inbox-project-chips" />
    </div>
  )
  const foot = <ClearedFold items={shownCleared} />
  const kanban = (
    <div className={'kb' + (isPhone ? ' ph-kb' : '')} data-testid="inbox-board">
      {COLS.map((c) => (
        <section key={c.id} className={'kcol c-' + c.id} data-testid={'inbox-col-' + c.id} aria-label={c.name}>
          <div className="kcol-h">
            <div className="r">
              {c.name}
              <span className="n" data-testid="inbox-col-count">{n(c.id)}</span>
            </div>
            <div className="d">{c.hint}</div>
          </div>
          <div className="kcol-b">
            <ColumnCards col={c.id} tasks={cols[c.id]} reqCards={reqsIn(c.id)} ctx={ctx} where={where} />
          </div>
        </section>
      ))}
    </div>
  )
  const openTask = openId ? (all?.find((t) => t.id === openId) ?? null) : null
  const drawer = (openId || openCard) && <InboxDrawer id={openId ?? ''} task={openTask} col={openTask ? baseColumnOf(openTask) : null} card={openCard ?? null} ctx={ctx} onClose={close} onStep={step} canStep={(d) => !!nextStop(d)} />
  if (isPhone)
    return (
      <div className="v-col ph" data-testid="inbox">
        {head}
        <div className="v-scroll" ref={scroll} data-scroll="inbox">
          {kanban}
          <div className="ph-foot">{foot}</div>
        </div>
        {drawer}
      </div>
    )
  return (
    <div className="v-col" data-testid="inbox" ref={scroll}>
      {head}
      <div className="kb-wrap">
        {kanban}
        <div className="kb-foot">{foot}</div>
      </div>
      {drawer}
    </div>
  )
}

function ColumnCards({ col, tasks, reqCards, ctx, where }: { col: Col; tasks: BoardTask[]; reqCards: ReqCard[]; ctx: Ctx; where: string }) {
  const [older, setOlder] = useState(false)
  if (!tasks.length && !reqCards.length) return <Empty col={col} where={where} />
  // The column's request cards come first (the newest on top).
  const rqs = reqCards.map((c) => {
    const r = c.reqs[0]!
    return (
      <RequestCard
        key={c.key}
        c={c}
        agent={ctx.byId.get(r.session_id)}
        project={ctx.manyProjects ? ctx.projectOf(r.project_id) : undefined}
        taskTitle={ctx.taskOf(c.task)?.title ?? r.task_title ?? ''}
        sel={ctx.openCard === c.key}
        onOpen={() => ctx.openReq(c)}
        laterButton={<LaterButton it={{ c }} ctx={ctx} />}
        onLaterKey={() => ctx.later({ c })}
        onSent={() => {
          ctx.acted(c.task)
          ctx.reload()
        }}
      />
    )
  })
  if (col === 'read') {
    // Reports of the last day first; older unread ones fold at the bottom.
    const recent = tasks.filter((t) => Date.now() - Date.parse(t.done_at ?? t.last_activity) < DAY)
    const old = tasks.filter((t) => !recent.includes(t))
    return (
      <>
        {rqs}
        {recent.map((t) => <Card key={t.id} t={t} col={col} ctx={ctx} />)}
        {old.length > 0 && (
          <div className={'ib-fold' + (older ? ' open' : '')}>
            <button type="button" data-testid="inbox-older" aria-expanded={older} onClick={() => setOlder(!older)}>
              <span className="chev"><IconChevronRight size={12} /></span>
              {old.length} older {old.length === 1 ? 'report' : 'reports'}
            </button>
            {older && <div className="ib-older">{old.map((t) => <Card key={t.id} t={t} col={col} ctx={ctx} />)}</div>}
          </div>
        )}
      </>
    )
  }
  return (
    <>
      {rqs}
      {tasks.map((t) => <Card key={t.id} t={t} col={col} ctx={ctx} />)}
    </>
  )
}

function Empty({ col, where }: { col: Col; where: string }) {
  if (col === 'needs')
    return (
      <div className="kcol-empty big" data-testid="inbox-empty-needs">
        <span className="ok">
          <IconCheck size={20} />
        </span>
        <b>Nothing needs you{where}</b>
        <span>No task is stopped on your answer.</span>
      </div>
    )
  const text = {
    read: `Every report${where} is read.`,
    work: `No agent is working${where}.`,
    wait: `Nothing waits on CI or another agent${where}.`,
    later: `Nothing set aside${where}. Later (⇧L) on a card puts it here until something new happens.`,
    done: `Nothing finished in the last 24 hours${where}.`,
  }[col]
  return <div className="kcol-empty">{text}</div>
}

// ---- the card: a summary ----

/** The card's one line: what the task needs, waits on, or where it stands. */
function lineOf(t: BoardTask, col: Col): { text: string; kind: string } {
  const st = standing(t)
  if (col === 'needs') return t.reason ? { text: t.reason, kind: 'needs' } : { text: st?.text || 'No reason given', kind: st ? 'now' : 'none' }
  if (col === 'wait' && t.reason) return { text: 'Waiting on ' + t.reason, kind: 'wait' }
  if (t.status === 'needs_you' && t.answered_at) return { text: 'Working on your answer' + (st && st.from === 'summary' ? ' · ' + st.text : ''), kind: 'now' }
  return st ? { text: st.text, kind: 'now' } : { text: 'No summary yet', kind: 'none' }
}

function Card({ t, col, ctx }: { t: BoardTask; col: Col; ctx: Ctx }) {
  const p = ctx.manyProjects ? ctx.projectOf(t.project_id) : undefined
  const a = agentOf(t, ctx.byId)
  const reqs = ctx.requests.filter((r) => r.task_id === t.id)
  const blocking = reqs.some((r) => r.blocking)
  const [done, total] = progressOf(t)
  const line = lineOf(t, col === 'later' ? (baseColumnOf(t) ?? 'work') : col)
  const at = cardAt(t)
  const sel = ctx.openId === t.id && !ctx.openCard
  const lt = col === 'later' ? laterOf(t.id, t) : null
  return (
    <div
      role="button"
      tabIndex={0}
      className={'kc s-' + (t.kind === 'goal' && t.status === 'working' ? 'goal' : t.status) + (col === 'done' ? ' done-c' : '') + (lt ? ' later-c' : '') + (sel ? ' sel' : '') + (ctx.glow.has(t.id) ? ' arrive' : '')}
      data-testid="inbox-card"
      data-task={t.id}
      data-col={col}
      aria-haspopup="dialog"
      aria-current={sel || undefined}
      onClick={() => ctx.open(t.id)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === 'L' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && col !== 'done') {
          e.preventDefault()
          ctx.later({ t })
          return
        }
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        ctx.open(t.id)
      }}
    >
      <span className="t" data-testid="inbox-card-title" title={t.title}>
        {col === 'done' ? <span className="tagx ok">✓</span> : <StatusDot t={t} />}
        {t.kind === 'goal' && <IconGoal size={12} className="v-goal" />}
        <span className={'tt' + (isTaskRead(t) ? ' is-read' : '')}>{t.title}</span>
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
      </span>
      {col !== 'done' && (
        <span className={'now k-' + line.kind} data-testid="inbox-now" title={line.text}>
          {line.text}
        </span>
      )}
      <span className="meta">
        {reqs.length > 0 && (
          <span className={'k-req' + (blocking ? ' b' : '')} data-testid="inbox-card-requests" title={reqs.length === 1 ? '1 open request' : `${reqs.length} open requests`}>
            ? {reqs.length}
          </span>
        )}
        {total > 0 && (
          <span className="k-steps" data-testid="inbox-card-steps" title={`${done} of ${total} ${t.kind === 'goal' && t.criteria?.length ? 'criteria met' : 'steps done'}`}>
            <IconCheck size={11} strokeWidth={2.5} />
            {done}/{total}
          </span>
        )}
        {col !== 'done' && <LaterButton it={{ t }} ctx={ctx} />}
        {lt ? (
          <span className="age" data-testid="inbox-later-since" title={'Set aside ' + new Date(lt.at).toLocaleString() + (lt.until ? ' · back at ' + new Date(lt.until).toLocaleString() : '')}>
            {laterText(lt)}
          </span>
        ) : (
          <span className="age" title={since(at)}>
            {col === 'done' ? 'Done · ' + since(at) : since(at)}
          </span>
        )}
      </span>
    </div>
  )
}

/** A card's Later button (an icon; on a Later card: Move back). */
function LaterButton({ it, ctx }: { it: LaterItem; ctx: Ctx }) {
  const inLater = !!laterState(it)
  return (
    <button
      type="button"
      className={'k-later' + (inLater ? ' back' : '')}
      data-testid={inLater ? 'inbox-move-back' : 'inbox-later'}
      aria-label={inLater ? 'Move back' : 'Later'}
      title={inLater ? 'Move back to its column now' : 'Later (⇧L): set it aside until something new happens'}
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

/** The drawer's Later: the button (⇧L), a menu of times to come back, or Move back when in Later. */
function DrawerLater({ it, ctx }: { it: LaterItem; ctx: Ctx }) {
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const lt = laterState(it)
  if (lt)
    return (
      <button type="button" className="v-btn" data-testid="inbox-drawer-move-back" title="Move back to its column now (⇧L)" onClick={() => ctx.later(it)}>
        <IconUndo size={13} /> Move back
      </button>
    )
  return (
    <span className="ib-dr-later-btns">
      <button type="button" className="v-btn" data-testid="inbox-drawer-later" title="Set it aside until something new happens on it (⇧L)" onClick={() => ctx.later(it)}>
        <IconClock size={13} /> Later
      </button>
      <button type="button" className="v-btn ic" data-testid="inbox-drawer-later-menu" aria-label="Later until…" title="Later until…" aria-haspopup="menu" onClick={(e) => setMenu(menu ? null : e.currentTarget)}>
        <IconChevronDown size={13} />
      </button>
      <Popover anchor={menu} open={!!menu} onClose={() => setMenu(null)} side="top" align="start" testid="inbox-drawer-later-until" className="w-[230px]">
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

// ---- the drawer: the task's details ----

function kindOf(open: Request[]): [string, string] {
  if (open.some((r) => r.kind === 'question' || r.kind === 'approval')) return ['Decision', 'ans']
  if (open.some((r) => r.kind === 'action')) return ['To do on your side', 'dev']
  if (open.some((r) => r.kind === 'command')) return ['Approve a command', 'cmd']
  return ['Needs you', 'ans']
}

const STATUSES: TaskStatus[] = ['working', 'needs_you', 'blocked', 'done']

function InboxDrawer({ id, task, col, card, ctx, onClose, onStep, canStep }: { id: string; task: BoardTask | null; col: Col | null; card: ReqCard | null; ctx: Ctx; onClose: () => void; onStep: (d: number) => void; canStep: (d: number) => boolean }) {
  const app = useApp()
  const nav = useNav()
  const panel = useRef<HTMLDivElement>(null)
  // A request of no task (id ''): nothing to load, the drawer is the request alone.
  const [detail, reloadDetail] = useLive<TaskDetail>(id || null, () => v3.task(id))
  const t = task ?? (detail?.task.id === id ? detail.task : null)
  const [title, setTitle] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [menu, setMenu] = useState<MenuAt | null>(null)
  useEffect(() => {
    setTitle(null)
    setEditing(false)
  }, [id])
  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
  }, [])
  // On a phone, a sideways swipe steps like j / k (drawerSwipe.ts).
  useDrawerSwipe(panel, { enabled: ctx.phone, can: canStep, step: onStep })
  // Esc closes; j / k and ↓ / ↑ step to the next and previous card (not while typing).
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    if (document.querySelector('[data-testid="attachment-viewer"], [role="dialog"][aria-modal="true"]:not([data-testid="inbox-drawer"])')) return
    const el = e.target as HTMLElement
    const typing = !!el.matches?.('input, textarea, select, [contenteditable=true]')
    if (e.key === 'Escape') {
      if (menu) return
      e.preventDefault()
      if (typing) el.blur()
      onClose()
      return
    }
    if (typing) return
    if (e.key === 'L' && e.shiftKey) {
      if (!laterIt) return
      e.preventDefault()
      ctx.later(laterIt)
      return
    }
    if (e.key === 'j' || e.key === 'ArrowDown') {
      e.preventDefault()
      onStep(1)
    } else if (e.key === 'k' || e.key === 'ArrowUp') {
      e.preventDefault()
      onStep(-1)
    }
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
  const reload = () => {
    ctx.reload()
    reloadDetail()
  }
  // What Later acts on here: the request card it was opened on, else the task (not a done one in Done).
  const laterIt: LaterItem | null = card ? { c: card } : task && col && col !== 'done' ? { t: task } : null
  const lt = laterIt ? laterState(laterIt) : null
  const agent = t ? agentOf(t, ctx.byId) : undefined
  const p = t ? ctx.projectOf(t.project_id) : undefined
  const reqs = ctx.requests.filter((r) => r.task_id === id)
  // Opened on a request card: that request first, answerable; the task underneath (no status, report).
  const meta = (card ? card.reqs : reqs).map((r) => r.meta).find((m) => m?.stopped || m?.holds_up?.length)
  const others = card ? reqs.filter((r) => !card.reqs.includes(r)).length : 0
  const rm = t?.report_message
  const msgs = (detail?.messages ?? []).filter((m) => m.id !== rm?.id && !m.pending).slice(-3)
  // Leaving for the task or the stream: the drawer's entry becomes the plain Inbox first, so back (and
  // Esc) from there land on the board, not on the drawer again.
  const go = (f: () => void) => {
    app.navigate({ k: null, r: null }, { push: false })
    f()
  }
  const setStatus = (s: TaskStatus) => {
    if (!t || s === t.status) return
    v3.patchTask(t.id, { status: s })
      .then(() => {
        app.toast(`Status: ${STATUS_LABEL[s]}`)
        reload()
      })
      .catch(app.error)
  }
  const gotIt = () => {
    if (!t || !rm) return
    const ids = t.unread_ids ?? [rm.id]
    ctx.acted(t.id)
    moveCard(t, 'done')
    v3.read(ids).then(ctx.reload).catch(app.error)
    app.toast(`Report on “${t.title}” read — the card moves to Done`, {
      action: 'Undo',
      undo: true,
      onAction: () => {
        undoMove(t.id)
        v3.unread(ids).then(ctx.reload).catch(app.error)
      },
    })
  }
  const shownTitle = title ?? t?.title ?? ''
  const isGoal = t?.kind === 'goal' && (t.criteria?.length ?? 0) > 0
  const alone = !id && card ? card : null
  const asker = alone ? ctx.byId.get(alone.reqs[0]!.session_id) : undefined
  const body = alone ? (
    <div className="ib-dr-b" data-testid="inbox-drawer-alone">
      <div className="ib-where">
        <span className="agent">
          <IconAgentKind kind={asker?.agent} size={13} />
          {asker?.name ?? 'agent'}
          <small>{agentKindLabel(asker?.agent)}</small>
        </span>
        <span className={'ib-kind ' + kindOf(alone.reqs)[1]}>{kindOf(alone.reqs)[0]}</span>
        <span className="age">{since(alone.at)}</span>
      </div>
      {lt && (
        <div className="ib-dr-later" data-testid="inbox-drawer-later-note">
          <IconClock size={13} />
          <span>
            In Later since {hhmm(lt.at)} — back {lt.until ? `at ${untilText(lt.until)} or ` : ''}when anything new happens.
          </span>
        </div>
      )}
      <section className="ib-dr-sec" data-testid="inbox-drawer-request-sec">
        <div className="ib-dr-req">
          <RequestPager
            key={alone.key}
            reqs={alone.reqs}
            phone={ctx.phone}
            testid="inbox-drawer-request"
            onSent={() => ctx.reload()}
          />
        </div>
      </section>
    </div>
  ) : !t ? (
    <div className="ib-dr-b">
      <div className="v-empty">{detail === null ? 'Loading…' : 'This task is gone.'}</div>
    </div>
  ) : (
    <div className="ib-dr-b">
      <div className="ib-where">
        {p && (
          <>
            <span className="proj">
              {p.icon && <ProjectIcon icon={p.icon} size={14} />}
              {p.name}
            </span>
            <span className="sep">›</span>
          </>
        )}
        <span className="agent">
          <IconAgentKind kind={agent?.agent} size={13} />
          {agent?.name ?? 'agent'}
          <small>{agentKindLabel(agent?.agent)}</small>
        </span>
        {card ? (
          <span className={'ib-kind ' + kindOf(card.reqs)[1]}>{kindOf(card.reqs)[0]}</span>
        ) : (
          col === 'needs' && <span className={'ib-kind ' + kindOf(reqs)[1]}>{kindOf(reqs)[0]}</span>
        )}
        <span className="age">{since(card ? card.at : cardAt(t))}</span>
      </div>
      {lt && (
        <div className="ib-dr-later" data-testid="inbox-drawer-later-note">
          <IconClock size={13} />
          <span>
            In Later since {hhmm(lt.at)} — back {lt.until ? `at ${untilText(lt.until)} or ` : ''}when anything new happens.
          </span>
        </div>
      )}
      {card && (
        <>
          <section className="ib-dr-sec" data-testid="inbox-drawer-request-sec">
            <div className="ib-dr-req">
              <RequestPager
                key={card.key}
                reqs={card.reqs}
                phone={ctx.phone}
                testid="inbox-drawer-request"
                onSent={() => {
                  ctx.acted(id)
                  ctx.reload()
                }}
              />
            </div>
          </section>
          {meta && <Stopped meta={meta} />}
          <h3 className="ib-dr-task-h" data-testid="inbox-drawer-task-h">
            Task{others > 0 && <small> · {others === 1 ? '1 more open request' : `${others} more open requests`}</small>}
          </h3>
        </>
      )}
      {!card && (
      <div className="ib-dr-status" role="group" aria-label="Status" data-testid="inbox-drawer-status">
        {STATUSES.map((s) => (
          <button key={s} type="button" className={'st-' + s} data-status={s} aria-pressed={t.status === s} onClick={() => setStatus(s)}>
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>
      )}
      {!card && col === 'read' && rm && (
        <div className="ib-dr-read">
          <span>Finished — its report is unread.</span>
          <button type="button" className="v-btn pri" data-testid="inbox-got-it" onClick={gotIt}>
            <IconCheck size={13} /> Got it
          </button>
        </div>
      )}
      {!card && t.status === 'needs_you' && !t.answered_at && (
        <p className={'ib-ctx' + (t.reason ? '' : ' none')} data-testid="inbox-reason">
          <b>Needs:</b> {t.reason || 'No reason given'}
        </p>
      )}
      {t.status === 'blocked' && t.reason && (
        <p className="ib-ctx" data-testid="inbox-waitfor">
          <b>Waiting on</b> {t.reason}
        </p>
      )}
      {!card && meta && <Stopped meta={meta} />}
      {t.summary && (
        <Sec title="Summary">
          <p className="ib-dr-sum" data-testid="inbox-drawer-summary">
            {t.summary}
          </p>
        </Sec>
      )}
      {!card && reqs.length > 0 && (
        <Sec title={reqs.length === 1 ? '1 open request' : `${reqs.length} open requests`}>
          <RequestPager reqs={reqs} phone={ctx.phone} testid="inbox-drawer-requests" onSent={() => ctx.acted(id)} />
        </Sec>
      )}
      {card ? null : rm ? (
        <Sec title="Report">
          <div className="ib-report" data-testid="inbox-report">
            <MessageBody text={rm.body} message={rm} baseDir={agent?.cwd ?? ''} onOpen={(a) => ctx.onOpenAttachment(a, rm)} author={agent?.name ?? 'agent'} className="text-[13px]" />
          </div>
        </Sec>
      ) : (
        t.report && (
          <Sec title="Report">
            <div className="ib-report md" data-testid="inbox-report">
              <MessageBody text={t.report} message={{ id: 'report:' + t.id } as never} baseDir={agent?.cwd ?? ''} onOpen={() => {}} author={agent?.name ?? 'agent'} className="text-[13px]" />
            </div>
          </Sec>
        )
      )}
      {!card && t.detail && (
        <Sec title="Detail">
          <div className="ib-report" data-testid="inbox-detail">
            <MessageBody text={t.detail} message={{ id: 'detail:' + t.id } as never} baseDir={agent?.cwd ?? ''} onOpen={() => {}} author={agent?.name ?? 'agent'} className="text-[13px]" />
          </div>
        </Sec>
      )}
      {(isGoal || (t.steps?.length ?? 0) > 0) && (
        <Sec title={isGoal ? `Criteria ${progressOf(t).join('/')}` : `Steps ${progressOf(t).join('/')}`}>
          <div data-testid="inbox-drawer-steps">
            {isGoal ? <Steps t={t} criteria /> : <Steps t={t} onToggle={(path) => v3.patchTask(t.id, { steps: toggled(t.steps, path) }).then(reload).catch(app.error)} />}
          </div>
        </Sec>
      )}
      <Sec title="Latest messages">
        {detail === null ? (
          <div className="ib-dr-none">Loading…</div>
        ) : msgs.length === 0 ? (
          <div className="ib-dr-none">No other messages.</div>
        ) : (
          <div className="ib-dr-msgs" data-testid="inbox-drawer-messages">
            {msgs.map((m) => {
              const who = m.author === 'user' ? 'You' : (ctx.byId.get(m.session_id)?.name ?? agent?.name ?? 'agent')
              return (
                <button key={m.id} type="button" className="ib-dr-msg" data-testid="inbox-drawer-message" title="Open it in the task" onClick={() => go(() => nav.task(t.id, m.id))}>
                  <span className="h">
                    <b>{who}</b>
                    <span>{hhmm(m.created_at)}</span>
                  </span>
                  <span className="x">{m.body}</span>
                </button>
              )
            })}
          </div>
        )}
      </Sec>
    </div>
  )
  return createPortal(
    <div className={'ib-dr-wrap' + (ctx.phone ? ' ph' : '')} data-testid="inbox-drawer-wrap">
      <div className="ib-dr-back" data-testid="inbox-drawer-backdrop" onClick={onClose} />
      <div ref={panel} className="ib-dr" role="dialog" aria-modal="true" aria-label={card ? card.reqs[0]!.title : shownTitle || 'Task'} tabIndex={-1} data-testid="inbox-drawer" data-task={id} data-request={card?.reqs[0]!.id}>
        <div className="ib-dr-h">
          {t && <StatusDot t={t} />}
          {t && editing ? (
            <TitleInput
              value={shownTitle}
              onDone={(v) => {
                setEditing(false)
                if (v !== null && t) renameTask({ id: t.id, title: shownTitle }, v, setTitle, app.error, ctx.reload)
              }}
            />
          ) : (
            <h2 data-testid="inbox-drawer-title" title={alone ? undefined : 'Double-click to rename'} onDoubleClick={() => t && setEditing(true)}>
              {t?.kind === 'goal' && <IconGoal size={14} className="v-goal" />}
              {alone ? pageTitle(alone.reqs) : shownTitle}
            </h2>
          )}
          {t && !editing && (
            <button type="button" className="v-btn sm ic" data-testid="inbox-drawer-rename" aria-label="Rename task" title="Rename" onClick={() => setEditing(true)}>
              <IconPencil size={14} />
            </button>
          )}
          {t && (
            <button type="button" className="v-btn sm ic" data-testid="inbox-drawer-menu" aria-label="More" title="More" onClick={(e) => setMenu({ el: e.currentTarget })}>
              <IconMoreV size={14} />
            </button>
          )}
          <button type="button" className="v-btn sm ic" data-testid="inbox-drawer-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <IconClose size={15} />
          </button>
        </div>
        {body}
        {t && (
          <div className="ib-dr-f">
            <button type="button" className="v-btn pri" data-testid="inbox-open-task" onClick={() => go(() => nav.task(t.id))}>
              Open task
            </button>
            {agent && (
              <button type="button" className="v-btn" data-testid="inbox-open-stream" onClick={() => go(() => nav.agent(agent.id, rm?.id ?? t.open_messages?.at(-1)?.id))}>
                Stream
              </button>
            )}
            {laterIt && <DrawerLater it={laterIt} ctx={ctx} />}
            <span className="sp" />
            {!ctx.phone && (
              <span className="ib-dr-keys">
                <kbd>j</kbd>
                <kbd>k</kbd> next · <kbd>⇧L</kbd> later · <kbd>Esc</kbd> close
              </span>
            )}
          </div>
        )}
        {alone && (
          <div className="ib-dr-f">
            {asker && (
              <button type="button" className="v-btn" data-testid="inbox-open-stream" onClick={() => go(() => nav.agent(asker.id, alone.reqs[0]!.message_id))}>
                Stream
              </button>
            )}
            {laterIt && <DrawerLater it={laterIt} ctx={ctx} />}
            <span className="sp" />
            {!ctx.phone && (
              <span className="ib-dr-keys">
                <kbd>j</kbd>
                <kbd>k</kbd> next · <kbd>⇧L</kbd> later · <kbd>Esc</kbd> close
              </span>
            )}
          </div>
        )}
        {t && <TaskMenu t={{ ...t, title: shownTitle }} at={menu} onClose={() => setMenu(null)} onOpen={() => go(() => nav.task(t.id))} onRename={() => setEditing(true)} onChanged={reload} testid="inbox-drawer-task-menu" />}
      </div>
    </div>,
    document.body,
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

function Sec({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="ib-dr-sec">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

/** The drawer's title being renamed: ↵ saves, Esc cancels (null). */
function TitleInput({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const [val, setVal] = useState(value)
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const finish = (v: string | null) => {
    if (done.current) return
    done.current = true
    onDone(v)
  }
  return (
    <input
      ref={input}
      className="v-title-edit"
      aria-label="Task title"
      data-testid="inbox-drawer-title-input"
      value={val}
      maxLength={200}
      onChange={(e) => setVal(e.target.value)}
      onBlur={() => finish(val)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          finish(val)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          finish(null)
        }
      }}
    />
  )
}


// ---- moves and what cleared ----

/** The cards that changed column since the last render glow for a moment where they land. */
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
