// The Inbox (home): every task as one card in five columns, by its status (inbox.ts): NEEDS YOU (wide,
// the open questions, actions and commands answerable on the card), TO READ (finished work whose
// report is unread: Got it), WORKING, WAITING ON OTHERS and DONE (the last day). Nothing is dragged: a
// card moves when its status or read state changes, and glows where it lands. A footer lists the
// questions and reports that left on their own today, with why. On a phone the columns are stacked
// sections (Needs you and To read open). The project chips narrow every column.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Attachment, Project, Question, Session } from '../api'
import { useApp } from '../lib/app'
import { agentKindLabel } from '../lib/agents'
import { MessageBody } from '../components/MessageBody'
import { RunCommandsCard } from '../components/RunCommandsCard'
import { ProjectIcon } from '../components/ProjectMenu'
import { IconCheck, IconChevronRight, IconGoal, IconPlus } from '../components/icons'
import { usePullToRefresh } from '../lib/reload'
import { shortcutLabel } from '../lib/shortcuts'
import { ago, standing, v3, type Board, type BoardTask, type V3Message } from './data'
import { ActionBlock, AnswerBar, Bar, ProjectChips, QuestionBlock, StatusDot, Steps, openQuestions, preselectRecommended, useNav, useSessionsById } from './parts'
import { COLS, DAY, asksOf, clearedReasons, columnOf, columns, loadCleared, moveCard, saveCleared, undoMove, useInboxOverrides, type Cleared, type Col, type Seen } from './inboxState'

type Ctx = {
  byId: Map<string, Session>
  projectOf: (id: string) => Project | undefined
  glow: Set<string>
  reload: () => void
  onOpenAttachment: (a: Attachment, m: V3Message) => void
  /** The person acted on the card here (answered, read): the cleared list leaves it out. */
  acted: (id: string) => void
  phone: boolean
}

const agentOf = (t: BoardTask, byId: Map<string, Session>): Session | undefined => byId.get(t.last_agent) ?? byId.get(t.agents[0]?.session_id ?? '')
const since = (iso: string | null | undefined) => {
  const a = ago(iso)
  return !a ? '' : a === 'now' ? 'just now' : a + ' ago'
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
  const { setOverlay, projects, isPhone } = useApp()
  const byId = useSessionsById()
  useInboxOverrides()
  const scroll = useRef<HTMLDivElement>(null)
  usePullToRefresh(scroll, !!board)
  const live = !!project && !!projects?.some((p) => p.id === project)
  const all = board?.tasks ?? null
  const shown = useMemo(() => (all && live ? all.filter((t) => t.project_id === project) : all), [all, live, project])
  const cols = columns(shown ?? [])
  const glow = useArrivals(cols)
  const { cleared, acted } = useCleared(all, byId)
  const projectOf = (id: string) => projects?.find((p) => p.id === id) ?? undefined
  const ctx: Ctx = { byId, projectOf: (id) => (id ? projectOf(id) : undefined), glow, reload, onOpenAttachment, acted, phone: isPhone }
  const shownCleared = cleared.filter((c) => !live || c.project === project)
  if (!board) return <div className="v-col"><div className="v-empty">Loading…</div></div>
  const n = (c: Col) => cols[c].length
  const where = live ? ' in ' + (projectOf(project)?.name ?? 'this project') : ''
  const head = (
    <div className="v-head">
      <div className="v-r1">
        <h1>Inbox</h1>
        <button type="button" className="v-btn" data-testid="new-message" onClick={() => setOverlay({ kind: 'v3-new' } as never)}>
          <IconPlus size={14} /> {isPhone ? 'New' : 'New message'} {shortcutLabel('new-message') && <span className="v-kbd v-hide-phone">{shortcutLabel('new-message')}</span>}
        </button>
        {!isPhone && (
          <button type="button" className="v-btn" data-testid="new-goal" title="A goal: an outcome an agent keeps working toward until its criteria are met" onClick={() => setOverlay({ kind: 'v3-new', mode: 'goal' } as never)}>
            <IconGoal size={14} /> New goal
          </button>
        )}
      </div>
      {!isPhone && (
        <div className="v-r2 v-sum" data-testid="inbox-summary">
          <span>
            <b className="ib-sum-needs" data-testid="needs-count">{n('needs')} need you</b> · <b className="ib-sum-read">{n('read')} to read</b> · {n('work')} working · {n('wait')} waiting · {n('done')} done today
          </span>
        </div>
      )}
      <ProjectChips value={project} onChange={setProject} testid="inbox-project-chips" />
    </div>
  )
  const foot = <ClearedFold items={shownCleared} />
  if (isPhone) return <PhoneInbox head={head} cols={cols} ctx={ctx} where={where} foot={foot} scroll={scroll} />
  return (
    <div className="v-col" data-testid="inbox" ref={scroll}>
      {head}
      <div className="kb-wrap">
        <div className="kb" data-testid="inbox-board">
          {COLS.map((c) => (
            <section key={c.id} className={'kcol c-' + c.id} data-testid={'inbox-col-' + c.id}>
              <div className="kcol-h">
                <div className="r">
                  {c.name}
                  <span className="n" data-testid="inbox-col-count">{cols[c.id].length}</span>
                </div>
                <div className="d">{c.hint}</div>
              </div>
              <div className="kcol-b">
                <ColumnCards col={c.id} tasks={cols[c.id]} ctx={ctx} where={where} />
              </div>
            </section>
          ))}
        </div>
        <div className="kb-foot">{foot}</div>
      </div>
    </div>
  )
}

