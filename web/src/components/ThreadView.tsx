import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, type Annotation, type Answer, type Attachment, type ForkChild, type Message, type Question, type Session, type Thread } from '../api'
import { ALL_THREADS, useApp } from '../lib/app'
import { clearReplyDraft, updateReplyDraft, useReplyDraft } from '../lib/drafts'
import { hm, plural, shortTime, span } from '../lib/format'
import { useHotkeys } from '../lib/hotkeys'
import { agentKindLabel } from '../lib/agents'
import { proseOf, splitQuestions } from '../lib/markdown'
import { opensBeside, steppable, threadArtifacts } from '../lib/attachments'
import { SketchButton } from './Sketch'
import { ComposeFileTiles, clearFiles, fileInputHandlers, pastedText, uploadIds, useComposeFiles } from '../lib/uploads'
import { AttachmentTiles, ArtifactsGrid } from './AttachmentTiles'
import { MessageBody } from './MessageBody'
import { IconAgentKind, IconArchive, IconArrowDown, IconBack, IconCheck, IconChevronRight, IconClaude, IconClose, IconComment, IconExpand, IconFiles, IconFold, IconFork, IconGrid, IconMore, IconPaperclip, IconPlus, IconReply, IconSend, IconShell, IconSketch, IconTasks, IconTerminal, IconThumb, IconUnfold } from './icons'
import { ActionItems, QuestionCard, SOFT_CLOSED, answerIsEmpty } from './QuestionCard'
import { DELIVERY } from './ThreadList'
import { ForkDialog } from './ForkDialog'
import { ThreadMoreMenu } from './ThreadMenu'
import { ContextMenu, useContextMenu } from './ContextMenu'
import { NewThreadDialog } from './NewThreadDialog'
import { useLongPress } from '../lib/useLongPress'
import { LinearBar, LinearEventItem, groupLinearEvents } from './LinearBar'
import { LinearLinkButton } from './LinearLink'
import { CommandMessage, commandOf } from './CommandMessage'
import { answerRevealAsk, flashMessage, useRevealAsk } from '../lib/revealMessage'
import { ModConnection } from './ModConnection'
import { parseTaskMessage, stripTaskContext } from '../lib/taskContext'
import { focusTasksReply, setThreadTasksOverlay, useThreadTasksOverlay } from './Topics'
import { setFilesOverlay, useFilesOverlay } from './Files'
import { useMentions } from './Mentions'
import { ReplyHelpPanel, useReplyHelp, withReplyHelp } from './ReplyHelp'
import { Button, IconButton, Kbd, MenuItem, Popover, ThreadStatusBadge, cx, type MenuAt } from './ui'

type Props = {
  session: Session
  threadId: string
  /** The session's threads in list order, for J/K. */
  siblings: Thread[] | null
  onBack: () => void
  /** Tablet: shows the Terminal button in the header (opens [thread | terminal]). */
  onTerminal?: () => void
  /** Desktop: the terminal pane is a toggle, not a navigation; says whether it is shown. */
  terminalShown?: boolean
  phone?: boolean
}

/**
 * Header button for the agent's terminal: tablet opens [thread | terminal]; desktop (shown given) toggles
 * the pane. It shows the session's agent (Claude Code, OpenCode, Pi), apart from the shell button (>_).
 */
export function TerminalButton({ session, onClick, shown }: { session: Session; onClick: () => void; shown?: boolean }) {
  const agent = agentKindLabel(session.agent)
  if (shown === undefined)
    return (
      <IconButton
        data-testid="tablet-terminal"
        data-agent={session.agent || 'claude'}
        aria-label={`Open ${session.name}'s ${agent} terminal`}
        title={`${agent} terminal: show it next to this thread`}
        onClick={onClick}
      >
        <IconAgentKind kind={session.agent} size={15} />
      </IconButton>
    )
  return (
    <IconButton
      data-testid="terminal-toggle"
      data-agent={session.agent || 'claude'}
      aria-label={shown ? `Hide ${agent} terminal` : `Show ${agent} terminal`}
      title={shown ? `Hide the ${agent} terminal` : `Show the ${agent} terminal`}
      aria-pressed={shown}
      onClick={onClick}
      className={shown ? 'bg-raised! text-wait! hover:text-wait!' : undefined}
    >
      <IconAgentKind kind={session.agent} size={15} />
    </IconButton>
  )
}

/** Whether a session can have a companion shell: an agent session that is not ended (a shell session is its own shell). */
export const canOpenShell = (s: Session) => s.kind !== 'shell' && s.status !== 'ended'

/**
 * Header button for the session's companion shell: shows and hides it (desktop: the far-right pane;
 * tablet: the full-screen overlay), with or without the agent terminal open. Same toggle as Ctrl+`.
 */
export function ShellButton({ session }: { session: Session }) {
  const { layout, setLayout } = useApp()
  if (!canOpenShell(session)) return null
  const open = layout.shellPane
  return (
    <IconButton
      data-testid="shell-toggle"
      aria-label={open ? 'Hide shell' : 'Open shell'}
      title={open ? 'Hide the shell (Ctrl+`)' : 'Open shell: a shell in this agent\'s folder (Ctrl+`)'}
      aria-pressed={open}
      onClick={() => setLayout({ shellPane: !open })}
      className={open ? 'bg-raised! text-wait! hover:text-wait!' : undefined}
    >
      <IconShell size={16} />
    </IconButton>
  )
}

/**
 * Header button for the open thread's Tasks: desktop shows and hides the pane beside the thread
 * (layout.tasksPane, stored); a tablet opens them full screen.
 */
export function TasksButton() {
  const { layout, setLayout, isTablet } = useApp()
  const overlay = useThreadTasksOverlay()
  const open = isTablet ? overlay : layout.tasksPane
  return (
    <IconButton
      data-testid="tasks-toggle"
      aria-label={open ? 'Hide tasks' : 'Show tasks'}
      title={open ? 'Hide tasks' : "Show tasks: what this thread is working on"}
      aria-pressed={open}
      onClick={() => (isTablet ? setThreadTasksOverlay(!overlay) : setLayout({ tasksPane: !open }))}
      className={open ? 'bg-raised! text-wait! hover:text-wait!' : undefined}
    >
      <IconTasks size={16} />
    </IconButton>
  )
}

/** Shows and hides the Files pane (desktop: beside the thread, stored; tablet and phone: full screen). Same as ⇧F and ⌘K. */
export function useFilesToggle(): [boolean, () => void] {
  const { layout, setLayout, isTablet, isPhone } = useApp()
  const overlay = useFilesOverlay()
  const full = isTablet || isPhone
  const open = full ? overlay : layout.filesPane
  return [open, () => (full ? setFilesOverlay(!overlay) : setLayout({ filesPane: !open }))]
}

/** Header button for the Files pane: the session's folder as a tree (⇧F). */
export function FilesButton() {
  const [open, toggle] = useFilesToggle()
  return (
    <IconButton
      data-testid="files-toggle"
      aria-label={open ? 'Hide files' : 'Show files'}
      title={open ? 'Hide files (⇧F)' : "Show files: this agent's folder (⇧F)"}
      aria-pressed={open}
      onClick={toggle}
      className={open ? 'bg-raised! text-wait! hover:text-wait!' : undefined}
    >
      <IconFiles size={16} />
    </IconButton>
  )
}

export function useThread(threadId: string | null): [Thread | null, () => void] {
  const { threadVersion, error } = useApp()
  const [thread, setThread] = useState<Thread | null>(null)
  const v = threadId ? (threadVersion[threadId] ?? 0) + (threadVersion[ALL_THREADS] ?? 0) : 0
  const load = useCallback(() => {
    if (!threadId) return
    api
      .thread(threadId)
      .then(setThread)
      .catch((e) => {
        if ((e as { status?: number }).status === 404) setThread(null)
        else error(e)
      })
  }, [threadId, error])
  useEffect(() => {
    load()
  }, [load, v])
  useEffect(() => setThread(null), [threadId])
  return [thread, load]
}

/** Whether a question no longer takes answers. A question of an earlier message, or one Claude Code
 * re-asked, still does: only marking the thread read or archiving it closes one for good. */
function hardClosed(m: Message, key: string): boolean {
  const r = m.closed?.[key]
  return !!r && !SOFT_CLOSED.has(r)
}

/** The answers picked (not yet sent) for a message's questions that still take them. */
function pickedAnswers(m: Message, picks: Record<string, Answer> | undefined): Answer[] {
  const open = openKeys(m)
  return (m.questions ?? []).filter((q) => open.has(q.key)).map((q) => picks?.[q.key]).filter((a): a is Answer => !!a && !answerIsEmpty(a))
}

/** The questions of a message that still take answers (by key). */
function openKeysOf(m: Message | null): Set<string> {
  return m ? openKeys(m) : new Set()
}

function openKeys(m: Message): Set<string> {
  const out = new Set<string>()
  for (const q of m.questions ?? []) {
    if (hardClosed(m, q.key)) continue
    const a = m.answer_state?.[q.key]
    if (a && !answerIsEmpty(a)) continue
    out.add(q.key)
  }
  return out
}

