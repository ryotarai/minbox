// An agent's stream: "what is this agent doing?" One conversation, oldest to newest; each message
// shows its task as a badge in its box (dimmed when the one before is in the same task), with the
// agent's decision beside it; its terminal, shell and files beside it, each shown or hidden on its own
// (side by side on a desktop: stream | terminal | shell | files). Its tasks have a pane of their own
// before it (see TasksPane); on a phone they are the first tab of the agent's sheet.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Attachment } from '../api'
import { useApp } from '../lib/app'
import { IconChevronRight } from '../components/icons'
import { short, useLive, useMarkRead, v3, type BoardTask, type Stream, type V3Message } from './data'
import { SidebarButton } from './AgentNav'
import { BackButton, MessageView, answersNearQuestions, msgTask, useNav, useSessionsById } from './parts'
import { Composer, type Outgoing } from './Composer'
import { RequestTray } from './Requests'
import { CompactRow, NewPill, markUnreadFrom, useFirstNew, useFollow, useKeepPosition } from './conversation'
import { QuoteBubble } from './quote'
import { api } from '../api'
import { getReplyDraft, updateReplyDraft } from '../lib/drafts'
import { threadArtifacts } from '../lib/attachments'
import { DeliveryLine, ForkMarker, ThreadNotices, useThread } from '../components/ThreadView'
import { ThreadMoreMenu } from '../components/ThreadMenu'
import { LinearBar, LinearEventItem, groupLinearEvents } from '../components/LinearBar'
import { useHotkeys } from '../lib/hotkeys'
import { LinearLinkButton } from '../components/LinearLink'
import { ArtifactsGrid } from '../components/AttachmentTiles'
import { IconFold, IconGrid, IconMore, IconUnfold } from '../components/icons'
import { AgentHeadline, AgentPaneToggles, AgentSidePanes } from './AgentPanes'
import { AgentTaskList, agentTasks } from './AgentTasks'
import { TaskView } from './TaskView'
import { StreamTaskEventLine, groupTaskEvents, type StreamTaskEvent } from './StreamEvents'
import type { FloatKind, FloatMode, PaneKind, SidePane } from './layout'
import { StaleAgentBanner } from './StaleAgent'
import { StuckAgentBanner } from './StuckAgent'
import { keyHint } from '../lib/shortcuts'

/** Messages of one sender in one task this close together read as one run (no avatar or name). */
const GROUP_MS = 10 * 60_000