function ColumnCards({ col, tasks, ctx, where }: { col: Col; tasks: BoardTask[]; ctx: Ctx; where: string }) {
  const [older, setOlder] = useState(false)
  if (!tasks.length) return <Empty col={col} where={where} />
  if (col === 'needs') return <>{tasks.map((t) => <NeedsCard key={t.id} t={t} ctx={ctx} />)}</>
  if (col === 'read') {
    // Reports of the last day first; older unread ones fold at the bottom.
    const recent = tasks.filter((t) => Date.now() - Date.parse(t.done_at ?? t.last_activity) < DAY)
    const old = tasks.filter((t) => !recent.includes(t))
    return (
      <>
        {recent.map((t) => <ReportCard key={t.id} t={t} ctx={ctx} />)}
        {old.length > 0 && (
          <div className={'ib-fold' + (older ? ' open' : '')}>
            <button type="button" data-testid="inbox-older" aria-expanded={older} onClick={() => setOlder(!older)}>
              <span className="chev"><IconChevronRight size={12} /></span>
              {old.length} older {old.length === 1 ? 'report' : 'reports'}
            </button>
            {older && <div className="ib-older">{old.map((t) => <ReportCard key={t.id} t={t} ctx={ctx} />)}</div>}
          </div>
        )}
      </>
    )
  }
  return <>{tasks.map((t) => <CompactCard key={t.id} t={t} col={col} ctx={ctx} />)}</>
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
  const text = { read: `Every report${where} is read.`, work: `No agent is working${where}.`, wait: `Nothing waits on CI or another agent${where}.`, done: `Nothing finished in the last 24 hours${where}.` }[col]
  return <div className="kcol-empty">{text}</div>
}

// ---- rich cards: Needs you, To read ----

function Where({ t, ctx, label, cls }: { t: BoardTask; ctx: Ctx; label: string; cls: string }) {
  const p = ctx.projectOf(t.project_id)
  const a = agentOf(t, ctx.byId)
  const at = t.status === 'done' ? t.done_at : t.status === 'needs_you' ? (t.status_at ?? t.last_activity) : t.last_activity
  return (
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
        {a?.name ?? 'agent'}
        <small>{agentKindLabel(a?.agent)}</small>
      </span>
      <span className={'ib-kind ' + cls}>{label}</span>
      <span className="age">{since(at)}</span>
    </div>
  )
}

function TaskTitle({ t }: { t: BoardTask }) {
  const nav = useNav()
  return (
    <button type="button" className="ib-task" data-testid="inbox-card-title" onClick={() => nav.task(t.id)}>
      <StatusDot t={t} />
      <span>{t.title}</span>
    </button>
  )
}

function kindOf(t: BoardTask, open: Question[]): [string, string] {
  if (open.some((q) => q.kind !== 'action')) return ['Decision', 'ans']
  if (open.length) return ['To do on your side', 'dev']
  if ((t.open_messages ?? []).some((m) => m.run_commands?.some((c) => c.state === 'pending'))) return ['Approve a command', 'cmd']
  return ['Needs you', 'ans']
}