export function ThreadView({ session, threadId, siblings, onBack, onTerminal, terminalShown, phone }: Props) {
  const { navigate, route, toast, error, sessions, setLayout } = useApp()
  const [thread] = useThread(threadId)
  const draft = useReplyDraft(threadId)
  const scrollRef = useRef<HTMLDivElement>(null)
  const replyRef = useRef<HTMLTextAreaElement>(null)
  const [expanded, setExpanded] = useState(false)
  // Expanding the folded history puts the older messages ABOVE what the person is reading. Keep that
  // content where it is on screen: remember where the first open message sits before the change and,
  // after the render, scroll by however far it moved. (The scroll height alone would not do: it is
  // floored at the viewport height when the folded thread was short.) Browser scroll anchoring is
  // switched off for that frame so the two do not both correct; it comes back after, so late-loading
  // images above are held.
  const keep = useRef<{ node: Element; top: number } | null>(null)
  const expandEarlier = () => {
    const el = scrollRef.current
    const node = el?.querySelector('[data-testid="message"]:not(button)')
    if (el && node) {
      keep.current = { node, top: node.getBoundingClientRect().top }
      pinned.current = nearBottom(el) // re-read: a stale 'at the bottom' would drag the view down after the render
      el.style.overflowAnchor = 'none'
    }
    setExpanded(true)
  }
  useLayoutEffect(() => {
    const k = keep.current
    const el = scrollRef.current
    if (!k || !el || !expanded) return
    keep.current = null
    if (k.node.isConnected) el.scrollTop += k.node.getBoundingClientRect().top - k.top
    requestAnimationFrame(() => requestAnimationFrame(() => (el.style.overflowAnchor = '')))
  }, [expanded])
  const [foldAll, setFoldAll] = useState(false)
  const [forkMsg, setForkMsg] = useState<Message | null>(null)
  const [firstNew, setFirstNew] = useState<string | null | undefined>(undefined)
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null)
  const [showArtifacts, setShowArtifacts] = useState(false)
  const [fullReply, setFullReply] = useState(false) // the reply box takes the pane's whole height
  // The header block (title, status, Linear) scrolls away with the messages; once it is out of view
  // a compact copy of it is pinned to the top of the scroll area (the thread-sticky bar below).
  const [headEl, setHeadEl] = useState<HTMLElement | null>(null)
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const root = scrollRef.current
    if (!headEl || !root || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setStuck(!!e && !e.isIntersecting), { root, threshold: 0 })
    io.observe(headEl)
    return () => io.disconnect()
  }, [headEl])

  const messages = thread?.messages ?? []

  // New messages below the fold: a pill to jump down. A view that was at the bottom follows new
  // messages; one scrolled up stays put and the pill says something came in. Whether it was at the
  // bottom is read on every scroll: by the time a message renders, the page is already taller.
  const [unseen, setUnseen] = useState(0)
  const seenCount = useRef<number | null>(null)
  const pinned = useRef(true)
  const nearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 80
  const toBottom = () => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  // Following new content jumps (no smooth scroll): an animation would be aimed at a bottom that moves
  // while the reply area changes height, and its scroll events would read as "not at the bottom".
  const follow = () => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    requestAnimationFrame(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight
    })
  }
  // A layout effect: decided before the browser can fire a scroll event for the new layout (which
  // would read as "not at the bottom" and unpin the view).
  useLayoutEffect(() => {
    if (!thread) return
    const n = messages.length
    const prev = seenCount.current
    seenCount.current = n
    const el = scrollRef.current
    if (!el) return
    if (prev === null) {
      pinned.current = nearBottom(el)
      return
    }
    if (n <= prev) return
    const added = messages.slice(prev)
    if (pinned.current || added.every((m) => m.author === 'user')) {
      pinned.current = true
      follow()
    } else setUnseen((u) => u + added.filter((m) => m.author === 'agent').length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread, messages.length])

  // The working indicator appearing grows the list: a view at the bottom stays at the bottom.
  const working = thread?.status === 'working'
  useEffect(() => {
    if (working && pinned.current) follow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [working])

  // The reply area growing (the reply questions appearing, a taller draft) shrinks the list: a view
  // at the bottom stays at the bottom.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let h = el.clientHeight
    const ro = new ResizeObserver(() => {
      // At the bottom with the old height counts too: the scroll event of this same frame may
      // already have read the new, shorter view as "scrolled up".
      const wasAtBottom = pinned.current || el.scrollHeight - el.scrollTop - h < 80
      const shrunk = el.clientHeight < h
      h = el.clientHeight
      if (shrunk && wasAtBottom) {
        pinned.current = true
        el.scrollTop = el.scrollHeight
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [thread?.id])

  // Select text in the messages: a bubble offers Reply, which quotes it into the reply box.
  const [quote, setQuote] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const evaluate = () => {
      const sel = window.getSelection()
      const text = selectedQuote(scrollRef.current)
      if (!sel || !text) return setQuote(null)
      const range = sel.getRangeAt(0)
      const rects = range.getClientRects()
      const r = rects.length ? rects[rects.length - 1]! : range.getBoundingClientRect()
      const zoom = parseFloat((document.getElementById('root') as HTMLElement).style.zoom || '1')
      const first = rects.length ? rects[0]! : r
      const vw = window.innerWidth / zoom
      // On touch the OS toolbar (copy / look up / share) sits above the selection, so go under it,
      // clear of the end drag handle; fall back to above (past the toolbar) at the bottom edge.
      const touch = window.matchMedia('(pointer: coarse)').matches
      const vh = window.innerHeight / zoom
      const below = touch ? r.bottom / zoom + 30 + 32 + 8 <= vh : first.top / zoom < 48 // no room above: under the selection instead
      setQuote({
        text,
        x: Math.min(Math.max(r.right / zoom, 100), vw - 8), // the bubble's right edge sits at the selection's end
        y: below ? r.bottom / zoom + (touch ? 30 : 6) : first.top / zoom - (touch ? 44 : 6),
        below,
      })
    }
    const on = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(evaluate, 150)
    }
    document.addEventListener('selectionchange', on)
    return () => {
      document.removeEventListener('selectionchange', on)
      if (timer) clearTimeout(timer)
    }
  }, [])
  const quoteIntoReply = (text = quote?.text) => {
    if (!text) return
    const block = text.split('\n').map((l) => (l.trim() ? `> ${l}` : '>')).join('\n')
    updateReplyDraft(threadId, (d) => ({ ...d, words: d.words.trim() ? `${d.words.replace(/\s+$/, '')}\n\n${block}\n\n` : `${block}\n\n` }))
    window.getSelection()?.removeAllRanges()
    setQuote(null)
    // After the draft re-renders the box: focus it with the caret at the end, for the instruction.
    requestAnimationFrame(() => {
      const el = replyRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
      el.scrollTop = el.scrollHeight
    })
  }

  // Remember where "new since you looked" before marking the thread read.
  useEffect(() => {
    if (!thread || firstNew !== undefined) return
    const m = thread.messages?.find((x) => x.author === 'agent' && !x.read_at)
    setFirstNew(m?.id ?? null)
  }, [thread, firstNew])

  // Opening the thread means the person looked at it.
  useEffect(() => {
    if (!thread || thread.unread === 0) return
    const mark = () => {
      if (document.visibilityState === 'visible') api.markSeen(threadId).catch(() => {})
    }
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => document.removeEventListener('visibilitychange', mark)
  }, [thread, threadId])

  // "Show this message" (revealMessage, e.g. from the Tasks pane): unfold whatever hides it, then,
  // once it is rendered, scroll it to the middle and flash it.
  const revealAsk = useRevealAsk(threadId)
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null)
  useEffect(() => {
    if (!revealAsk || !thread) return
    answerRevealAsk(revealAsk.n)
    const list = thread.messages ?? []
    const idx = list.findIndex((m) => m.id === revealAsk.messageId)
    if (idx < 0) return
    // The fold as it will be once "new since you looked" is known (it is decided on this same load).
    const firstUnread = firstNew !== undefined ? firstNew : (list.find((x) => x.author === 'agent' && !x.read_at)?.id ?? null)
    const newI = firstUnread ? list.findIndex((m) => m.id === firstUnread) : -1
    if (idx < foldAnchor(list.length, newI, foldAll, expanded)) {
      keep.current = null
      setFoldAll(false)
      setExpanded(true)
    }
    setShowArtifacts(false)
    setFullReply(false)
    setReveal({ id: revealAsk.messageId, n: revealAsk.n })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealAsk, thread])
  useEffect(() => {
    if (!reveal) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const tick = () => {
      const box = scrollRef.current
      const el = box?.querySelector<HTMLElement>(`[data-testid="message"][data-message-id="${CSS.escape(reveal.id)}"]`)
      if (!box || !el) {
        if (++tries < 50) timer = setTimeout(tick, 100)
        return
      }
      // A frame later: the expanded history and late layout (code, diagrams) settle first.
      requestAnimationFrame(() => {
        el.scrollIntoView({ block: el.offsetHeight > box.clientHeight ? 'start' : 'center' })
        pinned.current = nearBottom(box)
        flashMessage(el)
      })
    }
    tick()
    return () => {
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal])

  const lastAgentIdx = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.author === 'agent') return i
    return -1
  }, [messages])
  const target = lastAgentIdx >= 0 ? messages[lastAgentIdx]! : null
  const open = target ? openKeys(target) : new Set<string>()
  const openQs = (target?.questions ?? []).filter((q) => open.has(q.key))
  const picks = target ? (draft.picks[target.id] ?? {}) : {}
  const answers: Answer[] = openQs.map((q) => picks[q.key]).filter((a): a is Answer => !!a && !answerIsEmpty(a))
  const stayOpen = openQs.length - answers.length
  // Picks on questions of earlier messages: sent with the reply, each as its own answer message.
  const earlier: EarlierAnswers[] = messages
    .filter((m) => m.author === 'agent' && m !== target && draft.picks[m.id])
    .map((m) => ({ message: m, answers: pickedAnswers(m, draft.picks[m.id]) }))
    .filter((e) => e.answers.length > 0)
  const attachments = threadArtifacts(messages)
  const stepFiles = steppable(messages)
  const newestId = stepFiles.length ? stepFiles[stepFiles.length - 1]!.id : null

  const setPick = (m: Message, a: Answer) =>
    updateReplyDraft(threadId, (d) => ({
      ...d,
      picks: { ...d.picks, [m.id]: { ...(d.picks[m.id] ?? {}), [a.key]: a } },
      pickedAt: { ...d.pickedAt, [a.key]: Date.now() },
    }))

  // ---- actions ----
  const markRead = () => {
    api
      .markRead(threadId)
      .then(() => {
        toast('Marked read · Moves to Quiet', { action: 'Move back', undo: true, onAction: () => api.unmarkRead(threadId).catch(error) })
        onBack()
      })
      .catch(error)
  }
  const archive = () => {
    if (!thread) return
    api
      .archiveThread(threadId)
      .then(() => {
        toast(`Archived · "${thread.subject}"`, { action: 'Undo', undo: true, onAction: () => api.unarchiveThread(threadId).catch(error) })
        onBack()
      })
      .catch(error)
  }
  const openAttachment = (a: Attachment) => {
    if (a.kind === 'review') navigate({ view: 'review', r: a.id }, { push: true })
    else if (!opensBeside(a)) window.open(api.attachmentDownloadUrl(a.id), '_blank')
    else navigate({ f: a.id, tab: 'inbox' })
  }
  const step = (d: 1 | -1) => {
    const list = siblings ?? []
    const i = list.findIndex((t) => t.id === threadId)
    const next = list[i + d]
    if (next) navigate({ s: next.session_id, t: next.id, f: null })
  }
  const scrollTo = (sel: string) => scrollRef.current?.querySelector(sel)?.scrollIntoView({ block: 'center', behavior: 'smooth' })

  const [, toggleFiles] = useFilesToggle()
  useHotkeys(
    {
      // With text selected in a message (the Reply bubble shown), R quotes it, as the bubble does.
      // The selection is read now, not from the bubble's state: that follows the selection only
      // after a pause (a double-click and a quick R beat it), and the keyboard may still be in the
      // Tasks pane. Otherwise R in the Tasks pane is the open task's box (focusTasksReply); else
      // the thread's message box.
      r: () => {
        const text = quote?.text || selectedQuote(scrollRef.current, true)
        if (text) return quoteIntoReply(text)
        if (focusTasksReply()) return
        replyRef.current?.focus()
      },
      e: markRead,
      'shift+e': archive,
      'shift+f': toggleFiles,
      j: () => step(1),
      k: () => step(-1),
      n: () => scrollTo('[data-new-divider]'),
      q: () => {
        setExpanded(true)
        setTimeout(() => scrollTo('[data-question-key][data-state="Open"], [data-question-key][data-state="Draft"]'), 30)
      },
      ']': () => {
        const a = stepFiles[0]
        if (a) openAttachment(a)
      },
      '[': () => {
        const a = stepFiles[stepFiles.length - 1]
        if (a) openAttachment(a)
      },
      o: () => {
        const a = stepFiles[stepFiles.length - 1]
        if (a) openAttachment(a)
      },
      f: () => {
        const a = stepFiles[stepFiles.length - 1]
        if (a) openAttachment(a)
      },
      escape: () => {
        if (route.f) navigate({ f: null })
        else onBack()
      },
    },
    !phone,
  )

  if (!thread) {
    return (
      <div className="flex h-full flex-col" data-testid="thread-view">
        {!phone && <ThreadHeaderBar session={session} onBack={onBack} others={unreadElsewhere(siblings, threadId)} />}
        <div className="p-6 text-[13px] text-subtle">Loading…</div>
      </div>
    )
  }

  // Folding: earlier messages collapse into one row; the newest stay open.
  const n = messages.length
  const newIdx = firstNew ? messages.findIndex((m) => m.id === firstNew) : -1
  const anchor = foldAnchor(n, newIdx, foldAll, expanded)
  const folded = messages.slice(0, Math.max(0, anchor - 1))
  const compactOne = anchor >= 1 ? messages[anchor - 1] : null
  const shown = messages.slice(anchor)
  const linearEv = groupLinearEvents(shown, thread.linear_events)
  const lastUser = [...messages].reverse().find((m) => m.author === 'user' && m.kind !== 'note' && m.kind !== 'command')
  const newCount = newIdx >= 0 ? messages.slice(newIdx).filter((m) => m.author === 'agent').length : 0

  return (
    <div className="flex h-full flex-col" data-testid="thread-view" data-thread-id={thread.id}>
      {!phone && (
        <ThreadHeaderBar session={session} onBack={onBack} others={unreadElsewhere(siblings, threadId)}>
          {onTerminal && <TerminalButton session={session} onClick={onTerminal} shown={terminalShown} />}
          <ShellButton session={session} />
          <TasksButton />
          <FilesButton />
          <IconButton data-testid="mark-read" aria-label="Mark read" title="Mark read (E)" onClick={markRead}>
            <IconCheck size={16} />
          </IconButton>
          {attachments.length > 0 && (
            <IconButton
              data-testid="artifacts-button"
              aria-label={`Artifacts, ${attachments.length}`}
              aria-pressed={showArtifacts}
              title={showArtifacts ? 'Back to the thread' : `Artifacts (${attachments.length}): every file, image and guided review in this thread`}
              onClick={() => setShowArtifacts((v) => !v)}
              className={showArtifacts ? 'bg-raised! text-fg!' : undefined}
            >
              <IconGrid size={16} />
            </IconButton>
          )}
          <IconButton aria-label={foldAll ? 'Unfold all' : 'Fold all'} title={foldAll ? 'Unfold all' : 'Fold all'} data-testid="fold-all" onClick={() => {
            setFoldAll((v) => !v)
            setExpanded(false)
          }}>
            {foldAll ? <IconUnfold size={16} /> : <IconFold size={16} />}
          </IconButton>
          <IconButton aria-label="More" data-testid="thread-more" onClick={(e) => setMoreAnchor(e.currentTarget)}>
            <IconMore size={16} />
          </IconButton>
        </ThreadHeaderBar>
      )}
      <ThreadMoreMenu thread={thread} anchor={moreAnchor} onClose={() => setMoreAnchor(null)} onArchive={archive} onBack={onBack} openQuestions={openQs.length} onShell={canOpenShell(session) ? () => setLayout({ shellPane: true }) : undefined} />

      <div className={cx('relative flex min-h-0 flex-1 flex-col', fullReply && 'hidden')}>
      {unseen > 0 && (
        <button
          type="button"
          data-testid="new-message-pill"
          onClick={() => {
            toBottom()
            setUnseen(0)
          }}
          className="absolute bottom-3 left-1/2 z-[2] flex h-8 -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border-0 bg-accent px-3.5 text-[12.5px] font-semibold text-onaccent shadow-pop"
        >
          <IconArrowDown size={14} /> {unseen === 1 ? 'New message' : `${unseen} new messages`}
        </button>
      )}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          pinned.current = nearBottom(e.currentTarget)
          if (pinned.current && unseen > 0) setUnseen(0)
        }}
        className={cx('flex min-h-0 flex-1 scroll-pt-14 flex-col gap-3 overflow-y-auto', phone ? 'px-3.5 pb-4 pt-3.5' : 'px-[18px] py-3.5')}
      >
        {/* Zero-height anchor pinned to the top: the compact bar hangs off it, so showing or hiding the
            bar never moves the messages. */}
        <div data-testid="thread-sticky" data-stuck={stuck || undefined} className={cx('sticky -top-3.5 z-[3] -mb-3 h-0 shrink-0', phone ? '-mx-3.5' : '-mx-[18px]')}>
          <div
            aria-hidden={!stuck}
            className={cx(
              'absolute inset-x-0 top-0 flex items-center gap-2 border-b border-line bg-surface shadow-[0_6px_8px_-6px_rgba(0,0,0,0.35)] transition-opacity duration-100',
              phone ? 'h-12 px-3.5' : 'h-11 px-[18px]',
              !stuck && 'invisible opacity-0',
            )}
          >
            {!phone && <ThreadStatusBadge status={thread.status} testid="thread-sticky-status" />}
            <span data-testid="thread-sticky-subject" title={thread.subject} className="min-w-0 flex-1 truncate text-[14px] font-semibold">
              {thread.subject}
            </span>
            <LinearBar thread={thread} compact />
          </div>
        </div>
        <div ref={setHeadEl} className="flex flex-col gap-3">
        {!phone && (
          <div className="flex flex-col gap-1.5">
            <h2 data-testid="thread-subject" className="m-0 break-words text-[19px] font-[650] leading-[1.35]">
              {thread.subject}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-subtle">
              <ThreadStatusBadge status={thread.status} />
              <ThreadName thread={thread} />
              <LinearLinkButton thread={thread} />
              <span data-testid="thread-meta">
                {plural(thread.message_count ?? n, 'message')} · {span(thread.created_at, thread.updated_at)}
              </span>
              {newCount > 0 && <span className="font-semibold text-wait">· {newCount} new since you looked</span>}
            </div>
          </div>
        )}
        {phone && <span data-testid="thread-subject" className="sr-only">{thread.subject}</span>}
        {thread.forked_from && <ForkBreadcrumb from={thread.forked_from} />}
        <LinearBar thread={thread} phone={phone} />
        </div>
        {thread.forked_from?.handoff && !showArtifacts && <HandoffCard from={thread.forked_from} />}

        <ThreadNotices thread={thread} target={target} />

        {showArtifacts && (
          <ArtifactsGrid
            messages={messages}
            annotations={draft.annotations}
            sessionName={session.name}
            onOpen={(a) => {
              setShowArtifacts(false)
              openAttachment(a)
            }}
          />
        )}
        {!showArtifacts && folded.length > 0 && (
          <button
            type="button"
            data-testid="earlier"
            onClick={expandEarlier}
            className="flex items-center gap-2.5 rounded-[9px] border border-line bg-carddim px-3 py-[9px] text-left text-[12.5px] text-muted hover:border-line2"
          >
            <span className="font-semibold text-fg2">{plural(folded.length, 'earlier message')}</span>
            <span className="flex-1" />
            <span>{foldedSummary(folded)}</span>
          </button>
        )}
        {!showArtifacts && compactOne && <CompactMessage m={compactOne} onClick={expandEarlier} />}

        {!showArtifacts && shown.map((m) => (
          <div key={m.id} className="contents">
            {(linearEv.before.get(m.id) ?? []).map((ev) => (
              <LinearEventItem key={ev.id} ev={ev} identifier={thread.linear?.identifier ?? ''} />
            ))}
            {m.id === firstNew && !foldAll && (
              <div data-new-divider className="flex items-center gap-2.5 text-[11px] font-bold uppercase tracking-[0.06em] text-wait">
                <span>New</span>
                <span className="h-px flex-1 bg-wait/35" />
              </div>
            )}
            {m.author === 'agent' ? (
              <AgentMessage
                m={m}
                session={session}
                thread={thread}
                picks={draft.picks[m.id] ?? {}}
                pickedAt={draft.pickedAt}
                onPick={(a) => setPick(m, a)}
                annotations={draft.annotations}
                onOpen={openAttachment}
                onReply={() => replyRef.current?.focus()}
                onFork={() => setForkMsg(m)}
                phone={phone}
                openId={route.f}
                newestId={newestId}
              />
            ) : (
              <UserMessage
                m={m}
                session={session}
                questionsOf={(id) => messages.find((x) => x.id === id)?.questions ?? []}
                phone={phone}
                onOpen={openAttachment}
                onFork={() => setForkMsg(m)}
                openId={route.f}
                newestId={newestId}
                revealed={reveal?.id === m.id ? reveal.n : undefined}
              />
            )}
            {m === lastUser && <DeliveryLine m={m} session={session} />}
            {(thread.forks ?? []).filter((f) => f.from_message_id === m.id).map((f) => (
              <ForkMarker key={f.thread_id} f={f} />
            ))}
          </div>
        ))}
        {!showArtifacts && linearEv.tail.map((ev) => <LinearEventItem key={ev.id} ev={ev} identifier={thread.linear?.identifier ?? ''} />)}
        {!showArtifacts && thread.status === 'working' && (
          <div data-testid="thread-working" role="status" className="flex items-center gap-2 px-1 text-[12.5px] text-subtle">
            <span className="working-dots" aria-hidden="true"><i /><i /><i /></span>
            <span>Working…</span>
          </div>
        )}
      </div>
      </div>

      {quote && (
        <button
          type="button"
          data-testid="quote-reply"
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => e.preventDefault()} // a tap must not clear the selection before the click
          onClick={() => quoteIntoReply()}
          title={phone ? undefined : 'Reply (R)'}
          style={{ left: quote.x, top: quote.y, transform: quote.below ? 'translateX(-100%)' : 'translate(-100%, -100%)' }}
          className="fixed z-[30] flex h-8 items-center gap-1.5 rounded-lg border border-linestrong bg-overlay px-3 text-[12.5px] font-semibold text-fg shadow-pop hover:bg-raised"
        >
          <IconReply size={14} /> Reply
          {!phone && <Kbd className="ml-0.5 font-normal">R</Kbd>}
        </button>
      )}

      {forkMsg && <ForkDialog thread={thread} message={forkMsg} seq={messages.findIndex((x) => x.id === forkMsg.id) + 1} onClose={() => setForkMsg(null)} />}

      <ReplyBox
        session={session}
        thread={thread}
        target={target}
        answers={answers}
        earlier={earlier}
        openCount={openQs.length}
        stayOpen={stayOpen}
        replyRef={replyRef}
        phone={phone}
        full={fullReply}
        onToggleFull={() => setFullReply((v) => !v)}
        sessions={sessions ?? []}
      />
    </div>
  )
}

