// Chief at hand from anywhere (desktop and tablet; a phone has the Chief row in its sidebar): at the right end of the
// bottom bar (BottomBar), Chief's most recent open tasks as chips, "Ask Chief" and its history; and a
// panel floating above the bar's right end with Chief's conversation (one task's, from its chip; else its
// whole stream) and its reply box. The panel is the agent stream's and the task view's own conversation
// (StreamView / TaskView in their panel modes), so it reads, answers and sends as they do. Minimize folds
// it back to the bar (as it was), expand opens Chief's page at that task, close lets it go. Neither the
// items nor the panel show while Chief's own page is the view (the bar stays). Whether it is open and its task are kept in this browser.
// Switching Chief's tasks stays in the panel: a task of Chief's opened from anywhere (a chip, a task link
// in the panel or in the main view, the palette, a notification) shows in it, the main view staying where
// it is (chiefRoute.ts); its header reads `Chief › task`, Chief a link to its whole conversation.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Attachment } from '../api'
import { useApp } from '../lib/app'
import { IconChevronRight, IconClose, IconSparkle } from '../components/icons'
import IconMinimize from 'lucide-react/icons/minus'
import IconExpandFull from 'lucide-react/icons/maximize-2'
import IconHistory from 'lucide-react/icons/history'
import { agentTasks } from './AgentTasks'
import { useChief } from './Chief'
import type { BoardTask, V3Message } from './data'
import { setChiefTaskHandler } from './chiefRoute'
import { taskOwner, useNav } from './parts'
import { StreamView } from './StreamView'
import './chief.css'

/** The palette's "Open Chief panel" (V3App): opens the panel on Chief's whole stream. */
export const CHIEF_FLOAT_EVENT = 'minbox:chief-float'

const KEY = 'minbox:v3-chief-float'
/** Chips on the bar: Chief's most recently active open tasks. */
const CHIPS = 3

type FloatState = { open: boolean; task: string | null }

function readState(): FloatState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<FloatState> | null
    return { open: !!v?.open, task: typeof v?.task === 'string' ? v.task : null }
  } catch {
    return { open: false, task: null }
  }
}

function writeState(s: FloatState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* storage off: kept for this page only */
  }
}

/** Waits on the person: unread agent messages, set to needs you, or open requests. */
const waits = (t: BoardTask) => t.unread > 0 || t.status === 'needs_you' || (t.requests ?? 0) > 0

/** Chief's items for the bottom bar's end and its floating panel. available: Chief has a session (the
 *  bar has Chief's items to show, also while they are hidden on Chief's own page). */
