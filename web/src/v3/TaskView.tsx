// A task's (or goal's) conversation inside an agent's page: its tagged messages from every agent's stream
// in time order with the events between them; "show context" opens the untagged messages around them.
// The reply goes to the agent most recently active on it (switchable) and carries the task's tag.
// The one task picked has the page's only reply box: its quieter "Send without task" (⇧⌘↵) sends to
// the agent's stream untagged (the agent whose page it is; elsewhere, the task's agent).
// It is the one task picked in the agent's page (#v=agent&s=…&k=…) or in Chief's panel: a card with its
// title, status, agents and checklist above the conversation.
// (There is no task page of its own any more: every link to a task opens its agent's page with it.)
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Attachment, Session } from '../api'
import { useApp } from '../lib/app'
import { updateReplyDraft } from '../lib/drafts'
import { leaves, short, standing, useLive, useMarkRead, v3, hhmm, STATUS_LABEL, type BoardTask, type TaskDetail, type TaskRef, type TaskStatus, type V3Message } from './data'
import { GoalRun } from './GoalRun'
import { Bar, MessageView, StatusDot, Steps, TaskChip, agentName, answersNearQuestions, shownEvent, taskOwner, toggled, useNav, useSessionsById, WorkingLine } from './parts'
import { Composer, type Outgoing } from './Composer'
import { RequestSplit, RequestTray } from './Requests'
import { revealRequest } from './requestData'
import { isPhoneWidth } from '../lib/app'
import { CompactRow, NewPill, markUnreadFrom, useFirstNew, useFollow } from './conversation'
import { QuoteBubble } from './quote'
import { CriteriaEditor } from './Criteria'
import { RENAME_TASK_EVENT, TaskTitle } from './RenameTask'
import { TaskMenu } from './TaskMenu'
import { useContextMenu } from '../components/ContextMenu'
import { StuckAgentBanners } from './StuckAgent'
import { DeliveryLine } from '../components/ThreadView'
import { IconArrowRight, IconAskStatus, IconCheck, IconChevronDown, IconChevronRight, IconFold, IconMore, IconPencil, IconUnfold } from '../components/icons'
import { MenuItem, MenuSep, Popover, type MenuAt } from '../components/ui'
import { SidebarButton } from './AgentNav'
import './taskhead.css'
import { DayDivider, flatLayout, reactions } from './flatRows'
import { ActionDock, CatchupCard } from './PhoneNow'