/** The index of the first open message: the ones before it fold (the one right before it as a compact row). */
function foldAnchor(n: number, newIdx: number, foldAll: boolean, expanded: boolean): number {
  if (expanded) return 0
  return foldAll ? n - 1 : newIdx >= 0 ? newIdx : Math.max(0, n - 2)
}

function foldedSummary(ms: Message[]): string {
  const answered = ms.filter((m) => m.author === 'user' && (m.answers?.length ?? 0) > 0).length
  const lastUser = [...ms].reverse().find((m) => m.author === 'user')
  const parts: string[] = []
  if (answered) parts.push(`${answered} answered`)
  if (lastUser?.delivery) parts.push(DELIVERY[lastUser.delivery].label)
  return parts.join(' · ')
}

/** How many other threads of the session hold messages the person has not seen. */
export function unreadElsewhere(threads: Thread[] | null, openId: string | null): number {
  return (threads ?? []).filter((t) => t.id !== openId && t.unread > 0 && !t.archived_at).length
}

function ThreadHeaderBar({ session, onBack, others = 0, children }: { session: Session; onBack: () => void; others?: number; children?: React.ReactNode }) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-line px-2">
      <button
        type="button"
        data-testid="thread-back"
        onClick={onBack}
        title="Back to the list (Esc)"
        className="flex h-8 min-w-0 items-center gap-1.5 rounded-md border-0 bg-transparent pl-1 pr-2 text-[13px] text-fg2 hover:bg-raised"
      >
        <IconBack size={14} className="shrink-0 text-subtle" />
        {others > 0 && (
          <span data-testid="back-badge" title="Other threads have new messages" className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-bold text-onaccent">
            {others}
          </span>
        )}
        <span className="truncate">{session.name}</span>
      </button>
      <ModConnection session={session} />
      <span className="flex-1" />
      {children}
    </div>
  )
}