function NeedsCard({ t, ctx }: { t: BoardTask; ctx: Ctx }) {
  const app = useApp()
  const nav = useNav()
  const msgs = t.open_messages ?? []
  const ids = msgs.map((m) => m.id).join(' ')
  useEffect(() => {
    msgs.forEach(preselectRecommended)
  }, [ids]) // eslint-disable-line react-hooks/exhaustive-deps
  const open = msgs.flatMap((m) => openQuestions(m))
  const [label, cls] = kindOf(t, open)
  const meta = open.find((q) => q.stopped || q.holds_up?.length)
  const agent = agentOf(t, ctx.byId)
  const name = agent?.name ?? 'the agent'
  const moved = (what: string) => {
    ctx.acted(t.id)
    moveCard(t, 'work')
    app.toast(`${what} — the card moves to Working`)
    ctx.reload()
  }
  const last = msgs[msgs.length - 1]
  return (
    <article className={'ib-item q' + (ctx.glow.has(t.id) ? ' arrive' : '')} data-testid="inbox-card" data-task={t.id} data-col="needs">
      <Where t={t} ctx={ctx} label={label} cls={cls} />
      <TaskTitle t={t} />
      {(t.steps?.length ?? 0) > 0 && (
        <div className="ib-prog">
          <Bar t={t} />
        </div>
      )}
      {meta && (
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
      )}
      <p className={'ib-ctx' + (t.reason ? '' : ' none')} data-testid="inbox-reason">
        <b>Needs:</b> {t.reason || 'No reason given'}
      </p>
      {msgs.map((m) => (
        <OpenAsks key={m.id} m={m} phone={ctx.phone} onAnswered={() => moved(`Answer sent to ${name}`)} onDecided={(b) => openQuestions(m).length === 0 && msgs.length === 1 && moved(`${b.allow?.length ? 'Allowed' : 'Denied'} the command for ${name}`)} />
      ))}
      <div className="ib-acts">
        {msgs.length === 0 && <span className="ib-hint">Nothing to answer here: reply in the task.</span>}
        <span className="sp" />
        <button type="button" className="lnk" data-testid="inbox-open-task" onClick={() => nav.task(t.id)}>
          Task ↗
        </button>
        {agent && (
          <button type="button" className="lnk" data-testid="inbox-open-stream" onClick={() => nav.agent(agent.id, last?.id)}>
            Stream ↗
          </button>
        )}
      </div>
    </article>
  )
}

/** One agent message's open asks: its questions and actions (drafted, then sent with its Send bar) and
 *  its commands waiting for Allow or Deny. */
function OpenAsks({ m, phone, onAnswered, onDecided }: { m: V3Message; phone: boolean; onAnswered: () => void; onDecided: (b: { allow?: string[]; deny?: string[] }) => void }) {
  const qs = (m.questions ?? []) as Question[]
  const open = new Set(openQuestions(m).map((q) => q.key))
  const nonAction = qs.filter((q) => q.kind !== 'action')
  const groups: Question[][] = []
  for (const q of qs) {
    if (q.kind !== 'action') continue
    const g = groups.find((x) => x[0]!.group === q.group)
    if (g) g.push(q)
    else groups.push([q])
  }
  const pending = (m.run_commands ?? []).some((c) => c.state === 'pending')
  return (
    <div className="ib-asks" data-testid="inbox-asks" data-message={m.id}>
      {nonAction.filter((q) => open.has(q.key)).map((q) => (
        <QuestionBlock key={q.key} m={m} q={q} index={nonAction.indexOf(q)} total={nonAction.length} />
      ))}
      {groups.filter((g) => g.some((q) => open.has(q.key))).map((g) => (
        <ActionBlock key={g[0]!.key} m={m} items={g} />
      ))}
      {pending && <RunCommandsCard m={m} phone={phone} onDecided={onDecided} />}
      {qs.length > 0 && <AnswerBar m={m} onSent={onAnswered} testid="inbox-send" />}
    </div>
  )
}

function ReportCard({ t, ctx }: { t: BoardTask; ctx: Ctx }) {
  const app = useApp()
  const nav = useNav()
  const rm = t.report_message!
  const agent = agentOf(t, ctx.byId)
  const gotIt = () => {
    const ids = t.unread_ids ?? [rm.id]
    ctx.acted(t.id)
    moveCard(t, 'done')
    v3.read(ids)
      .then(ctx.reload)
      .catch(app.error)
    app.toast(`Report on “${t.title}” read — the card moves to Done`, {
      action: 'Undo',
      undo: true,
      onAction: () => {
        undoMove(t.id)
        v3.unread(ids).then(ctx.reload).catch(app.error)
      },
    })
  }
  return (
    <article className={'ib-item rep' + (ctx.glow.has(t.id) ? ' arrive' : '')} data-testid="inbox-card" data-task={t.id} data-col="read">
      <Where t={t} ctx={ctx} label="Done" cls="done" />
      <TaskTitle t={t} />
      <div className="ib-report" data-testid="inbox-report">
        <MessageBody text={rm.body} message={rm} baseDir={agent?.cwd ?? ''} onOpen={(a) => ctx.onOpenAttachment(a, rm)} author={agent?.name ?? 'agent'} className="text-[13px]" />
      </div>
      <div className="ib-acts">
        <button type="button" className="v-btn" data-testid="inbox-got-it" onClick={gotIt}>
          <IconCheck size={13} /> Got it
        </button>
        <span className="sp" />
        <button type="button" className="lnk" data-testid="inbox-open-task" onClick={() => nav.task(t.id)}>
          Task ↗
        </button>
        {agent && (
          <button type="button" className="lnk" data-testid="inbox-open-stream" onClick={() => nav.agent(agent.id, rm.id)}>
            Stream ↗
          </button>
        )}
      </div>
    </article>
  )
}