/** A date divider's label: Today, Yesterday, else the weekday and date (with the year when not this one). */
function dayLabel(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  if (d.toDateString() === new Date(now.getTime() - 86_400_000).toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}

/** The agent's side panes as V3App fits them: the ones showing (in order) and their widths, and the
 *  actions on them (see useSidePanes). */
export type SideCtl = {
  shown: PaneKind[]
  widths: Partial<Record<PaneKind, number>>
  toggle: (p: PaneKind) => void
  show: (p: PaneKind) => void
  close: (p: PaneKind) => void
  only: (p: SidePane) => void
  drag: (p: PaneKind) => (dx: number, start: number) => void
  /** The terminal, the shell and the files floating over the content (desktop and tablet, unless docked
   *  as a pane; one shown at a time). */
  floats: Record<FloatKind, FloatCtl>
}
/** A floating pane: on (floating rather than docked), shown, its width, and switching it between
 *  floating and docked. */
export type FloatCtl = { float: boolean; open: boolean; width: number; close: () => void; resize: (dx: number, start: number) => void; setMode: (m: FloatMode) => void }

export function StreamView({
  id,
  highlight,
  tasks,
  side,
  narrow = false,
  sheet = false,
  onOpenAttachment,
}: {
  id: string
  highlight: string | null
  tasks: BoardTask[]
  side: SideCtl
  /** The stream is narrow beside its side panes: its header keeps to the buttons' icons. */
  narrow?: boolean
  /** Phone: the side pane as a full-screen sheet (its Tasks tab first). */
  sheet?: boolean
  onOpenAttachment: (a: Attachment, m: V3Message) => void
}) {
  const { error, isPhone, toast, route, navigate } = useApp()
  // A task picked by its row in the Tasks pane, or opened from anywhere else (#v=agent&s=…&k=…): that
  // one task in place of the stream (on a phone too).
  const detail = route.view === 'agent' && route.k ? route.k : null
  const byId = useSessionsById()
  const nav = useNav()
  const sess = byId.get(id)
  const [s, reload] = useLive<Stream>(id, () => v3.stream(id))
  const [thread] = useThread(s?.stream_thread_id || null)
  const [older, setOlder] = useState<V3Message[]>([])
  const [olderMore, setOlderMore] = useState(true)
  const [olderEv, setOlderEv] = useState<StreamTaskEvent[]>([])
  const [pending, setPending] = useState<V3Message[]>([])
  // The person's messages sent from this tab (client-side only): dotted bubbles until the agent files
  // them (in a task it chose, or, sent about a task, once it has written since).
  const [mine, setMine] = useState<Set<string>>(() => new Set())
  // Failed sends, by their stand-in's id: what Retry sends again.
  const retries = useRef(new Map<string, Outgoing>())
  const [foldAll, setFoldAll] = useState(false)
  const [showArtifacts, setShowArtifacts] = useState(false)
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const loadingOlder = useRef(false)
  useEffect(() => {
    setOlder([])
    setOlderEv([])
    setOlderMore(true)
    setPending([])
    setMine(new Set())
    setFoldAll(false)
    setShowArtifacts(false)
  }, [id])
  const msgs = [...older, ...(s?.messages ?? [])]
  const arrived = (p: V3Message) => !p.failed && msgs.some((m) => m.id === p.id || (m.author === 'user' && (m.words ?? m.body) === p.words && new Date(m.created_at).getTime() >= new Date(p.created_at).getTime() - 60_000))
  const shown = [...msgs, ...pending.filter((p) => !arrived(p))]
  // A stand-in the stream showed is done with (a message cancelled later must not come back as it).
  useEffect(() => {
    if (pending.some(arrived)) setPending((p) => p.filter((x) => !arrived(x)))
  }, [s, older]) // eslint-disable-line react-hooks/exhaustive-deps
  const nearQ = answersNearQuestions(foldAll ? [] : shown)
  useMarkRead(s?.messages, !detail)
  const firstNew = useFirstNew(id, s?.messages)
  const keep = useKeepPosition(scroller)
  const follow = useFollow(scroller, id, s ? shown : [], !!highlight || keep.pending())
  // Opening at the first message not yet read ("New"), else at the end.
  const landed = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!s || landed.current === id || highlight) return
    landed.current = id
    const box = scroller.current
    const el = box?.querySelector('[data-new-divider]')
    if (el && box) {
      el.scrollIntoView({ block: 'start' })
      follow.atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60
    }
  })
  // Older messages arrive above: what the person reads stays where it is.
  useLayoutEffect(() => keep.after(), [older.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const files = threadArtifacts(msgs)
  const streamShown = !detail
  // Back from a task: the stream at its newest message.
  const wasShown = useRef(streamShown)
  useLayoutEffect(() => {
    if (!wasShown.current && streamShown && scroller.current) {
      scroller.current.scrollTop = scroller.current.scrollHeight
      follow.atBottom.current = true
    }
    wasShown.current = streamShown
  })
  // Mark the conversation read (it moves to Quiet; its questions close), back to the Board: the key
  // picked for it in Settings › Keyboard (none by default).
  useHotkeys(
    {
      '#mark-read': () => {
        const th = s?.stream_thread_id
        if (!th) return false
        api
          .markRead(th)
          .then(() => {
            toast('Marked read', { action: 'Move back', undo: true, onAction: () => api.unmarkRead(th).catch(error) })
            nav.board()
          })
          .catch(error)
      },
    },
    !route.f,
  )
  if (!sess)
    return (
      <div className="v-col">
        <div className="v-head">
          <div className="v-r1">
            <SidebarButton />
            <BackButton tasks={tasks} />
          </div>
        </div>
        <div className="v-empty">This agent is gone. Pick another one on the left.</div>
      </div>
    )
  const openTasks = agentTasks(tasks, id).open
  const draftKey = 'v3:agent:' + id
  const send = async (o: Outgoing) => {
    const tmp: V3Message = { id: 'tmp-' + Date.now(), thread_id: '', author: 'user', body: o.words, words: o.words, created_at: new Date().toISOString(), read_at: null, claimed_at: null, delivered_at: null, session_id: id, tasks: [], open: 0, pending: true }
    if (!o.forward_to && o.words) setPending((p) => [...p, tmp])
    follow.atBottom.current = true
    try {
      const { to: _to, tasks: tids, ...rest } = o
      void _to
      const r = await v3.send(id, { ...rest, task_id: tids[0], uploads: o.uploads.length ? o.uploads : undefined })
      // The server has it now: the stand-in (its id now the message's) stays until the stream shows it,
      // however long the reload takes; a message cancelled meanwhile never shows, so it goes in the end.
      if (r?.id) {
        setPending((p) => p.map((x) => (x === tmp ? { ...x, id: r.id } : x)))
        setMine((s) => new Set(s).add(r.id))
      }
      reload()
      setTimeout(() => setPending((p) => p.filter((x) => x.id !== tmp.id && x.id !== r?.id)), 20_000)
    } catch (e) {
      // Not sent: the stand-in stays, marked, with Retry (the words also come back to the box).
      retries.current.set(tmp.id, o)
      setPending((p) => p.map((x) => (x === tmp ? { ...x, failed: true } : x)))
      error(e)
      throw e
    }
  }
  const retry = (m: V3Message) => {
    const o = retries.current.get(m.id)
    if (!o) return
    retries.current.delete(m.id)
    setPending((p) => p.filter((x) => x.id !== m.id))
    send(o)
      // Sent: the words the failure put back in the box are not to be sent twice.
      .then(() => updateReplyDraft(draftKey, (d) => (d.words.trim() === o.words.trim() ? { ...d, words: '' } : d)))
      .catch(() => {})
  }
  const hasMore = older.length ? olderMore : !!s?.has_more
  const loadOlder = () => {
    const first = msgs[0]
    if (!first || loadingOlder.current) return
    loadingOlder.current = true
    v3.stream(id, { before: first.id })
      .then((r) => {
        keep.before()
        setOlderMore(r.has_more)
        setOlder((o) => [...r.messages, ...o])
        setOlderEv((e) => [...(r.task_events ?? []), ...e])
      })
      .catch(error)
      .finally(() => (loadingOlder.current = false))
  }
  const markUnread = (m: V3Message) =>
    markUnreadFrom(msgs, m)
      .then(() => {
        toast('Marked unread')
        nav.board()
      })
      .catch(error)
  const archive = () => {
    if (!thread) return
    api
      .archiveThread(thread.id)
      .then(() => toast('Archived this conversation', { action: 'Undo', undo: true, onAction: () => api.unarchiveThread(thread.id).catch(error) }))
      .catch(error)
  }
  const lastUser = [...msgs].reverse().find((m) => m.author === 'user' && m.kind !== 'note' && m.kind !== 'command' && m.kind !== 'run_result' && m.kind !== 'idle_nudge')
  const openQs = (s?.messages ?? []).reduce((n, m) => n + m.open, 0)
  // The Linear issue's comments and changes between the messages (by time).
  const linearEv = groupLinearEvents(shown, thread?.linear_events)
  // The tasks' status changes (and creations, renames) between the messages (by time).
  const taskEv = groupTaskEvents(shown, [...olderEv, ...(s?.task_events ?? [])])
  const provisional = (m: V3Message, i: number) => {
    if (!mine.has(m.id)) return false
    const r = m.tasks[0]
    return !r || (r.source === 'person' && !shown.slice(i + 1).some((x) => x.author === 'agent'))
  }
  let day = ''
  let seg = ''
  let run = '' // the task of the run of messages so far: a message repeating it shows no task chip
  // The row before (flat rows): the same sender in the same task soon after continues it (no avatar or name).
  let prev: { author: string; task: string; at: number } | null = null
  // The agent's last message of each task (by id): a task now done shows "Task done" under it.
  const lastOfTask = new Map<string, string>()
  for (const m of shown) {
    const t = m.author === 'agent' ? msgTask(m)?.task_id : undefined
    if (t) lastOfTask.set(t, m.id)
  }
  const doneTask = (m: V3Message) => {
    const t = msgTask(m)?.task_id
    return !!t && lastOfTask.get(t) === m.id && tasks.find((x) => x.id === t)?.status === 'done'
  }
  // The person's "👍 Looks good" right after an agent message (before the agent writes again): a 👍 under it.
  const thumbsAfter = (i: number) => {
    let n = 0
    for (let j = i + 1; j < shown.length && shown[j]!.author === 'user'; j++) if ((shown[j]!.words ?? shown[j]!.body).trim() === '👍 Looks good') n++
    return n
  }
  return (
    <>
      <div className={'v-col' + (narrow ? ' v-narrow' : '')} data-testid="stream-view" data-session={id} data-detail={detail ?? undefined}>
        <div className="v-head">
          <div className="v-r1">
            <SidebarButton />
            <BackButton tasks={tasks} fallback={detail ? { k: null } : undefined} />
            <AgentHeadline sess={sess} onOpen={detail ? () => nav.agent(sess.id) : undefined} />
            {isPhone && (
              <button type="button" className="v-chip v-sheetbtn" data-testid="agent-sheet-open" aria-label={`Tasks (${openTasks.length} open), terminal, shell and files`} onClick={() => navigate({ tab: 'tasks' }, { push: true })}>
                Tasks <b>{openTasks.length}</b> <IconChevronRight size={12} />
              </button>
            )}
            <AgentPaneToggles sess={sess} side={side} />
          </div>
        </div>
        <StaleAgentBanner session={sess} />
        {/* Phone: the terminal is a view of its own (a history entry); else the pane beside the stream. */}
        <StuckAgentBanner session={sess} onOpenTerminal={() => (isPhone ? navigate({ tab: 'terminal' }, { push: true }) : side.show('terminal'))} />
        {detail ? (
          <div className="v-colsone" data-testid="agent-task-detail">
            <div className="v-colcell">
              <TaskView key={detail} id={detail} highlight={highlight} tasks={tasks} onOpenAttachment={onOpenAttachment} home={id} />
            </div>
          </div>
        ) : (
        <>
        <div className="v-convwrap v-flatwrap">
          <NewPill n={follow.unseen} onClick={follow.toBottom} onDismiss={follow.dismiss} />
          <div
            className="v-scroll"
            ref={scroller}
            data-quote-box
            data-scroll={'agent-' + id}
            onScroll={(e) => {
              follow.onScroll()
              if (e.currentTarget.scrollTop < 80 && hasMore && s) loadOlder()
            }}
          >
            <div className="v-conv v-flatconv">
              <div className="v-convbar" data-testid="conv-bar">
                {thread && <LinearLinkButton thread={thread} />}
                <span className="v-sp" />
                {files.length > 0 && (
                  <button type="button" className="v-iconbtn" data-testid="artifacts-button" aria-pressed={showArtifacts} aria-label={`Artifacts, ${files.length}`} title={showArtifacts ? 'Back to the conversation' : `Artifacts (${files.length}): every file of this conversation`} onClick={() => setShowArtifacts(!showArtifacts)}>
                    <IconGrid size={14} /> {files.length}
                  </button>
                )}
                <button type="button" className="v-iconbtn" data-testid="fold-all" aria-pressed={foldAll} aria-label={foldAll ? 'Unfold all' : 'Fold all'} title={foldAll ? 'Unfold all' : 'Fold all'} onClick={() => setFoldAll(!foldAll)}>
                  {foldAll ? <IconUnfold size={14} /> : <IconFold size={14} />}
                </button>
                {thread && (
                  <button type="button" className="v-iconbtn" data-testid="thread-more" aria-label="Conversation actions" title="Snooze, pin, mark, archive…" onClick={(e) => setMoreAnchor(e.currentTarget)}>
                    <IconMore size={14} />
                  </button>
                )}
              </div>
              {thread && <LinearBar thread={thread} phone={isPhone} />}
              {thread && <ThreadNotices thread={thread} target={null} />}
              {thread && <ThreadMoreMenu thread={thread} anchor={moreAnchor} onClose={() => setMoreAnchor(null)} onArchive={archive} onBack={nav.board} openQuestions={openQs} onShell={sess.kind !== 'shell' && sess.status !== 'ended' ? () => side.show('shell') : undefined} />}
              {showArtifacts && (
                <ArtifactsGrid
                  messages={msgs}
                  annotations={getReplyDraft(draftKey).annotations}
                  sessionName={sess.name}
                  onOpen={(a) => {
                    setShowArtifacts(false)
                    const m = msgs.find((x) => (x.attachments ?? []).some((y) => y.id === a.id))
                    if (m) onOpenAttachment(a, m)
                  }}
                />
              )}
              {!showArtifacts && hasMore && (
                <button type="button" className="v-gap" data-testid="earlier" onClick={loadOlder}>
                  <span>
                    <b>show earlier messages</b>
                  </span>
                </button>
              )}
              {s && msgs.length === 0 && <div className="v-empty">No messages yet. Say something below: the agent decides whether it is a task.</div>}
              {!showArtifacts &&
                shown.map((m, i) => {
                  const d = new Date(m.created_at).toDateString()
                  const out = []
                  if (d !== day) {
                    day = d
                    run = ''
                    prev = null
                    out.push(
                      <div key={'d' + m.id} className="v-divider v-daydiv" data-testid="day-divider">
                        <span>{dayLabel(m.created_at)}</span>
                      </div>,
                    )
                  }
                  // The task lines and Linear events since the message before (after the date: they are of that day).
                  const evs = out.length
                  for (const ev of linearEv.before.get(m.id) ?? []) out.push(<LinearEventItem key={'l' + ev.id} ev={ev} identifier={thread?.linear?.identifier ?? ''} />)
                  for (const ev of taskEv.before.get(m.id) ?? []) out.push(<StreamTaskEventLine key={'te' + ev.id} ev={ev} />)
                  if (out.length > evs) prev = null
                  const sg = m.segment?.id ?? ''
                  if (sg !== seg) {
                    seg = sg
                    run = ''
                    prev = null
                    if (m.segment) {
                      out.push(
                        <div key={'s' + m.id} className="v-divider" data-testid="segment-divider">
                          — {short((m.segment.subject || 'earlier conversation').split('\n')[0]!, 70)} —
                        </div>,
                      )
                    }
                  }
                  if (m.id === firstNew && !foldAll) {
                    prev = null
                    out.push(
                      <div key={'n' + m.id} className="v-new" data-new-divider data-testid="new-divider">
                        New
                      </div>,
                    )
                  }
                  // A message in the same task as the one before dims its badge; a message in no task ends the
                  // run (commands and minbox's own notes, such as a goal's continue or an idle nudge, do not).
                  const note = m.kind === 'command' || m.kind === 'run_result' || m.kind === 'idle_nudge' || m.kind === ('continue' as string)
                  const mt = note ? undefined : msgTask(m)
                  const repeat = !!mt && mt.task_id === run
                  if (!note) run = mt?.task_id ?? ''
                  const at = new Date(m.created_at).getTime()
                  const group = !note && !!prev && !!mt && prev.author === m.author && prev.task === mt.task_id && at - prev.at < GROUP_MS && !m.pending && !m.failed
                  prev = note || !mt ? null : { author: m.author, task: mt.task_id, at }
                  if (foldAll && i < shown.length - 1) out.push(<CompactRow key={m.id} m={m} name={sess.name} onClick={() => setFoldAll(false)} />)
                  else {
                    const flat = { group, chip: !repeat, thumbs: m.author === 'agent' ? thumbsAfter(i) : 0, done: m.author === 'agent' && doneTask(m) }
                    out.push(<MessageView key={m.id} m={m} tasks={tasks} provisional={provisional(m, i)} onRetry={m.failed ? () => retry(m) : undefined} repeat={repeat} latest={m === lastUser} showAgent={false} questionNear={nearQ.has(m.id)} unread={m.author === 'agent' && !m.read_at} highlight={highlight === m.id} onOpenAttachment={onOpenAttachment} onChanged={reload} onUnread={markUnread} flat={flat} />)
                  }
                  if (m === lastUser && !m.pending) {
                    prev = null
                    out.push(
                      <div key={'dl' + m.id} className="v-delivery">
                        <DeliveryLine m={m} session={sess} draftKey={draftKey} compact />
                      </div>,
                    )
                  }
                  for (const f of (thread?.forks ?? []).filter((f) => f.from_message_id === m.id)) {
                    prev = null
                    out.push(<ForkMarker key={'f' + f.thread_id} f={f} />)
                  }
                  return <Fragment key={m.id}>{out}</Fragment>
                })}
              {!showArtifacts && linearEv.tail.map((ev) => <LinearEventItem key={'l' + ev.id} ev={ev} identifier={thread?.linear?.identifier ?? ''} />)}
              {!showArtifacts && taskEv.tail.map((ev) => <StreamTaskEventLine key={'te' + ev.id} ev={ev} />)}
            </div>
          </div>
        </div>
        <RequestTray sessionId={id} reqs={s?.requests ?? []} phone={isPhone} />
        <Composer
          toId={id}
          toOptions={[sess]}
          about={[]}
          tasks={tasks}
          draftKey={draftKey}
          placeholder={`Message ${sess.name}…${keyHint('reply')}`}
          onSend={send}
          messages={msgs}
          annotationKeys={[...new Set(msgs.map((m) => m.thread_id))]}
          helpThread={s?.stream_thread_id || undefined}
        />
        <QuoteBubble box={scroller} />
        </>
        )}
      </div>
      <AgentSidePanes
        sess={sess}
        side={side}
        sheet={sheet}
        closeLabel={`Back to ${sess.name}`}
        closeTitle="Back to the stream"
        threadId={s?.stream_thread_id}
        draftKey={draftKey}
        tasksList={<AgentTaskList tasks={tasks} sessionId={id} selected={detail} onSelect={(k) => (side.only('tasks'), navigate({ k, m: null, tab: 'inbox' }, { push: true }))} />}
      />
    </>
  )
}