export function TaskView({
  id,
  highlight,
  tasks,
  onOpenAttachment,
  home,
  bare = false,
  reveal = null,
  actionsPane = false,
  dock = false,
  agentHead,
}: {
  id: string
  highlight: string | null
  tasks: BoardTask[]
  onOpenAttachment: (a: Attachment, m: V3Message) => void
  /** The agent whose page shows the task: where "Send without task" goes (else the task's agent). */
  home?: string
  /** Without the task's card (Chief's floating panel: its header names the task). */
  bare?: boolean
  /** An open request of the task to show in its requests once they are here (a link to the request: #r=…). */
  reveal?: string | null
  /** The Catch up / Actions pane shows beside it: no answer bar here (see StreamView). */
  actionsPane?: boolean
  /** Phone: the Catch up card and the dock of open requests (see StreamView). */
  dock?: boolean
  /** In its agent's page (not on a phone): the one-line header "agent › task" with the agent's pane
   *  buttons, and the thin bar (status, checklist, now, Ask status, Fold all, ⋯) for the task's card. */
  agentHead?: { sess: Session; toggles: ReactNode; back: ReactNode }
}) {
  const { error, sessions, toast, isPhone } = useApp()
  const byId = useSessionsById()
  const nav = useNav()
  const [d, reload, setD] = useLive<TaskDetail>(id, () => v3.task(id))
  const [ctx, setCtx] = useState<Record<string, V3Message[] | 'loading'>>({})
  // Phone: the card is one row (status, title, status chip) and a 2px progress line; a tap on its chevron
  // shows the whole title, where it stands and the steps.
  const [phMore, setPhMore] = useState(false)
  const [to, setTo] = useState<string | null>(null)
  const [pending, setPending] = useState<V3Message[]>([])
  // Failed sends, by their stand-in's id: what Retry sends again (and with which button).
  const retries = useRef(new Map<string, { o: Outgoing; plain: boolean }>())
  // The person's messages sent from this view in this tab (both buttons; client-side only, a reload
  // forgets them), as the server stored them: each stays on screen here as provisional ("waiting for <agent>")
  // until the agent has filed it. Sent without the task, it waits with "waiting for … to place it in a
  // task"; one the agent filed under another task (or moved there later) leaves a line naming that task,
  // so nothing the person wrote vanishes from where they wrote it.
  const [sent, setSent] = useState<{ m: V3Message; plain: boolean }[]>([])
  // Where those are now, from their agent's stream: their task, and whether the agent has written since
  // (it took the message in its turn). null: gone (a cancelled message).
  const [where, setWhere] = useState<Record<string, { tasks: TaskRef[]; answered: boolean } | null>>({})
  // Right-click on the card's title row: the task's menu (rename in place, done, goal, copy…).
  const headMenu = useContextMenu({ longPress: false })
  const [menuAt, setMenuAt] = useState<MenuAt | null>(null)
  const [foldAll, setFoldAll] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setTo(null)
    setCtx({})
    setPending([])
    setSent([])
    setWhere({})
    setFoldAll(false)
  }, [id])
  const away = d ? sent.filter((x) => !d.messages.some((m) => m.id === x.m.id)) : []
  // Filed: in a task the agent (or a rule) put it in, or in the task it was sent about once the agent has
  // written since. Filed elsewhere: under another task than this one.
  const filed = (mid: string) => {
    const w = where[mid]
    const r = w?.tasks[0]
    return !!r && (r.source !== 'person' || w!.answered)
  }
  const elsewhere = (mid: string) => !!where[mid]?.tasks[0] && where[mid]!.tasks[0]!.task_id !== id
  // Looked up again on each change until filed, and while missing from this task (moved?), until it
  // shows filed elsewhere (or gone).
  const open = sent.filter((x) => where[x.m.id] !== null && !elsewhere(x.m.id) && (!filed(x.m.id) || away.includes(x)))
  const provisional = new Set(sent.filter((x) => !filed(x.m.id) && !elsewhere(x.m.id)).map((x) => x.m.id))
  const awayKey = open.map((x) => x.m.id).join(',')
  useEffect(() => {
    if (!awayKey) return
    let gone = false
    const ids = new Set(open.map((x) => x.m.id))
    const sids = [...new Set(open.map((x) => x.m.session_id))]
    void Promise.all(sids.map((sid) => v3.stream(sid, { limit: 200 }).catch(() => null))).then((rs) => {
      if (gone) return
      const w: Record<string, { tasks: TaskRef[]; answered: boolean } | null> = {}
      rs.forEach((r, i) => {
        if (!r) return
        for (const x of open) if (x.m.session_id === sids[i]) w[x.m.id] = null
        r.messages.forEach((m, j) => {
          if (ids.has(m.id)) w[m.id] = { tasks: m.tasks, answered: r.messages.slice(j + 1).some((x) => x.author === 'agent') }
        })
      })
      setWhere((x) => ({ ...x, ...w }))
    })
    return () => {
      gone = true
    }
  }, [d, awayKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useMarkRead(d?.messages)
  // The request linked (#r=…): its page in the requests (tray or pane) once loaded.
  const revealed = useRef<string | null>(null)
  const hasReveal = !!reveal && !!d?.requests?.some((r) => r.id === reveal)
  useEffect(() => {
    if (!hasReveal || revealed.current === reveal) return
    const id = requestAnimationFrame(() => {
      revealed.current = reveal
      revealRequest(reveal!)
    })
    return () => cancelAnimationFrame(id)
  }, [hasReveal, reveal])
  const msgs = d?.messages ?? []
  const firstNew = useFirstNew(id, d?.messages)
  const follow = useFollow(scroller, id, d ? msgs : [], !!highlight)
  const landed = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!d || landed.current === id || highlight) return
    landed.current = id
    const box = scroller.current
    const el = box?.querySelector('[data-new-divider]')
    if (el && box) {
      // It scrolls only itself (scrollIntoView would also move the page around it).
      box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top
      follow.atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60
    }
  })
  const live = useMemo(() => (sessions ?? []).filter((s) => !s.archived_at && s.kind !== 'shell'), [sessions])
  if (!d)
    return (
      <div className="v-col v-column" data-testid="task-column" data-task={id} data-detail>
        <div className="v-empty">Loading…</div>
      </div>
    )
  const t = d.task
  const toId = to ?? t.last_agent ?? live.find((s) => s.project_id === t.project_id)?.id ?? live[0]?.id ?? ''
  const opts = [...t.agents.map((a) => byId.get(a.session_id)).filter((s): s is NonNullable<typeof s> => !!s && !s.archived_at), ...live.filter((s) => !t.agents.some((a) => a.session_id === s.id) && (!t.project_id || s.project_id === t.project_id))]
  if (toId && !opts.some((s) => s.id === toId) && byId.get(toId)) opts.unshift(byId.get(toId)!)
  const showCtx = (m: V3Message, prev: V3Message | undefined) => {
    const k = m.id
    if (ctx[k]) {
      setCtx((c) => {
        const n = { ...c }
        delete n[k]
        return n
      })
      return
    }
    setCtx((c) => ({ ...c, [k]: 'loading' }))
    v3.stream(m.session_id, { after: prev?.id, before: m.id, limit: 1000 })
      .then((s) => setCtx((c) => ({ ...c, [k]: s.messages })))
      .catch(error)
  }
  // A sent message not (or no longer) in this task: itself while it is in no task yet (or the reload
  // that shows it here has not come), else a line naming the task it is in now.
  const awayItems = away.filter((x) => where[x.m.id] !== null).map((x) => {
    const now = where[x.m.id]?.tasks
    const other = now?.[0] && now[0].task_id !== t.id ? now[0] : undefined
    return other ? { at: x.m.created_at, moved: { m: x.m, to: other } } : { at: x.m.created_at, m: { ...x.m, tasks: now ?? x.m.tasks }, waiting: now ? now.length === 0 : x.plain }
  })
  const stood = (p: V3Message) => !p.failed && (sent.some((x) => x.m.id === p.id) || d.messages.some((m) => m.id === p.id || (m.author === 'user' && (m.words ?? m.body) === p.words && new Date(m.created_at).getTime() >= new Date(p.created_at).getTime() - 60_000)))
  const items: ({ at: string; m: V3Message; waiting?: boolean } | { at: string; e: TaskDetail['events'][number] } | { at: string; moved: { m: V3Message; to: TaskRef } })[] = [
    ...d.messages.map((m) => ({ at: m.created_at, m })),
    ...pending.filter((p) => !stood(p)).map((m) => ({ at: m.created_at, m })),
    ...awayItems,
    ...d.events.filter(shownEvent).map((e) => ({ at: e.at, e })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1))
  const nearQ = answersNearQuestions(items.flatMap((it) => ('m' in it ? [it.m] : [])))
  // The server's answer to a send (a message; forwarded to another agent: where it went, with it).
  const keepSent = (r: unknown, to: string, plain: boolean) => {
    const res = r as { message?: V3Message; session_id?: string } & V3Message
    const msg = res?.message ?? res
    if (!msg?.id || msg.kind === 'command') return
    const sid = res.session_id ?? to
    setSent((s) => [...s, { m: { ...msg, session_id: sid, tasks: plain ? [] : [{ task_id: t.id, title: t.title, status: t.status, source: 'person' }], open: 0 }, plain }])
  }
  const lastBy: Record<string, V3Message> = {}
  // Flat rows as in the agent stream (flatRows): runs, date dividers, and the pills under agent messages.
  const lay = flatLayout()
  const mainMsgs = items.flatMap((it) => ('m' in it && !it.waiting ? [it.m] : []))
  const rx = reactions(mainMsgs, (tid) => (tid === t.id ? t.status : tasks.find((x) => x.id === tid)?.status))
  // Messages to more than one agent: the person's say to whom (one agent: no need).
  const mixed = new Set(items.flatMap((it) => ('m' in it ? [it.m.session_id] : []))).size > 1
  const typing = t.agents.map((a) => byId.get(a.session_id)).filter((s) => s?.status === 'working')
  const assigned = t.agents.find((a) => a.role === 'assigned') ?? t.agents[0]
  const markUnread = (m: V3Message) =>
    markUnreadFrom(d.messages, m)
      .then(() => {
        toast('Marked unread')
        nav.home()
      })
      .catch(error)
  const lastUser = [...d.messages].reverse().find((m) => m.author === 'user' && m.kind !== 'note' && m.kind !== 'command' && m.kind !== 'run_result' && m.kind !== 'idle_nudge' && m.kind !== 'chief_digest' && m.kind !== 'prompt_update')
  const send = async (o: Outgoing) => {
    const words = o.words
    const toSel = o.to
    const tmp: V3Message = { id: 'tmp-' + Date.now(), thread_id: '', author: 'user', body: words, words, created_at: new Date().toISOString(), read_at: null, claimed_at: null, delivered_at: null, session_id: toSel, tasks: [{ task_id: t.id, title: t.title, status: t.status, source: 'person' }], open: 0, pending: true }
    setPending((p) => [...p, tmp])
    try {
      const uploads = o.uploads.length ? o.uploads : undefined
      const { to: _to, tasks: _tasks, ...rest } = o
      void _to
      void _tasks
      follow.atBottom.current = true
      if (toSel === 'new') {
        await v3.newMessage({ ...rest, to: 'new', project_id: t.project_id, words, task_id: t.id, uploads })
        // The server has it now: the stand-in goes once the reload shows it (or the message was cancelled).
        setTimeout(() => setPending((p) => p.filter((x) => x !== tmp)), 1500)
      } else {
        keepSent(await v3.send(toSel, { ...rest, words, task_id: t.id, uploads }), toSel, false)
        setPending((p) => p.filter((x) => x !== tmp))
      }
      reload()
    } catch (e) {
      failed(tmp, o, false)
      error(e)
      throw e
    }
  }
  // Not sent: the stand-in stays, marked, with Retry (the words also come back to the box).
  const failed = (tmp: V3Message, o: Outgoing, plain: boolean) => {
    retries.current.set(tmp.id, { o, plain })
    setPending((p) => p.map((x) => (x === tmp ? { ...x, failed: true } : x)))
  }
  const retry = (m: V3Message) => {
    const r = retries.current.get(m.id)
    if (!r) return
    retries.current.delete(m.id)
    setPending((p) => p.filter((x) => x.id !== m.id))
    ;(r.plain ? sendPlain : send)(r.o)
      // Sent: the words the failure put back in the box are not to be sent twice.
      .then(() => updateReplyDraft('v3:task:' + t.id, (d) => (d.words.trim() === r.o.words.trim() ? { ...d, words: '' } : d)))
      .catch(() => {})
  }
  // "Send without task": to the agent's stream, untagged, as its stream's box sends.
  const plainTo = home ?? taskOwner(t, sessions ?? []) ?? ''
  const sendPlain = async (o: Outgoing) => {
    const tmp: V3Message = { id: 'tmp-' + Date.now(), thread_id: '', author: 'user', body: o.words, words: o.words, created_at: new Date().toISOString(), read_at: null, claimed_at: null, delivered_at: null, session_id: plainTo, tasks: [], open: 0, pending: true }
    if (!o.forward_to && o.words) setPending((p) => [...p, tmp])
    follow.atBottom.current = true
    try {
      const { to: _to, tasks: _tasks, ...rest } = o
      void _to
      void _tasks
      keepSent(await v3.send(plainTo, { ...rest, uploads: o.uploads.length ? o.uploads : undefined }), plainTo, true)
      setPending((p) => p.filter((x) => x !== tmp))
      if (!o.forward_to) toast(`Sent to ${agentName(byId, plainTo)} without the task`)
    } catch (e) {
      failed(tmp, o, true)
      error(e)
      throw e
    }
  }
  // "Ask for status" goes to the task's assigned agent (still live), else to whom the composer would send.
  const assignedLive = assigned && byId.get(assigned.session_id) && !byId.get(assigned.session_id)!.archived_at ? assigned.session_id : ''
  const askTo = assignedLive || (toId !== 'new' ? toId : '')
  const st = standing(t)
  const working = typing.length > 0
  const sub = st && (
    <div className="v-colsub" data-testid="column-subtitle" data-from={st.from} title={st.text}>
      {st.from === 'step' ? 'now: ' : ''}
      {st.text}
    </div>
  )
  const statusSel = (
    <select className="v-chip" aria-label="Status" data-testid="task-status" value={t.status} onChange={(e) => v3.patchTask(t.id, { status: e.target.value as TaskStatus }).then(reload).catch(error)}>
      {(['working', 'needs_you', 'blocked', 'done'] as const).map((s) => (
        <option key={s} value={s}>
          {STATUS_LABEL[s]}
        </option>
      ))}
    </select>
  )
  // The card: its title (renamed in place), where it stands, its status (set here), and
  // its checklist beside them (below them when narrow). On a phone: one row (see phMore).
  const head = (
    <div className={'v-head v-colhead v-taskcard' + (isPhone ? ' ph' + (phMore ? ' open' : '') : '')} data-testid="task-card">
      <div className="v-taskcard-main">
        <div className="v-r1" data-testid="task-card-title" {...headMenu.props}>
          {headMenu.at && <TaskMenu t={t} at={headMenu.at} onClose={headMenu.close} onRename={() => window.dispatchEvent(new Event(RENAME_TASK_EVENT))} onChanged={reload} testid="task-head-menu" />}
          <StatusDot t={t} live={working} />
          <TaskTitle t={t} goal={t.kind === 'goal'} onShow={(title) => setD((x) => (x ? { ...x, task: { ...x.task, title } } : x))} onSaved={reload} />
          {isPhone && (
            <>
              {/* The status as a chip: the select (16px, so iOS never zooms) lies invisible over its label. */}
              <span className="v-phstat" data-status={t.status}>
                <span aria-hidden="true">{STATUS_LABEL[t.status]}</span>
                <IconChevronDown size={11} aria-hidden />
                {statusSel}
              </span>
              <button type="button" className="v-tc-more" data-testid="task-card-more" aria-expanded={phMore} aria-label={phMore ? 'Hide the details' : 'Show where it stands and the steps'} onClick={() => setPhMore(!phMore)}>
                <IconChevronDown size={16} aria-hidden />
              </button>
            </>
          )}
        </div>
        {/* One row: its status (set here), then where it stands (cut short), so the card stays short. */}
        <div className="v-r2 v-taskcard-r2">
          {!isPhone && statusSel}
          {t.kind === 'goal' && <GoalRun t={t} reload={reload} />}
          {sub}
        </div>
      </div>
      {(!isPhone || phMore) && <TaskChecklist t={t} reload={reload} />}
      {isPhone && !phMore && <ProgressLine t={t} />}
    </div>
  )
  const askStatus = () => send({ words: ASK_STATUS, to: askTo, tasks: [t.id], uploads: [] })
  const menu = (at: MenuAt | null, close: () => void) =>
    at && <TaskMenu t={t} at={at} onClose={close} onRename={() => window.dispatchEvent(new Event(RENAME_TASK_EVENT))} onChanged={reload} testid="task-head-menu" />
  // In the agent's page: one line, "agent › task", the task's menu, the agent's pane buttons.
  const lineHead = agentHead && (
    <div className="v-head v-taskhead" data-testid="task-head">
      <div className="v-r1" data-testid="task-card-title" {...headMenu.props}>
        {menu(headMenu.at, headMenu.close)}
        {menu(menuAt, () => setMenuAt(null))}
        <SidebarButton />
        {agentHead.back}
        <button type="button" className="v-th-agent" data-testid="agent-open-stream" title={`Open ${agentHead.sess.name}'s stream`} onClick={() => nav.agent(agentHead.sess.id)}>
          <span className={'v-dot ' + (agentHead.sess.status === 'working' ? 'd-work v-live' : agentHead.sess.status === 'ended' ? 'd-done' : 'd-idle')} aria-hidden="true" />
          <span className="v-th-name">{agentHead.sess.name}</span>
        </button>
        <span className="v-th-sep" aria-hidden="true">
          ›
        </span>
        <TaskTitle t={t} goal={t.kind === 'goal'} onShow={(title) => setD((x) => (x ? { ...x, task: { ...x.task, title } } : x))} onSaved={reload} />
        <button type="button" className="v-iconbtn" data-testid="task-menu" aria-label="Task menu" title="Rename, done, goal, copy…" onClick={(e) => setMenuAt({ el: e.currentTarget })}>
          <IconMore size={15} />
        </button>
        <span className="v-th-tg">{agentHead.toggles}</span>
      </div>
    </div>
  )
  return (
    <>
      <div className="v-col v-column" data-testid="task-column" data-task={t.id} data-detail data-quote-scope="">
        {lineHead}
        {lineHead && <TaskBar t={t} reload={reload} askTo={askTo} onAsk={askStatus} foldAll={foldAll} onFoldAll={() => setFoldAll(!foldAll)} />}
        {!bare && !lineHead && head}
        {/* Outside its agent's page: the task's agents that wait in their terminals (an agent's own page shows its own above). */}
        {!home && <StuckAgentBanners ids={t.agents.map((a) => a.session_id)} />}
        <RequestSplit reqs={d?.requests ?? []} off={actionsPane}>
        {dock && <CatchupCard key={t.id} target={{ kind: 'task', id: t.id }} />}
        <div className="v-convwrap v-flatwrap">
          <NewPill n={follow.unseen} onClick={follow.toBottom} onDismiss={follow.dismiss} />
          <div className="v-scroll" data-scroll={'task-' + id} ref={scroller} data-quote-box onScroll={follow.onScroll}>
            <div className="v-conv v-flatconv">
              {items.length === 0 && <div className="v-empty">No messages about this task yet. Write to an agent below: your message is about this task.</div>}
              {items.map((it) => {
                const out = []
                if (lay.day(it.at)) out.push(<DayDivider key={'d' + it.at} at={it.at} />)
                if ('e' in it) {
                  // A task event: a thin row, its icon where a message's avatar is.
                  lay.cut()
                  out.push(
                    <div key={it.e.id} className="v-ev v-sev" data-testid="event" data-kind={it.e.kind}>
                      <span className="v-sev-ic" aria-hidden="true">
                        {it.e.kind === 'title' ? <IconPencil size={11} /> : <span className="v-m" style={{ background: 'var(--mb-faint)' }} />}
                      </span>
                      <span className="v-sev-b">
                        {it.e.text} <span className="v-tm">· {hhmm(it.e.at)}</span>
                      </span>
                    </div>,
                  )
                  return <Fragment key={'e' + it.e.id}>{out}</Fragment>
                }
                if ('moved' in it) {
                  const { m, to } = it.moved
                  lay.cut()
                  out.push(
                    <div key={'mv' + m.id} className="v-ev v-sev v-sent-moved" data-testid="sent-moved" data-message-id={m.id} data-task={to.task_id}>
                      <span className="v-sev-ic" aria-hidden="true">
                        <IconArrowRight size={12} />
                      </span>
                      <span className="v-sev-b" title={m.words ?? m.body}>
                        Your message “{short((m.words ?? m.body).split('\n')[0]!, 48)}” moved to task: <TaskChip task={to} /> <span className="v-tm">· {hhmm(m.created_at)}</span>
                      </span>
                    </div>,
                  )
                  return <Fragment key={'mv' + m.id}>{out}</Fragment>
                }
                const m = it.m
                if (it.waiting) {
                  // Sent without the task (or taken out of it): provisional, with its "waiting for … to place it".
                  const { group, repeat } = lay.next(m)
                  out.push(
                    <div key={'w' + m.id} className="v-sent-wait" data-testid="sent-pending" data-message-id={m.id} style={{ display: 'contents' }}>
                      <MessageView m={m} tasks={tasks} provisional showAgent={mixed} onOpenAttachment={onOpenAttachment} onChanged={reload} flat={{ group, chip: !repeat, thumbs: 0, done: false }} />
                    </div>,
                  )
                  return <Fragment key={'w' + m.id}>{out}</Fragment>
                }
                const prev = lastBy[m.session_id]
                lastBy[m.session_id] = m
                const c = ctx[m.id]
                if (!!m.gap && prev) {
                  lay.cut()
                  out.push(
                    <button key="gap" type="button" className="v-gap" data-testid="show-context" onClick={() => showCtx(m, prev)}>
                      <span>
                        {agentName(byId, m.session_id)} · {m.gap} other message{m.gap > 1 ? 's' : ''} · <b>{c ? 'hide' : 'show'} context</b>
                      </span>
                    </button>,
                  )
                }
                // The context opened around it: the agent's other messages (in other tasks, or none), dimmed,
                // each with its task chip (this view mixes tasks only there).
                if (Array.isArray(c))
                  for (const x of c) {
                    const { group, repeat } = lay.next(x)
                    out.push(<MessageView key={x.id} m={x} tasks={tasks} ctx showAgent={mixed} onOpenAttachment={onOpenAttachment} onChanged={reload} flat={{ group, chip: !repeat, thumbs: 0, done: false }} />)
                  }
                if (Array.isArray(c) && c.length) lay.cut()
                if (m.id === firstNew) {
                  lay.cut()
                  out.push(
                    <div key="new" className="v-new" data-new-divider data-testid="new-divider">
                      New
                    </div>,
                  )
                }
                const { group, repeat } = lay.next(m)
                const i = mainMsgs.indexOf(m)
                if (foldAll && i < mainMsgs.length - 1) {
                  out.push(<CompactRow key={m.id} m={m} name={agentName(byId, m.session_id)} onClick={() => setFoldAll(false)} />)
                  return <Fragment key={m.id}>{out}</Fragment>
                }
                out.push(
                  <MessageView key={m.id} m={m} tasks={tasks} inTask={t.id} showAgent={mixed} provisional={provisional.has(m.id)} onRetry={m.failed ? () => retry(m) : undefined} latest={m === lastUser} questionNear={nearQ.has(m.id)} unread={m.author === 'agent' && !m.read_at} highlight={highlight === m.id} onOpenAttachment={onOpenAttachment} onChanged={reload} onUnread={markUnread} flat={{ group, chip: !repeat, thumbs: rx.thumbs(i), done: rx.done(m) }} />,
                )
                if (m === lastUser && byId.get(m.session_id)) {
                  lay.cut()
                  out.push(
                    <div key="dl" className="v-delivery">
                      <DeliveryLine m={m} session={byId.get(m.session_id)!} draftKey={'v3:task:' + t.id} compact />
                    </div>,
                  )
                }
                return <Fragment key={m.id}>{out}</Fragment>
              })}
              {t.status === 'working' && <WorkingLine after={!lineHead && askTo && <AskStatus key={t.id} onAsk={askStatus} />} />}
            </div>
          </div>
        </div>
        <RequestTray sessionId={'task:' + t.id} reqs={(d?.requests ?? []).filter((r) => !actionsPane || r.status !== 'open')} phone={isPhoneWidth()} alone={actionsPane} />
        {dock && <ActionDock key={t.id} target={{ kind: 'task', id: t.id }} prefer={reveal} />}
        <Composer
          testid="task-composer"
          toId={toId}
          toOptions={opts}
          onTo={setTo}
          about={[{ task_id: t.id, title: t.title }]}
          draftKey={'v3:task:' + t.id}
          placeholder={toId === 'new' ? 'A new agent starts with this task…' : `Message ${agentName(byId, toId)} about this ${t.kind === 'goal' ? 'goal' : 'task'}…`}
          onSend={send}
          tasks={tasks}
          messages={d.messages}
          annotationKeys={[...new Set(d.messages.map((m) => m.thread_id))]}
          helpTask={t.id}
          untagged={plainTo ? { to: plainTo, onSend: sendPlain } : undefined}
        />
        </RequestSplit>
      </div>
      <QuoteBubble box={scroller} />
    </>
  )
}