function ThreadName({ thread }: { thread: Thread }) {
  const { error } = useApp()
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(thread.name ?? '')
  if (editing)
    return (
      <input
        autoFocus
        aria-label="Thread name"
        value={v}
        onChange={(e) => setV(e.target.value.replace(/\s+/g, '-'))}
        onBlur={() => {
          setEditing(false)
          if (v !== (thread.name ?? '')) api.updateThread(thread.id, { name: v }).catch(error)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            e.stopPropagation()
            setV(thread.name ?? '')
            setEditing(false)
          }
        }}
        className="mono h-5 w-36 rounded-[5px] border border-accent bg-sunken px-1.5 text-[11px] text-fg outline-none"
      />
    )
  // No name: nothing here (the "…" menu's "Set name…" sets one).
  return thread.name ? (
    <button type="button" onClick={() => setEditing(true)} className="mono rounded-[5px] border border-linestrong bg-transparent px-1.5 text-[11px] leading-[18px] text-fg2">
      {thread.name}
    </button>
  ) : null
}

export function ThreadNotices({ thread, target }: { thread: Thread; target: Message | null }) {
  const { error } = useApp()
  const notices: React.ReactNode[] = []
  if (thread.archived_at) {
    notices.push(
      <div key="arch" data-testid="archived-notice" className="flex items-center gap-2.5 rounded-[10px] border border-line2 bg-raised px-3 py-2.5 text-[12.5px] text-fg2">
        <span className="flex-1">
          {thread.came_back ? 'Archived · Claude Code wrote after you archived it. Your reply goes to it; the thread stays archived.' : `Archived ${shortTime(thread.archived_at)}.`}
        </span>
        <Button size="sm" data-testid="thread-unarchive" onClick={() => api.unarchiveThread(thread.id).catch(error)}>
          Unarchive
        </Button>
      </div>,
    )
  }
  if (thread.snoozed_until && new Date(thread.snoozed_until).getTime() > Date.now()) {
    notices.push(
      <div key="snz" className="flex items-center gap-2.5 rounded-[10px] border border-line2 bg-raised px-3 py-2.5 text-[12.5px] text-fg2">
        <span className="flex-1">Snoozed until {new Date(thread.snoozed_until).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.</span>
        <Button size="sm" onClick={() => api.unsnoozeThread(thread.id).catch(error)}>
          Unsnooze
        </Button>
      </div>,
    )
  }
  const replaced = (target?.questions ?? []).filter((q) => q.replaces)
  if (replaced.length > 0) {
    notices.push(
      <div key="rep" role="alert" className="rounded-[10px] border border-danger/35 bg-dangerstrong/10 px-3 py-2.5 text-[12.5px] text-dangerfg">
        Claude Code replaced {replaced.length === 1 ? 'a question' : `${replaced.length} questions`} at {hm(target!.created_at)}. The old one can still be answered.
      </div>,
    )
  }
  const holds = (target?.questions ?? []).reduce((n, q) => n + (q.holds_up?.length ?? 0), 0)
  if (holds > 0 && (thread.open_questions ?? 0) > 0) {
    notices.push(
      <div key="hold" className="rounded-[10px] border border-line2 bg-raised px-3 py-2.5 text-[12.5px] text-fg2">
        Waiting on this answer · <span className="text-wait">Holds up {holds}</span>
      </div>,
    )
  }
  return <>{notices}</>
}

function CompactMessage({ m, onClick }: { m: Message; onClick: () => void }) {
  return (
    <button
      type="button"
      data-testid="message"
      data-author={m.author === 'agent' ? 'claude' : 'human'}
      onClick={onClick}
      className="flex items-center gap-2.5 rounded-[9px] border border-line bg-carddim px-3 py-[9px] text-left text-[12.5px]"
    >
      <span className="font-semibold">{m.author === 'agent' ? 'Claude Code' : 'You'}</span>
      <span className="min-w-0 flex-1 truncate text-muted">{(m.author === 'user' ? stripTaskContext(m.words || m.body) : m.body).replace(/:::[a-z-]*/g, '').replace(/\s+/g, ' ')}</span>
      <span className="text-subtle">{hm(m.created_at)}</span>
      {m.author === 'user' && m.delivery && (
        <span className={DELIVERY[m.delivery].color} data-testid="delivery-tick" data-delivery={m.delivery}>
          {DELIVERY[m.delivery].icon}
        </span>
      )}
    </button>
  )
}

function AgentMessage({
  m,
  session,
  thread,
  picks,
  pickedAt,
  onPick,
  annotations,
  onOpen,
  onReply,
  onFork,
  phone,
  openId,
  newestId,
}: {
  m: Message
  session: Session
  thread: Thread
  openId: string | null
  newestId: string | null
  picks: Record<string, Answer>
  pickedAt: Record<string, number>
  onPick: (a: Answer) => void
  annotations: Annotation[]
  onOpen: (a: Attachment) => void
  onReply: () => void
  onFork: () => void
  phone?: boolean
}) {
  const { toast, error } = useApp()
  const segments = useMemo(() => splitQuestions(m.body), [m.body])
  const questions = m.questions ?? []
  const nonAction = questions.filter((q) => q.kind !== 'action')
  const thumbs = () => {
    let cancelled = false
    toast('👍 Looks good · sending in 5 s', { action: 'Undo', undo: true, ms: 5000, onAction: () => (cancelled = true) })
    setTimeout(() => {
      if (!cancelled) api.reply(thread.id, { words: '👍 Looks good' }).catch(error)
    }, 5000)
  }
  const closedOf = (q: Question) => (hardClosed(m, q.key) ? m.closed![q.key]! : null)
  const earlierOf = (q: Question) => (hardClosed(m, q.key) ? null : (m.closed?.[q.key] ?? null))
  const menu = useContextMenu({ longPress: false })
  return (
    <article data-testid="message" data-author="claude" data-message-id={m.id} {...menu.props} className="group flex flex-col gap-2.5">
      <MessageMenu at={menu.at} onClose={menu.close} text={proseOf(m.body)} onReply={onReply} onFork={onFork} />
      <div className="flex items-start gap-2.5">
        <span aria-hidden="true" className={cx('flex shrink-0 items-center justify-center bg-[#2a2116] text-wait', phone ? 'h-6 w-6 rounded-full' : 'h-7 w-7 rounded-lg')}>
          <IconClaude size={phone ? 13 : 15} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="text-[13.5px]">
            <span className="font-[650]">{phone ? 'Claude' : 'Claude Code'}</span> {!phone && <span className="text-muted">in {session.name}</span>}
          </span>
          {!phone && <span className="text-[12px] text-subtle">to you</span>}
        </div>
        <button
          type="button"
          aria-label="Looks good"
          title="👍 Looks good"
          data-testid="thumbs-up"
          onClick={thumbs}
          className="invisible h-6 rounded-md border-0 bg-transparent px-1 text-subtle hover:text-fg group-hover:visible"
        >
          <IconThumb size={14} />
        </button>
        <button type="button" onClick={onReply} title="Reply (R)" className="border-0 bg-transparent text-[12px] text-subtle hover:text-fg">
          {hm(m.created_at)} <IconReply size={12} className="inline" />
        </button>
        <MessageForkControls onFork={onFork} phone={phone} />
      </div>
      {segments.map((seg, i) => {
        if (seg.kind === 'md')
          return <MessageBody key={i} text={seg.text} message={m} baseDir={session.cwd} onOpen={onOpen} author={`Claude Code in ${session.name}`} className={phone ? 'text-[15px]' : 'text-[13.5px]'} />
        if (seg.kind === 'actions') {
          const items = questions.slice(seg.start, seg.start + seg.count)
          return (
            <ActionItems
              key={i}
              items={items}
              answers={Object.fromEntries(items.map((q) => [q.key, m.answer_state?.[q.key]]))}
              drafts={picks}
              onDraft={onPick}
              readOnly={items.every((q) => hardClosed(m, q.key))}
            />
          )
        }
        const q = questions[seg.index]
        if (!q) return null
        const idx = nonAction.indexOf(q)
        return (
          <QuestionCard
            key={q.key}
            index={idx}
            total={nonAction.length}
            q={q}
            sent={m.answer_state?.[q.key] && !answerIsEmpty(m.answer_state[q.key]) ? m.answer_state[q.key] : undefined}
            draft={picks[q.key]}
            pickedAt={pickedAt[q.key]}
            onDraft={onPick}
            closed={closedOf(q)}
            earlier={earlierOf(q)}
            phone={phone}
          />
        )
      })}
      {(m.attachments?.length ?? 0) > 0 && <AttachmentTiles items={m.attachments!} annotations={annotations} onOpen={onOpen} openId={openId} newestId={newestId} />}
    </article>
  )
}

function UserMessage({
  m,
  session,
  questionsOf,
  phone,
  onOpen,
  onFork,
  openId,
  newestId,
  revealed,
}: {
  m: Message
  session: Session
  questionsOf: (id: string) => Question[]
  phone?: boolean
  onOpen: (a: Attachment) => void
  onFork: () => void
  openId: string | null
  newestId: string | null
  /** Set (to the ask's number) when revealMessage asked for this message: a long output opens. */
  revealed?: number
}) {
  const menu = useContextMenu({ longPress: false })
  if (m.kind === 'command') return <CommandMessage m={m} phone={phone} revealed={revealed} />
  if (m.kind === 'note') {
    return (
      <div data-testid="message" data-author="human" data-kind="note" data-message-id={m.id} className="rounded-[10px] border border-line2 bg-raised px-3 py-2.5 text-[12.5px] text-fg2">
        {m.words || m.body} <span className="text-subtle">· {m.delivery === 'delivered' ? 'Delivered' : 'Waiting'}</span>
      </div>
    )
  }
  const qs = m.answers_for ? questionsOf(m.answers_for) : []
  const words = m.words ?? (m.answers?.length ? '' : m.body)
  // Sent from a task's pane: its context folds into a chip, the person's text stays in front.
  const task = words ? parseTaskMessage(words) : null
  return (
    <article data-testid="message" data-author="human" data-message-id={m.id} {...menu.props} className="group flex flex-col gap-2 rounded-xl bg-[#1a1a1f] px-3.5 py-3 [[data-theme=light]_&]:bg-raised">
      <MessageMenu at={menu.at} onClose={menu.close} text={words} onFork={onFork} />
      <div className="flex items-center gap-2">
        <span className="text-[13.5px] font-semibold">You</span>
        <span className="text-[12.5px] text-subtle">{hm(m.created_at)}</span>
        <span className="flex-1" />
        <MessageForkControls onFork={onFork} phone={phone} />
      </div>
      {task && <TaskContextChip task={task} />}
      {(task ? task.text : words) && (
        <MessageBody text={task ? task.text : words} message={m} baseDir={session.cwd} onOpen={onOpen} author="you" className={phone ? 'text-[15px]' : 'text-[13.5px]'} />
      )}
      {(m.attachments?.length ?? 0) > 0 && <AttachmentTiles items={m.attachments!} annotations={[]} onOpen={onOpen} openId={openId} newestId={newestId} />}
      {(m.answers?.length ?? 0) > 0 && (
        <div data-testid="sent-answers" className="flex flex-col gap-[3px] border-t border-[#2a2a30] pt-2 text-[13px] text-muted">
          {(m.answers ?? []).map((a) => {
            const i = qs.findIndex((q) => q.key === a.key)
            const q = qs[i]
            return (
              <span key={a.key}>
                <span className="text-subtle">{q?.kind === 'action' ? <IconCheck size={12} className="inline" /> : `Q${i + 1}`}</span> {q?.prompt ?? a.key} → <span className="text-fg">{summarize(a)}</span>
              </span>
            )
          })}
        </div>
      )}
      {(m.annotations?.length ?? 0) > 0 && <div className="text-[12.5px] text-muted"><IconComment size={12} /> {plural(m.annotations!.length, 'annotation')}</div>}
    </article>
  )
}

/**
 * The task a message from a task's pane is about: "Task: <title>", its quoted context (what the
 * agent got with it) on a click.
 */
function TaskContextChip({ task }: { task: { title: string; context: string[] } }) {
  return (
    <details data-testid="task-context" className="group/task self-start text-[12px] text-muted">
      <summary className="inline-flex max-w-full cursor-pointer list-none items-center gap-1 rounded-full border border-line2 px-2 py-px marker:hidden [&::-webkit-details-marker]:hidden">
        <IconChevronRight size={12} className="text-subtle transition-transform group-open/task:rotate-90" />
        <span className="truncate">
          Task: <span data-testid="task-context-title" className="text-fg2">{task.title}</span>
        </span>
      </summary>
      <div data-testid="task-context-body" className="mt-1.5 flex flex-col gap-0.5 border-l-2 border-line2 pl-2.5 text-[12px] leading-[1.45]">
        {task.context.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
    </details>
  )
}

/**
 * A message's right-click menu (desktop; on touch a long press selects text, as it should): Reply,
 * Copy text, and Start new thread from here.
 */
function MessageMenu({ at, onClose, text, onReply, onFork }: { at: MenuAt | null; onClose: () => void; text: string; onReply?: () => void; onFork: () => void }) {
  const { toast } = useApp()
  return (
    <ContextMenu at={at} onClose={onClose} testid="message-context-menu" className="w-[250px]">
      {onReply && (
        <MenuItem testid="message-reply" hint={<Kbd>R</Kbd>} onClick={() => (onClose(), onReply())}>
          Reply
        </MenuItem>
      )}
      <MenuItem
        testid="message-copy"
        disabled={!text.trim()}
        onClick={() => {
          onClose()
          void navigator.clipboard?.writeText(text).then(() => toast('Copied'))
        }}
      >
        Copy text
      </MenuItem>
      <MenuItem testid="message-fork-ctx" onClick={() => (onClose(), onFork())}>
        <IconFork size={14} /> Start new thread from here
      </MenuItem>
    </ContextMenu>
  )
}

/**
 * The per-message actions that start a new thread from the message: a fork button that shows on
 * hover or keyboard focus, and a "…" menu (always reachable: touch, no hover) with the same item.
 */
function MessageForkControls({ onFork, phone }: { onFork: () => void; phone?: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const quiet = 'h-6 rounded-md border-0 bg-transparent px-1 text-subtle hover:text-fg'
  const hover = 'invisible focus-visible:visible group-hover:visible group-focus-within:visible'
  return (
    <>
      {!phone && (
        <button type="button" aria-label="Start new thread from here" title="Start new thread from here" data-testid="message-fork" onClick={onFork} className={cx(quiet, hover)}>
          <IconFork size={14} />
        </button>
      )}
      <button
        type="button"
        aria-label="Message actions"
        aria-haspopup="menu"
        data-testid="message-more"
        onClick={(e) => setAnchor(e.currentTarget)}
        className={cx(quiet, phone ? 'h-8 w-8' : hover)}
      >
        <IconMore size={14} />
      </button>
      <Popover anchor={anchor} open={!!anchor} onClose={() => setAnchor(null)} className="w-[250px]">
        <MenuItem
          testid="message-fork-item"
          onClick={() => {
            setAnchor(null)
            onFork()
          }}
        >
          <span className="flex items-center gap-2">
            <IconFork size={14} /> Start new thread from here
          </span>
        </MenuItem>
      </Popover>
    </>
  )
}

/** Under the message new work was started from: derived from the link, not a message. A fork into an
 *  agent's stream (v3) started a task: the marker names it and opens it in that agent's page. */
export function ForkMarker({ f }: { f: ForkChild }) {
  const { navigate } = useApp()
  const label =
    f.status === 'working' ? 'working' : f.status === 'need_action' || f.status === 'needs_you' ? 'needs you' : f.status === 'blocked' ? 'blocked' : f.task_id ? 'done' : 'finished'
  return (
    <div data-testid="fork-marker" data-thread-id={f.thread_id} data-task-id={f.task_id || undefined} className="ml-9 flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-r-md border-l-[3px] border-accent bg-accent/[0.07] px-2.5 py-1 text-[12px] text-muted">
      <IconFork size={12} className="shrink-0 text-accent" />
      <span>
        {f.task_id ? 'Started task' : 'Started thread'}{' '}
        <button
          type="button"
          data-testid="fork-marker-link"
          onClick={() =>
            f.task_id ? navigate({ view: 'agent', s: f.session_id, k: f.task_id, t: null, f: null, m: null, tab: 'inbox' }, { push: true }) : navigate({ s: f.session_id, t: f.thread_id, f: null })
          }
          className="max-w-full cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-accent underline-offset-2 hover:underline"
        >
          “{f.subject}”
        </button>{' '}
        from here
      </span>
      <span className="text-subtle">
        · {f.same_session ? 'same agent' : `${f.project_name ? `${f.project_name} / ` : ''}${f.session_name}`} · {label}
        {f.archived_at ? ' · archived' : ''}
      </span>
    </div>
  )
}

/** The header of a forked thread: where it came from. */
export function ForkBreadcrumb({ from }: { from: NonNullable<Thread['forked_from']> }) {
  const { navigate } = useApp()
  return (
    <div data-testid="fork-breadcrumb" className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-[8px] border border-line2 bg-raised px-2.5 py-1.5 text-[12px] text-muted">
      <IconFork size={14} className="shrink-0 text-accent" />
      <span>Forked from</span>
      {from.thread_id ? (
        <button
          type="button"
          data-testid="fork-breadcrumb-link"
          onClick={() => navigate({ s: from.session_id, t: from.thread_id, f: null })}
          className="min-w-0 max-w-full cursor-pointer truncate border-0 bg-transparent p-0 font-semibold text-accent hover:underline"
        >
          {from.subject}
        </button>
      ) : (
        <span className="font-semibold text-fg2">
          {from.subject} <span className="font-normal text-subtle">(deleted)</span>
        </span>
      )}
      <span className="text-subtle">
        · message #{from.seq}
        {from.message_gone && !from.gone ? ' (removed)' : ''} · {from.project_name || 'no project'}
      </span>
    </div>
  )
}

/** What the agent was given: collapsed by default, the same text the preview showed. */
export function HandoffCard({ from }: { from: NonNullable<Thread['forked_from']> }) {
  return (
    <details data-testid="handoff-card" className="rounded-[10px] border border-line2 bg-surface px-3 py-2 text-[12.5px] text-muted">
      <summary className="cursor-pointer select-none font-semibold text-fg2">
        Handoff context{' '}
        <span className="font-normal text-subtle">
          · what the agent received first (message #{from.seq}
          {from.carry_before ? ` + ${from.carry_before} before` : ''})
        </span>
      </summary>
      <pre data-testid="handoff-text" className="mono mt-2 max-h-[320px] overflow-auto whitespace-pre-wrap break-words text-[11.5px] leading-[1.5] text-fg2">
        {from.handoff}
      </pre>
    </details>
  )
}

function summarize(a: Answer): string {
  if (a.skipped) return 'Skipped'
  const parts = [...(a.selected ?? [])]
  if (a.other?.trim()) parts.push(`Other: ${a.other.trim()}`)
  if (a.text?.trim()) parts.push(a.text.trim())
  return parts.join(', ') || (a.note ? `Note: ${a.note}` : '')
}

/** A queued message waiting this long (an agent that does not take it, or a silent mod) shows a warning. */
const QUEUED_WARN_MS = 20_000

/** v3: a queued message shows no line under it this long (its header says sending); then Waiting… and Cancel. */
const COMPACT_QUIET_MS = 3_000

function queuedWarnMs(): number {
  return (window as unknown as { __minboxTimings?: { queuedWarnMs?: number } }).__minboxTimings?.queuedWarnMs ?? QUEUED_WARN_MS
}

/**
 * The delivery line under the person's latest message. Every message of the person goes to the agent at
 * once, into a running turn too (the server marks it urgent, docs/mod-connection.md), so there is no
 * "Queued until the turn ends" and no Send now: a message waits only while the agent is starting, has
 * stopped (Resume), or its integration does not answer (Restart).
 */
export function DeliveryLine({
  m,
  session,
  draftKey,
  compact,
}: {
  m: Message
  session: Session
  /** Where a cancelled message's words go back (default: its thread's draft). */
  draftKey?: string
  /**
   * v3: the bubble's header already says sending / ✓ delivered, so this line shows only what needs more
   * words or an action (waiting, not picking it up, not delivered; Cancel, Restart, Resume), small and
   * right-aligned under the bubble; otherwise nothing.
   */
  compact?: boolean
}) {
  const { error } = useApp()
  const d = m.delivery ?? 'queued'
  const v = DELIVERY[d]
  const agent = agentKindLabel(session.agent)
  // Re-render while queued, so the waiting text and the warning appear on time.
  const [, setTick] = useState(0)
  useEffect(() => {
    if (d !== 'queued') return
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [d])
  let text: string
  let restart = false
  let resume = false
  let cancel = false
  if (d === 'delivered') text = `Delivered to ${agent}, ${hm(m.delivered_at ?? m.created_at)}`
  else if (d === 'sending') text = `Sending to ${agent}…`
  else if (d === 'undelivered') {
    text = 'Not delivered. That agent stopped. Resume to deliver.'
    resume = true
  } else {
    const waitedMs = Date.now() - new Date(m.created_at).getTime()
    const silent = !!session.mod_silent || session.mod_conn === 'stale' // no call, or no heartbeat, for a while
    const stuck = waitedMs >= queuedWarnMs()
    if (session.status === 'starting') text = `Waiting for ${agent} to start…`
    else if (stuck && silent) {
      text = `${agent} is not picking this up. Its connection to minbox is silent.`
      restart = true
    } else if (stuck) text = `${agent} is not picking this up yet.`
    else text = waitedMs >= 5000 || compact ? `Waiting for ${agent}…` : `Sending to ${agent}…`
    cancel = true
  }
  // Cancelling deletes the message; its words go back into the reply draft so nothing typed is lost.
  const cancelIt = () =>
    api
      .cancelMessage(m.id)
      .then(() => {
        const words = (m.words ?? '').trim()
        if (words) updateReplyDraft(draftKey ?? m.thread_id, (d) => ({ ...d, words: d.words.trim() ? `${words}\n\n${d.words}` : words }))
      })
      .catch(error)
  if (compact) {
    // On its way (sending, or queued for a moment) or delivered: the bubble's header says so.
    const quiet = d === 'queued' && session.status !== 'starting' && Date.now() - new Date(m.created_at).getTime() < COMPACT_QUIET_MS
    if (d === 'delivered' || d === 'sending' || quiet) return null
    const btn = 'h-6 rounded-[6px] border bg-transparent px-2 text-[11.5px]'
    return (
      <div data-testid="delivery-line" data-delivery={d} className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-right text-[12px]">
        <span className={d === 'undelivered' || restart ? 'text-danger' : 'text-muted'}>{text}</span>
        {restart && (
          <button
            type="button"
            data-testid="restart-session"
            onClick={() => {
              if (window.confirm(`Restart ${session.name}? A running turn is interrupted; the conversation is resumed.`)) api.restartSession(session.id).catch(error)
            }}
            className={cx(btn, 'border-line text-fg2')}
          >
            Restart agent
          </button>
        )}
        {cancel && (
          <button type="button" data-testid="cancel-message" onClick={cancelIt} className={cx(btn, 'border-line text-fg2')}>
            Cancel
          </button>
        )}
        {resume && (
          <button type="button" data-testid="resume-deliver" onClick={() => api.restartSession(session.id).catch(error)} className={cx(btn, 'border-danger font-semibold text-danger')}>
            Resume agent to deliver
          </button>
        )}
      </div>
    )
  }
  return (
    <div data-testid="delivery-line" data-delivery={d} className="-mt-1 flex min-h-[30px] items-center justify-end gap-2.5 text-[12.5px] text-fg2">
      <span className={cx('w-[18px] text-center', v.color)}>{v.icon}</span>
      <span className="text-right">{text}</span>
      {restart && (
        <button
          type="button"
          data-testid="restart-session"
          onClick={() => {
            if (window.confirm(`Restart ${session.name}? A running turn is interrupted; the conversation is resumed.`)) api.restartSession(session.id).catch(error)
          }}
          className="h-7 rounded-[6px] border border-line bg-transparent px-2.5 text-[12px] text-fg2"
        >
          Restart agent
        </button>
      )}
      {cancel && (
        <button type="button" data-testid="cancel-message" onClick={cancelIt} className="h-7 rounded-[6px] border border-line bg-transparent px-2.5 text-[12px] text-fg2">
          Cancel
        </button>
      )}
      {resume && (
        <button
          type="button"
          data-testid="resume-deliver"
          onClick={() => api.restartSession(session.id).catch(error)}
          className="h-7 rounded-[6px] border border-danger bg-transparent px-2.5 text-[12px] font-semibold text-danger"
        >
          Resume agent to deliver
        </button>
      )}
    </div>
  )
}

type EarlierAnswers = { message: Message; answers: Answer[] }

function ReplyBox({
  session,
  thread,
  target,
  answers,
  earlier,
  openCount,
  stayOpen,
  replyRef,
  phone,
  full,
  onToggleFull,
  sessions,
}: {
  session: Session
  thread: Thread
  target: Message | null
  answers: Answer[]
  earlier: EarlierAnswers[]
  openCount: number
  stayOpen: number
  replyRef: React.RefObject<HTMLTextAreaElement | null>
  phone?: boolean
  full: boolean
  onToggleFull: () => void
  sessions: Session[]
}) {
  const { error, toast, settings, navigate } = useApp()
  const draft = useReplyDraft(thread.id)
  const [sending, setSending] = useState(false)
  const [whereAnchor, setWhereAnchor] = useState<HTMLElement | null>(null)
  const sendRef = useRef<HTMLButtonElement>(null)
  const [newThread, setNewThread] = useState<string | null>(null)
  const longPress = useLongPress(() => setNewThread(draft.words))
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const sketchOpen = useRef<(() => void) | null>(null)
  const words = draft.words
  const picksCount = answers.length + earlier.reduce((n, e) => n + e.answers.length, 0)
  const annos = draft.annotations
  const compose = useComposeFiles(thread.id)
  const { files, addFiles, addPastedText, remove: removeFile } = compose
  const fileInput = useRef<HTMLInputElement>(null)
  const uploading = files.some((f) => f.state === 'uploading')
  const cmd = commandOf(words)
  const lastMsg = thread.messages?.[thread.messages.length - 1]
  // Questions that help the person reply (when the agent spoke last and asked nothing itself); the
  // answers go into the reply on Send, but not into a "!command".
  const wantHelp = settings.reply_suggestions && lastMsg?.author === 'agent' && openCount === 0 && session.status !== 'ended'
  const help = useReplyHelp(thread.id, lastMsg?.id, !!wantHelp)
  const helpText = cmd ? '' : help.text
  const canSend = (!!words.trim() || !!helpText || picksCount > 0 || annos.length > 0 || files.some((f) => f.state === 'done')) && !uploading
  const io = fileInputHandlers(addFiles, addPastedText)
  const putBack = (f: (typeof files)[number]) => {
    if (!f.pasted) return
    void pastedText(f)
      .then((text) => {
        if (text === null) return
        updateReplyDraft(thread.id, (d) => {
          const at = Math.min(f.pasted!.at, d.words.length)
          return { ...d, words: d.words.slice(0, at) + text + d.words.slice(at) }
        })
        removeFile(f.key)
      })
      .catch(() => {})
  }
  const fullButton = (
    <IconButton
      size={28}
      aria-label={full ? 'Back to the thread' : 'Full height'}
      aria-pressed={full}
      title={full ? 'Back to the thread' : 'Full height'}
      data-testid="reply-full"
      onClick={onToggleFull}
      className={cx(full && 'bg-sel text-fg')}
    >
      <IconExpand size={16} />
    </IconButton>
  )
  const fileTiles = <ComposeFileTiles files={files} onRemove={removeFile} onPutBack={putBack} />
  const clip = (
    <>
      {!phone && <button type="button" aria-label="Attach files" title="Attach files" data-testid="attach-files" onClick={() => fileInput.current?.click()} className="border-0 bg-transparent p-1 text-muted hover:text-fg">
        <IconPaperclip />
      </button>}
      <SketchButton compose={compose} openRef={phone ? sketchOpen : undefined} />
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
    </>
  )
  const chips = wantHelp ? (
    <ReplyHelpPanel help={help} phone={phone} onSubmit={() => void send()} />
  ) : null
  const actionsDone = (target?.questions ?? []).filter((q) => q.kind === 'action' && answers.some((a) => a.key === q.key)).length

  const send = async (opts: { resume?: boolean; forward_to?: string; keep?: boolean } = {}) => {
    if (!canSend || sending) return
    if (session.status === 'ended' && !opts.resume && !opts.forward_to && !opts.keep) {
      setWhereAnchor(sendRef.current)
      return
    }
    setSending(true)
    try {
      // Answers to earlier messages go first, each in its own message, so each names its questions.
      for (const e of earlier) {
        await api.reply(thread.id, { words: '', answers_for: e.message.id, answers: e.answers })
        updateReplyDraft(thread.id, (d) => {
          const picks = { ...d.picks }
          delete picks[e.message.id]
          return { ...d, picks }
        })
      }
      const hasMain = !!withReplyHelp(helpText, words).trim() || answers.length > 0 || annos.length > 0 || uploadIds(thread.id).length > 0
      const res = !hasMain && earlier.length > 0 ? null : await api.reply(thread.id, {
        words: withReplyHelp(helpText, words),
        answers_for: answers.length ? target?.id : undefined,
        answers,
        annotations: annos,
        uploads: uploadIds(thread.id),
        resume: opts.resume,
        forward_to: opts.forward_to,
      })
      clearReplyDraft(thread.id)
      clearFiles(thread.id)
      help.clear()
      if (full) onToggleFull()
      if (opts.forward_to) {
        const to = sessions.find((s) => s.id === opts.forward_to)
        toast(`Sent to Claude Code · in ${to?.name ?? 'the other agent'}`)
        void res
      }
    } catch (err) {
      error(err)
    } finally {
      setSending(false)
    }
  }

  const idleOthers = sessions.filter((s) => s.id !== session.id && s.status !== 'ended' && !s.archived_at)
  const placeholder = session.status === 'ended' ? 'Agent ended — resume it to deliver your reply' : phone ? 'Reply to Claude…' : `Reply to Claude Code… (R)`

  const actionKeys = new Set((target?.questions ?? []).filter((q) => q.kind === 'action').map((q) => q.key))
  const qTotal = openCount - [...actionKeys].filter((k) => openKeysOf(target).has(k)).length
  const qAnswered = answers.length - actionsDone
  const aTotal = openCount - qTotal
  const counter =
    openCount > 0 ? (
      <span data-testid="answer-summary" className="text-[12px] text-subtle">
        {qTotal > 0 && `${qAnswered} of ${qTotal} answered`}
        {qTotal > 0 && qTotal - qAnswered > 0 && ` · ${qTotal - qAnswered} stay${qTotal - qAnswered === 1 ? 's' : ''} open`}
        {qTotal > 0 && aTotal > 0 && ' · '}
        {aTotal > 0 && `${actionsDone} of ${aTotal} actions done`}
      </span>
    ) : null

  // The box grows with the text (up to a limit); full height fills the pane instead.
  useLayoutEffect(() => {
    const el = replyRef.current
    if (!el) return
    if (full) {
      el.style.height = ''
      el.style.overflowY = ''
      return
    }
    const max = phone ? 160 : 240
    const border = phone ? 0 : 2 // the desktop box has its own border, like the quick compose
    el.style.height = 'auto'
    el.style.height = `${Math.min(max, Math.max(phone ? 0 : 64, el.scrollHeight + border))}px`
    el.style.overflowY = el.scrollHeight + border > max ? 'auto' : 'hidden'
  }, [words, full, phone, replyRef])

  const commandHint = cmd ? (
    <span data-testid="command-hint" className="min-w-0 truncate text-[12px] text-subtle" title={session.cwd}>
      Runs as a command in {session.cwd}, then the agent gets the result and any lines below it. Start with \! to send the text instead.
    </span>
  ) : null

  const mention = useMentions({
    sessionId: session.id,
    value: words,
    onChange: (v) => updateReplyDraft(thread.id, (d) => ({ ...d, words: v })),
    inputRef: replyRef,
    agents: false,
  })
  const textarea = (
    <textarea
      ref={replyRef}
      data-testid="reply-box"
      aria-label="Reply to the thread"
      value={words}
      {...mention.handlers}
      onPaste={io.onPaste}
      onKeyDown={(e) => {
        if (mention.onKeyDown(e)) return
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          void send()
        } else if (e.key === 'Escape') {
          e.stopPropagation()
          ;(e.target as HTMLTextAreaElement).blur()
        }
      }}
      placeholder={placeholder}
      rows={phone ? 1 : 2}
      className={cx(
        'w-full resize-none text-fg outline-none placeholder:text-faint',
        phone ? 'border-0 bg-transparent p-0' : 'rounded-md border border-linestrong bg-sunken p-2.5 focus:border-accent',
        phone ? 'min-h-[24px] text-[16px] leading-6' : 'min-h-16 text-[13.5px]',
        full && 'min-h-0 flex-1',
      )}
    />
  )

  const newThreadDialog = newThread !== null && (
    <NewThreadDialog
      session={session}
      initialText={newThread}
      onClose={() => setNewThread(null)}
      onCreated={(th, text) => {
        setNewThread(null)
        if (text.trim() === words.trim()) {
          clearReplyDraft(thread.id)
          clearFiles(thread.id)
        }
        toast('Thread created', { action: 'Open', onAction: () => navigate({ s: th.session_id, t: th.id, f: null, view: 'main', tab: 'inbox' }), ms: 6000 })
      }}
    />
  )
  const where = (
    <Popover anchor={whereAnchor} open={!!whereAnchor} onClose={() => setWhereAnchor(null)} side="top" align="start" className="w-[320px] p-3">
      <div className="flex flex-col gap-2" data-testid="where-reply">
        <b className="text-[13.5px] font-[650]">Where should this reply go?</b>
        <span className="text-[12.5px] text-muted">{session.name} has ended.</span>
        <button
          type="button"
          data-testid="where-resume"
          onClick={() => {
            setWhereAnchor(null)
            void send({ resume: true })
          }}
          className="h-9 rounded-md border border-accent bg-wait/8 px-2.5 text-left text-[13px]"
        >
          Resume {session.name} and deliver it
        </button>
        {idleOthers.map((s) => (
          <button
            key={s.id}
            type="button"
            data-testid="where-forward"
            onClick={() => {
              setWhereAnchor(null)
              void send({ forward_to: s.id })
            }}
            className="h-9 rounded-md border border-linestrong bg-transparent px-2.5 text-left text-[13px]"
          >
            Send to {s.name} ({s.status})
          </button>
        ))}
        <button
          type="button"
          data-testid="where-keep"
          onClick={() => {
            setWhereAnchor(null)
            void send({ keep: true })
          }}
          className="h-8 rounded-md border-0 bg-transparent px-2.5 text-left text-[12.5px] text-subtle hover:text-fg"
        >
          Keep it here; it goes in after Resume
        </button>
      </div>
    </Popover>
  )

  if (phone) {
    const closeMenu = () => setMenuAnchor(null)
    const item = 'flex h-11 w-full items-center gap-3 rounded-[6px] border-0 bg-transparent px-3 text-left text-[14px] hover:bg-sel'
    return (
      <div className={cx('flex flex-col gap-2 border-t border-line bg-surface px-3 pb-[max(10px,env(safe-area-inset-bottom))] pt-2.5', full ? 'min-h-0 flex-1' : 'shrink-0')} onDragOver={io.onDragOver} onDrop={io.onDrop}>
        {chips}
        {counter}
        {commandHint}
        {fileTiles}
        <div className={cx('relative flex gap-2', full ? 'min-h-0 flex-1 items-stretch' : 'items-end')}>
          {mention.popup(true)}
          <button
            type="button"
            aria-label="Reply actions"
            aria-haspopup="menu"
            aria-expanded={!!menuAnchor}
            title="Full height, attach, draw"
            data-testid="reply-actions"
            onClick={(e) => setMenuAnchor(e.currentTarget)}
            className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-linestrong bg-transparent p-0 text-muted active:bg-sel', full && 'self-end', (menuAnchor || full) && 'bg-sel text-fg')}
          >
            <IconPlus size={20} />
          </button>
          <div className={cx('flex min-h-11 flex-1 rounded-[22px] border border-linestrong bg-sunken px-3.5 py-[9px] focus-within:border-accent', full ? 'items-stretch' : 'items-end')}>
            <div className={cx('relative flex min-w-0 flex-1 flex-col', full && 'min-h-0')}>
              {textarea}
            </div>
          </div>
          <button
            ref={sendRef}
            type="button"
            aria-label={cmd ? 'Run' : 'Send'}
            title={cmd ? 'Run as a command' : 'Send'}
            data-testid="reply-send"
            disabled={!canSend || sending}
            onClick={() => void send()}
            aria-description="Hold to start a new thread"
            {...longPress}
            className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-0 bg-accent p-0 text-onaccent disabled:bg-chip disabled:text-faint', full && 'self-end')}
          >
            {cmd ? <IconTerminal size={20} /> : <IconSend size={20} />}
          </button>
        </div>
        <Popover anchor={menuAnchor} open={!!menuAnchor} onClose={closeMenu} side="top" align="start" className="w-[240px] p-1.5">
          <button type="button" role="menuitem" data-testid="reply-full" aria-pressed={full} onClick={() => { closeMenu(); onToggleFull() }} className={item}>
            <IconExpand size={18} />
            {full ? 'Back to the thread' : 'Full height editor'}
          </button>
          <button type="button" role="menuitem" data-testid="attach-files" onClick={() => { closeMenu(); fileInput.current?.click() }} className={item}>
            <IconPaperclip size={18} />
            Attach files
          </button>
          <button type="button" role="menuitem" data-testid="compose-draw" onClick={() => { closeMenu(); sketchOpen.current?.() }} className={item}>
            <IconSketch size={18} />
            Draw a diagram
          </button>
        </Popover>
        {clip}
        {where}
        {newThreadDialog}
      </div>
    )
  }

  return (
    <div className={cx('flex flex-col gap-1.5 border-t border-line px-3.5 pb-3 pt-2.5', full ? 'min-h-0 flex-1' : 'shrink-0')} onDragOver={io.onDragOver} onDrop={io.onDrop}>
      {chips}
      {fileTiles}
      <div className={cx('relative flex flex-col', full && 'min-h-0 flex-1')}>
        {textarea}
        {mention.popup(true)}
      </div>
      {commandHint}
      {(picksCount > 0 || annos.length > 0 || counter) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {picksCount > 0 && <span data-testid="picks-chip" className="flex h-6 items-center gap-1 rounded-[6px] bg-chip px-2 text-[12px]">
              <IconCheck size={12} /> {plural(picksCount, 'pick')}
            </span>}
          {annos.length > 0 && (
            <span data-testid="annotations-chip" className="flex h-6 items-center gap-1 rounded-[6px] bg-chip px-2 text-[12px]">
              <IconComment size={12} /> {plural(annos.length, 'annotation')}
              <button
                type="button"
                aria-label="Remove annotations"
                title="Remove annotations"
                onClick={() => updateReplyDraft(thread.id, (d) => ({ ...d, annotations: [] }))}
                className="flex border-0 bg-transparent px-0.5 text-subtle hover:text-fg"
              >
                <IconClose size={12} />
              </button>
            </span>
          )}
          <span className="flex-1" />
          {counter}
        </div>
      )}
      {/* mt-1.5 on top of the column gap: the quick compose's textarea sits in a wrapper that leaves a 6px baseline gap, so its footer row is 12px below the textarea; this matches it. */}
      <div className="mt-1.5 flex items-center gap-2">
        {clip}
        {fullButton}
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-subtle">{canSend ? 'Draft saved' : ''}</span>
        <Button ref={sendRef} variant="primary" size="sm" data-testid="reply-send" disabled={!canSend || sending} onClick={() => void send()} title="Hold to start a new thread" aria-description="Hold to start a new thread" {...longPress}>
          {sending ? (cmd ? 'Running…' : 'Sending…') : cmd ? 'Run ⌘↵' : 'Send ⌘↵'}
        </Button>
      </div>
      {where}
      {newThreadDialog}
    </div>
  )
}

export { IconArchive }

/**
 * The text selected in the thread's messages (`box`), trimmed; '' when none starts there.
 * `clip`: cut a selection that runs on past the messages (a triple-click ends at the start of the
 * next block, and what is put in between, such as the Reply bubble, joins it) to its part inside.
 */
export function selectedQuote(box: HTMLElement | null, clip = false): string {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !box) return ''
  const range = sel.getRangeAt(0)
  // Where it starts decides: a triple-click can run on to the start of the next block.
  const start = range.startContainer
  if (!box.contains(start.nodeType === 1 ? start : start.parentNode)) return ''
  if (clip && !box.contains(range.endContainer)) {
    const inside = range.cloneRange()
    inside.setEnd(box, box.childNodes.length)
    // Selection.toString keeps the line breaks between blocks (Range.toString does not).
    sel.removeAllRanges()
    sel.addRange(inside)
  }
  return sel.toString().trim()
}