// ---- compact cards: Working, Waiting on others, Done ----

function CompactCard({ t, col, ctx }: { t: BoardTask; col: Col; ctx: Ctx }) {
  const nav = useNav()
  const [open, setOpen] = useState(false)
  const p = ctx.projectOf(t.project_id)
  const a = agentOf(t, ctx.byId)
  const toggle = () => setOpen(!open)
  const where = (
    <span className="w">
      {p && (
        <>
          {p.icon && <ProjectIcon icon={p.icon} size={13} />}
          <span>{p.name}</span>
          <span className="sep">›</span>
        </>
      )}
      <span>{a?.name ?? 'agent'}</span>
    </span>
  )
  const glow = ctx.glow.has(t.id) ? ' arrive' : ''
  if (col === 'done')
    return (
      <div role="button" tabIndex={0} className={'kc done-c' + (open ? ' open' : '') + glow} data-testid="inbox-card" data-task={t.id} data-col="done" aria-expanded={open} onClick={toggle} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle())}>
        <span className="t">
          <span className="tagx ok">✓</span>
          {t.title}
        </span>
        {where}
        <span className="meta">Done · {since(t.done_at ?? t.updated_at)}</span>
        {open && <More t={t} nav={nav} />}
      </div>
    )
  const st = standing(t)
  const now = t.status === 'needs_you' && t.answered_at ? 'Working on your answer' + (st && st.from === 'summary' ? ' · ' + st.text : '') : st?.text || 'No summary yet'
  return (
    <div role="button" tabIndex={0} className={'kc' + (open ? ' open' : '') + glow} data-testid="inbox-card" data-task={t.id} data-col={col} aria-expanded={open} onClick={toggle} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle())}>
      <span className="t">
        <StatusDot t={t} />
        {t.title}
      </span>
      {where}
      {col === 'wait' && t.reason && (
        <span className="waitfor" data-testid="inbox-waitfor">
          <b>Waiting on</b> {t.reason}
        </span>
      )}
      <span className="now" data-testid="inbox-now" title={now}>
        {now}
      </span>
      <span className="meta">
        <Bar t={t} />
        <span className="age">{since(t.last_activity)}</span>
      </span>
      {open && <More t={t} nav={nav} />}
    </div>
  )
}

function More({ t, nav }: { t: BoardTask; nav: ReturnType<typeof useNav> }) {
  return (
    <div className="more" data-testid="inbox-card-more" onClick={(e) => e.stopPropagation()}>
      {(t.steps?.length ?? 0) > 0 && <Steps t={t} />}
      <button type="button" className="lnk" data-testid="inbox-open-task" onClick={() => nav.task(t.id)}>
        Open the task ↗
      </button>
    </div>
  )
}

// ---- phone: stacked sections ----

function PhoneInbox({ head, cols, ctx, where, foot, scroll }: { head: React.ReactNode; cols: Record<Col, BoardTask[]>; ctx: Ctx; where: string; foot: React.ReactNode; scroll: React.RefObject<HTMLDivElement | null> }) {
  const [openSecs, setOpenSecs] = useState<Record<Col, boolean>>({ needs: true, read: true, work: false, wait: false, done: false })
  return (
    <div className="v-col ph" data-testid="inbox">
      {head}
      <div className="v-scroll" ref={scroll} data-scroll="inbox">
        {COLS.map((c) => {
          const ts = cols[c.id]
          const open = openSecs[c.id]
          const names = [...new Set(ts.map((t) => agentOf(t, ctx.byId)?.name ?? 'agent'))]
          return (
            <section key={c.id} className={'ph-sec s-' + c.id + (open ? ' open' : '')} data-testid={'inbox-col-' + c.id} data-open={open}>
              <button type="button" className="hd" data-testid="inbox-sec-toggle" aria-expanded={open} onClick={() => setOpenSecs({ ...openSecs, [c.id]: !open })}>
                <span className="chev">
                  <IconChevronRight size={12} />
                </span>
                {c.name}
                <span className="n" data-testid="inbox-col-count">{ts.length}</span>
              </button>
              {!open && (
                <div className="roll" data-testid="inbox-sec-roll">
                  {names.length ? names.join(', ') : 'none'}
                </div>
              )}
              {open && (
                <div className="bd">
                  <ColumnCards col={c.id} tasks={ts} ctx={ctx} where={where} />
                </div>
              )}
            </section>
          )
        })}
        <div className="ph-foot">{foot}</div>
      </div>
    </div>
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
      const c = columnOf(t, now)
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
      for (const r of clearedReasons(s, t, t ? columnOf(t, now) : null)) add.push({ id: `${id}:${now}:${add.length}`, task: id, ...r, project: s.project, at: new Date(now).toISOString() })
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