/**
 * The thin bar above a task's conversation in its agent's page (one line, never wrapping): its status
 * (set here), its checklist's progress (a click unfolds the steps under the bar), what it is doing now,
 * Ask status, Fold all, and ⋯ (Later).
 */
function TaskBar({ t, reload, askTo, onAsk, foldAll, onFoldAll }: { t: TaskDetail['task']; reload: () => void; askTo: string; onAsk: () => Promise<void>; foldAll: boolean; onFoldAll: () => void }) {
  const { error, toast } = useApp()
  const [steps, setSteps] = useState(false)
  const [more, setMore] = useState<HTMLElement | null>(null)
  useEffect(() => setSteps(false), [t.id])
  const goal = t.kind === 'goal'
  const items = goal ? t.criteria : leaves(t.steps)
  const done = items.filter((x) => x.done).length
  const st = standing(t)
  const later = !!t.later_at && !(t.later_until && Date.parse(t.later_until) <= Date.now())
  const setLater = (until?: Date) => {
    setMore(null)
    v3.later('task', t.id, until?.toISOString())
      .then(() => {
        reload()
        toast(`“${short(t.title, 40)}” moved to Later — back when anything new happens`, { action: 'Undo', undo: true, onAction: () => void v3.unlater(t.id).then(reload).catch(error) })
      })
      .catch(error)
  }
  const tomorrow = () => {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    d.setHours(9, 0, 0, 0)
    return d
  }
  return (
    <>
      <div className="v-taskbar" data-testid="task-bar">
        <select className="v-chip v-tb-status" aria-label="Status" data-testid="task-status" data-status={t.status} value={t.status} onChange={(e) => v3.patchTask(t.id, { status: e.target.value as TaskStatus }).then(reload).catch(error)}>
          {(['working', 'needs_you', 'blocked', 'done'] as const).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        {(items.length > 0 || goal) && (
          <button type="button" className="v-tb-prog" data-testid="task-progress" aria-expanded={steps} aria-label={`${steps ? 'Hide' : 'Show'} the ${goal ? 'criteria' : 'checklist'}: ${done} of ${items.length} done`} title={`${steps ? 'Hide' : 'Show'} the ${goal ? 'criteria' : 'checklist'}`} onClick={() => setSteps(!steps)}>
            {steps ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
            {items.length > 0 ? <Bar t={t} /> : <span>Done when</span>}
          </button>
        )}
        {goal && <GoalRun t={t} reload={reload} />}
        <span className="v-tb-now" data-testid="column-subtitle" data-from={st?.from ?? ''} title={st?.text}>
          {st ? (st.from === 'step' ? 'now: ' : '') + st.text : ''}
        </span>
        {askTo && <AskStatus key={t.id} onAsk={onAsk} label="Ask status" />}
        <button type="button" className="v-iconbtn" data-testid="fold-all" aria-pressed={foldAll} aria-label={foldAll ? 'Unfold all' : 'Fold all'} title={foldAll ? 'Unfold all' : 'Fold all'} onClick={onFoldAll}>
          {foldAll ? <IconUnfold size={14} /> : <IconFold size={14} />}
        </button>
        <button type="button" className="v-iconbtn" data-testid="task-bar-more" aria-label="More task actions" title="Later…" aria-expanded={!!more} onClick={(e) => setMore(more ? null : e.currentTarget)}>
          <IconMore size={14} />
        </button>
        <Popover anchor={more} open={!!more} onClose={() => setMore(null)} testid="task-bar-menu" className="w-[220px]">
          {later ? (
            <MenuItem
              testid="menu-unlater"
              onClick={() => {
                setMore(null)
                v3.unlater(t.id).then(reload).catch(error)
              }}
            >
              Back from Later
            </MenuItem>
          ) : (
            <>
              <MenuItem testid="menu-later" onClick={() => setLater()}>
                Later
              </MenuItem>
              <MenuItem testid="menu-later-tomorrow" onClick={() => setLater(tomorrow())}>
                Later until tomorrow 9:00
              </MenuItem>
            </>
          )}
          <MenuSep />
          <MenuItem
            testid="menu-bar-done"
            onClick={() => {
              setMore(null)
              v3.patchTask(t.id, { status: t.status === 'done' ? 'working' : 'done' }).then(reload).catch(error)
            }}
          >
            {t.status === 'done' ? 'Reopen' : 'Mark done'}
          </MenuItem>
        </Popover>
      </div>
      {steps && (
        <div className="v-tb-steps" data-testid="task-steps">
          <TaskChecklist t={t} reload={reload} />
        </div>
      )}
    </>
  )
}

/** Up to this many steps show before "Show all": the box shows three rows (the current step, one before
 *  it and one after), the rest scroll in it until then. */
const FOLDED_STEPS = 3

/** Phone: the task card's progress as a 2px line under it (done, then the current step), no count. */
function ProgressLine({ t }: { t: BoardTask }) {
  const items = t.kind === 'goal' && t.criteria.length ? t.criteria : leaves(t.steps)
  if (!items.length) return null
  const done = items.filter((s) => s.done).length
  const pct = (n: number) => `${(n / items.length) * 100}%`
  const cls = t.status === 'needs_you' ? 'wt' : t.status === 'blocked' ? 'blk' : t.status === 'done' ? 'ok' : 'doing'
  return (
    <div className="v-progline" data-testid="task-progress-line" role="img" aria-label={`${done} of ${items.length} done`}>
      <i className="ok" style={{ width: pct(done) }} />
      {done < items.length && t.status !== 'done' && <i className={cls} style={{ width: pct(1) }} />}
    </div>
  )
}

/**
 * The task card's checklist: just its steps (a goal: its "done when" criteria), each ticked by a click;
 * no progress bar or count, the list says it. A long list stays a short box of three rows (scrolled to
 * the current step, one done step above it) until "Show all". On a phone it shows only when the card's
 * chevron opens the card (the card shows a 2px progress line meanwhile).
 */
export function TaskChecklist({ t, reload }: { t: BoardTask; reload: () => void }) {
  const { error } = useApp()
  const goal = t.kind === 'goal'
  const n = goal ? t.criteria.length : leaves(t.steps).length
  const [all, setAll] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const long = n > FOLDED_STEPS
  useLayoutEffect(() => {
    const el = box.current
    if (!el || all || !long) return
    const cur = el.querySelector<HTMLElement>('.v-st.doing')
    // One row of the steps before it shows above it.
    if (cur) el.scrollTop = Math.max(0, cur.offsetTop - el.offsetTop - cur.offsetHeight)
  }, [t.id, all, long])
  // A goal always shows its criteria (editable, with the field to add one), even with none yet.
  if (!n && !goal) return null
  return (
    <div className="v-taskcheck" data-testid="task-checklist" role="group" aria-label={goal ? 'Done when' : 'Checklist'}>
      {/* No heading, bar or count: the first step is the first row, level with the task's title. */}
      <div ref={box} className={'v-taskcheck-list' + (long && !all ? ' folded' : '')} data-testid="task-checklist-list">
        {goal ? (
          <CriteriaEditor t={t} reload={reload} />
        ) : (
          <Steps t={t} onToggle={(path) => v3.patchTask(t.id, { steps: toggled(t.steps, path) }).then(reload).catch(error)} />
        )}
      </div>
      {long && (
        <button type="button" className="v-link v-taskcheck-more" data-testid="task-checklist-more" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `Show all ${n}`}
        </button>
      )}
    </div>
  )
}

/** The words sent: asks for a short report in a fixed Markdown shape, so answers read the same every time. */
const ASK_STATUS = `What's the status of this task? Reply with a short Markdown report:
- **Status**: one line on where it stands
- **Done**: what's finished
- **Now**: what you're doing right now
- **Next**: what comes after
- **Blocked on**: anything you need from me (or "nothing")`

/** Beside the working line: asks the agent where the task stands (a person message about the task, sent as
 *  the composer sends one, its draft untouched). "Sent" for a few seconds after, disabled meanwhile. */
function AskStatus({ onAsk, label = 'Ask for status' }: { onAsk: () => Promise<void>; label?: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const ask = () => {
    if (state !== 'idle') return
    setState('sending')
    onAsk()
      .then(() => {
        setState('sent')
        timer.current = setTimeout(() => setState('idle'), 4000)
      })
      .catch(() => setState('idle'))
  }
  return (
    <button type="button" className="v-btn sm v-askstatus" data-testid="ask-status" data-state={state} disabled={state !== 'idle'} title="Ask the agent for a short status report on this task" onClick={ask}>
      {state === 'sent' ? <IconCheck size={12} /> : <IconAskStatus size={12} />}
      {state === 'sent' ? 'Sent' : label}
    </button>
  )
}