export function useChiefFloat({
  tasks,
  counts,
  hidden,
  onOpenAttachment,
}: {
  tasks: BoardTask[]
  counts?: Record<string, { unread: number; needs_you: number; requests?: number }>
  /** Chief's own page is the view: neither its items nor the panel. */
  hidden: boolean
  onOpenAttachment: (a: Attachment, m: V3Message) => void
}): { available: boolean; items: ReactNode; panel: ReactNode } {
  const [st] = useChief()
  const { navigate, toast, sessions } = useApp()
  const nav = useNav()
  const [state, setStateRaw] = useState<FloatState>(readState)
  const setState = useCallback((f: (s: FloatState) => FloatState) => {
    setStateRaw((s) => {
      const n = f(s)
      writeState(n)
      return n
    })
  }, [])
  const panelRef = useRef<HTMLDivElement>(null)
  const chief = st?.session_id ?? null
  // The panel's box takes the keys as it opens (its reply box, once the conversation is there).
  const focusSoon = useRef(false)
  const open = useCallback(
    (task: string | null) => {
      focusSoon.current = true
      setState(() => ({ open: true, task }))
    },
    [setState],
  )
  const chiefRef = useRef(chief)
  chiefRef.current = chief
  useEffect(() => {
    const on = () => (chiefRef.current ? open(null) : toast('Chief is not started: start it from its row in the sidebar'))
    window.addEventListener(CHIEF_FLOAT_EVENT, on)
    return () => window.removeEventListener(CHIEF_FLOAT_EVENT, on)
  }, [open, toast])
  const shown = !!chief && !hidden
  const panelOpen = shown && state.open
  // While the panel is at hand, a task of Chief's opened from anywhere opens here (chiefRoute.ts): the
  // panel shows it (unfolded if it was minimized), the main view stays.
  const known = useRef({ tasks, sessions })
  known.current = { tasks, sessions }
  useEffect(() => {
    if (!shown || !chief) return
    setChiefTaskHandler((task, session) => {
      if (session) {
        if (session !== chief) return false
      } else {
        const t = known.current.tasks.find((x) => x.id === task)
        if (!t || taskOwner(t, known.current.sessions ?? []) !== chief) return false
      }
      open(task)
      return true
    })
    return () => setChiefTaskHandler(null)
  }, [shown, chief, open])
  useEffect(() => {
    if (!panelOpen || !focusSoon.current) return
    let n = 0
    const tick = () => {
      const ta = panelRef.current?.querySelector<HTMLTextAreaElement>('textarea[data-composer]')
      if (ta) {
        focusSoon.current = false
        ta.focus()
      } else if (++n < 40) timer = window.setTimeout(tick, 50)
    }
    let timer = window.setTimeout(tick, 0)
    return () => window.clearTimeout(timer)
  }, [panelOpen, state.task])
  if (!shown || !chief) return { available: !!chief, items: null, panel: null }
  const mine = agentTasks(tasks, chief)
    .open.slice()
    .sort((a, b) => (a.last_activity < b.last_activity ? 1 : a.last_activity > b.last_activity ? -1 : 0))
  const chips = mine.slice(0, CHIPS)
  // The panel's task stays on the bar even when others have been active since.
  const picked = state.task ? tasks.find((t) => t.id === state.task) : undefined
  if (picked && !chips.some((t) => t.id === picked.id)) chips.splice(CHIPS - 1, 1, picked)
  const c = counts?.[chief]
  const chiefWaits = (c?.unread ?? 0) > 0 || (c?.requests ?? 0) > 0 || (c?.needs_you ?? 0) > 0
  const minimize = () => setState((s) => ({ ...s, open: false }))
  const close = () => setState(() => ({ open: false, task: null }))
  const expand = () => {
    const k = state.task
    setState((s) => ({ ...s, open: false }))
    navigate({ view: 'agent', s: chief, k, m: null, tab: 'inbox' }, { push: true })
  }
  const title = state.task ? picked?.title ?? 'Chief' : 'Chief'
  const items = (
    <>
        {chips.map((t) => {
          const on = state.open && state.task === t.id
          return (
            <button
              type="button"
              key={t.id}
              className={'v-chiefbar-chip' + (on ? ' on' : '')}
              data-testid="chief-float-chip"
              data-task={t.id}
              aria-pressed={on}
              title={t.title}
              onClick={() => (on ? minimize() : open(t.id))}
            >
              <span className="v-chiefbar-tt">{t.title}</span>
              {waits(t) && <span className="v-chiefbar-dot" data-testid="chief-float-chip-dot" aria-label="waits on you" />}
            </button>
          )
        })}
        <button
          type="button"
          className={'v-chiefbar-ask' + (state.open && !state.task ? ' on' : '')}
          data-testid="chief-float-ask"
          aria-pressed={state.open && !state.task}
          title="Ask Chief: its whole conversation, in a panel"
          onClick={() => (state.open && !state.task ? minimize() : open(null))}
        >
          <IconSparkle size={13} /> Ask Chief
          {chiefWaits && <span className="v-chiefbar-dot" data-testid="chief-float-ask-dot" aria-label="waits on you" />}
        </button>
        <button type="button" className="v-iconbtn" data-testid="chief-float-history" aria-label="Chief's page" title="Chief's page: its stream and every task" onClick={() => nav.agent(chief)}>
          <IconHistory size={14} strokeWidth={1.75} aria-hidden />
        </button>
    </>
  )
  const panel = state.open && (
        <div
          ref={panelRef}
          className="v-chieffloat"
          data-testid="chief-float-panel"
          data-task={state.task ?? undefined}
          // READ_ON_ENGAGE: it reads only while the person is turned to it (the pointer over it or the
          // focus in it): it comes back open after a reload and sits beside whatever they do (useMarkRead).
          data-read-on-engage=""
          role="dialog"
          aria-label={'Chief: ' + title}
          onKeyDownCapture={(e) => {
            // Esc inside the panel (its reply box too, which would only let go of the keys) folds it back
            // to the bar; an open popup in it (@ completions, a menu, the task picker) takes the key first.
            if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.currentTarget.querySelector('[data-testid="completions"], [role="menu"], [role="listbox"], .v-tagpop')) return
            e.preventDefault()
            e.stopPropagation()
            minimize()
          }}
        >
          <div className={'v-chieffloat-head' + (state.task ? ' has-back' : '')}>
            {state.task && (
              <button type="button" className="v-chieffloat-crumb" data-testid="chief-float-all" title="All of Chief: its whole conversation" onClick={() => open(null)}>
                Chief <IconChevronRight size={11} aria-hidden />
              </button>
            )}
            <span className="v-chieffloat-tt" data-testid="chief-float-title" title={title}>
              {title}
            </span>
            <button type="button" className="v-iconbtn" data-testid="chief-float-min" aria-label="Minimize" title="Minimize (Esc)" onClick={minimize}>
              <IconMinimize size={14} aria-hidden />
            </button>
            <button type="button" className="v-iconbtn" data-testid="chief-float-expand" aria-label="Open in Chief's page" title="Open in Chief's page" onClick={expand}>
              <IconExpandFull size={13} aria-hidden />
            </button>
            <button type="button" className="v-iconbtn" data-testid="chief-float-close" aria-label="Close" title="Close" onClick={close}>
              <IconClose size={14} />
            </button>
          </div>
          <div className="v-chieffloat-body">
            <StreamView key={state.task ?? ''} id={chief} highlight={null} tasks={tasks} panel={{ task: state.task }} onOpenAttachment={onOpenAttachment} />
          </div>
        </div>
  )
  return { available: true, items, panel }
}
