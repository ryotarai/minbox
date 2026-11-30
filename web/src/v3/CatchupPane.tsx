// The Catch up / Actions pane between the sidebar and the conversation (desktop, when there is room):
// for an agent's stream (target: that session) or a task (target: that task).
//  - Catch up: the helper agent's 1-4 bullets on where it stands (GET /api/v3/catchup), refetched on
//    the server's "catchup" events for this target; while the pane shows, it is watched (POST
//    /api/v3/catchup/watch on mount and every 30 s), so the server keeps it current. Refresh asks now.
//  - Actions: the target's open requests from useOpenActions (never a list of its own): questions
//    answered by a click on a choice (multi: ticks + Send; text: a box + Send), the rest to confirm
//    (an action: Done, an approval: Approve, a command: Allow / Deny, never allowed by itself). A
//    one-click answer is held 5 s ("Sent · Undo") before it goes, sent at once if the card goes away
//    first. "Add note" adds a note for the agent to any answer (a pick-one choice then waits for Send).
//    Every answer names the version it saw; one that changed meanwhile (409) reloads the list and says so.
//    An auto question counts down to when minbox answers it with the recommended choice, unless
//    "Wait for me" stops it.
// While it shows, the conversation has no answer bar of its own (the requests are answered here).
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError, call } from '../api'
import { renderMarkdown } from '../lib/markdown'
import { useApp } from '../lib/app'
import { IconArrowDown, IconRefresh } from '../components/icons'
import { ago, v3, type Board, type V3Message } from './data'
import { needsYouOf } from './taskState'
import { needsYouTitle } from './needsYou'
import { taskOwner } from './parts'
import { useFollow } from './conversation'
import { useOpenActions } from './openActions'
import { ChiefProposalBar } from './ChiefProposal'
import { autoAtMs, requestsApi, type Request } from './requestData'
import './catchup.css'

export type CatchupTarget = { kind: 'session' | 'task'; id: string }

export type CatchupState = {
  target: CatchupTarget
  bullets: string[]
  status: 'fresh' | 'stale' | 'generating' | 'unavailable' | 'error'
  stale: boolean
  generating: boolean
  error?: string
  updated_at: string | null
  checked_at: string | null
}

const q = (t: CatchupTarget) => `${t.kind === 'session' ? 'session' : 'task'}=${encodeURIComponent(t.id)}`
export const catchupApi = {
  get: (t: CatchupTarget) => call<CatchupState>('GET', '/api/v3/catchup?' + q(t)),
  watch: (t: CatchupTarget) => call<CatchupState>('POST', '/api/v3/catchup/watch?' + q(t)),
  refresh: (t: CatchupTarget) => call<CatchupState>('POST', '/api/v3/catchup/refresh?' + q(t)),
}

/** The pane's width (the design's 340–380). */
export const CATCHUP_W = 360
/** Its edge drags between these. */
export const CATCHUP_MIN = 280
export const CATCHUP_MAX = 560
/** The conversation keeps at least this much beside it, else the pane does not show. */
export const CATCHUP_MIN_CONV = 480

/** The target's Catch up: loaded, watched every 30 s while shown, reloaded on its "catchup" events. */
export function useCatchup(t: CatchupTarget) {
  const [st, setSt] = useState<CatchupState | null>(null)
  const [failed, setFailed] = useState(false)
  const key = t.kind + ':' + t.id
  const seq = useRef(0)
  const take = useCallback(
    (p: Promise<CatchupState>) => {
      const n = ++seq.current
      p.then((v) => {
        if (n !== seq.current) return
        setSt(v)
        setFailed(false)
      }).catch(() => n === seq.current && setFailed(true))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )
  useEffect(() => {
    setSt(null)
    setFailed(false)
    take(catchupApi.watch(t))
    const iv = setInterval(() => document.visibilityState === 'visible' && take(catchupApi.watch(t)), 30_000)
    let timer: ReturnType<typeof setTimeout> | null = null
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ session_id?: string; thread_id?: string }>).detail ?? {}
      const mine = t.kind === 'session' ? d.session_id === t.id : d.thread_id === 'task:' + t.id
      if (!mine) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => take(catchupApi.get(t)), 80)
    }
    window.addEventListener('minbox:catchup', on)
    return () => {
      clearInterval(iv)
      if (timer) clearTimeout(timer)
      window.removeEventListener('minbox:catchup', on)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const refresh = () => take(catchupApi.refresh(t))
  return { st, failed, refresh }
}

/** Only **bold** of Markdown: the rest is the text as written. */
export function BoldText({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g)
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <Fragment key={i}>{p}</Fragment>))}
    </>
  )
}

/** "This changed — refreshed": an answer refused as stale (409), the list loaded again (for 4 s). */
export function useChangedNote(reload: () => void) {
  const [note, setNote] = useState('')
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(noteTimer.current), [])
  const changed = () => {
    reload()
    setNote('This changed — refreshed')
    clearTimeout(noteTimer.current)
    noteTimer.current = setTimeout(() => setNote(''), 4000)
  }
  return { note, changed }
}

export function CatchupPane({ target, name, board }: { target: CatchupTarget; /** The agent's name or the task's title (the heading's note). */ name: string; /** For the head's count (Needs you, in its one unit). */ board?: Board | null }) {
  const actions = useOpenActions()
  const { sessions } = useApp()
  // Oldest first, the newest at the bottom (as a chat).
  const mine = (actions.requests ?? []).filter((r) => (target.kind === 'session' ? r.session_id === target.id : r.task_id === target.id)).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
  const { note, changed } = useChangedNote(actions.reload)
  // Only the Actions list scrolls (the Catch up stays put above it), as the conversation does: opened at
  // its bottom, kept there as requests come and go while the person is at the bottom; scrolled up, they
  // stay where they are and a "↓ N new" brings them down (conversation.tsx: useFollow).
  const scroller = useRef<HTMLDivElement>(null)
  const loaded = actions.requests !== null
  const asItems = useMemo(() => (loaded ? mine.map((r) => ({ id: r.id, created_at: r.created_at, author: 'agent' }) as unknown as V3Message) : []), [loaded, mine.map((r) => r.id + ':' + (r.version ?? 0)).join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const follow = useFollow(scroller, target.kind + ':' + target.id, asItems, false)
  // The head counts what waits on the person here as the sidebar does (needsYou.ts).
  const ny = board ? (target.kind === 'session' ? needsYouOf(board, (t) => taskOwner(t, sessions ?? [])).byAgent : needsYouOf(board).byTask).get(target.id) : undefined
  const count = ny ? ny.total : mine.length
  // The history's "Open" on an asking message: its card here, flashed.
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      const el = box.current?.querySelector<HTMLElement>(`[data-request="${CSS.escape(id)}"]`)
      if (!el) return
      el.scrollIntoView({ block: 'nearest' })
      follow.onScroll()
      el.classList.remove('cu-flash')
      void el.offsetWidth
      el.classList.add('cu-flash')
    }
    window.addEventListener('minbox:reveal-request', on)
    return () => window.removeEventListener('minbox:reveal-request', on)
  }, [])
  return (
    <aside ref={box} className="cu-pane" data-testid="catchup-pane" data-target-kind={target.kind} data-target={target.id} aria-label={`Catch up and actions for ${name}`}>
      <CatchupSection key={target.kind + target.id} target={target} name={name} />
      <section className="cu-sec cu-actions" aria-label="Actions" data-testid="cu-actions">
        <div className="cu-h">
          <span>ACTIONS</span>
          <span className="cu-hn" data-testid="cu-actions-count" data-n={count} title={ny ? needsYouTitle(ny) : undefined}>
            {actions.requests && count ? count : ''}
          </span>
          <span className="cu-live" title="Always matches the agent's current state. Answered or outdated items disappear on their own">
            <span className="cu-livedot" aria-hidden="true" />
            Live
          </span>
        </div>
        {note && (
          <div className="cu-note" role="status" data-testid="cu-changed">
            {note}
          </div>
        )}
        <div className="cu-scrollwrap">
          <div className="cu-scroll" ref={scroller} data-testid="cu-actions-scroll" onScroll={follow.onScroll}>
            <div className="cu-list">
            {actions.requests && mine.length === 0 && (
              <div className="cu-empty" data-testid="cu-actions-empty">
                Nothing to answer.
              </div>
            )}
            {mine.map((r) => (r.kind === 'question' ? <QuestionCard key={r.id + ':' + (r.version ?? 0)} r={r} onDone={actions.reload} onConflict={changed} /> : <ConfirmCard key={r.id + ':' + (r.version ?? 0)} r={r} onDone={actions.reload} onConflict={changed} />))}
            </div>
          </div>
          {follow.unseen > 0 && (
            <button type="button" className="v-convpill cu-newpill" data-testid="cu-new-pill" onClick={follow.toBottom}>
              <IconArrowDown size={13} aria-hidden /> {follow.unseen} new
            </button>
          )}
        </div>
      </section>
    </aside>
  )
}

function CatchupSection({ target, name }: { target: CatchupTarget; name: string }) {
  const { st, failed, refresh } = useCatchup(target)
  // "updated 3m ago" stays current.
  const [, tick] = useState(0)
  useEffect(() => {
    const iv = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(iv)
  }, [])
  const status = st?.status ?? (failed ? 'error' : 'loading')
  const bullets = st?.bullets ?? []
  // It stays put above the Actions list (which scrolls): a long one is clamped, More shows it all.
  const [more, setMore] = useState(false)
  const [over, setOver] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    const el = list.current
    setOver(!!el && !more && el.scrollHeight > el.clientHeight + 1)
  }, [bullets.join('\n'), more])
  const when = st?.updated_at ? (ago(st.updated_at) === 'now' ? 'updated just now' : `updated ${ago(st.updated_at)} ago`) : ''
  let body: ReactNode = null
  if (!st && !failed) body = <div className="cu-empty">Loading…</div>
  else if (status === 'unavailable')
    body = (
      <div className="cu-empty" data-testid="cu-unavailable">
        Catch up needs a coding agent on this computer (the claude CLI, Pi or OpenCode).
      </div>
    )
  else if (!bullets.length && status !== 'generating' && status !== 'error')
    body = (
      <div className="cu-empty" data-testid="cu-empty">
        {status === 'stale' ? 'Not written yet: it is written once the conversation settles.' : 'Nothing to catch up on yet.'}
      </div>
    )
  return (
    <section className="cu-sec cu-catchup" aria-label="Catch up" data-testid="cu-catchup" data-status={status}>
      <div className="cu-h">
        <span>CATCH UP</span>
        <span className="cu-hn cu-hname" data-testid="cu-updated">
          {name}
          {when ? ' · ' + when : ''}
        </span>
        {status === 'generating' && <span className="cu-spin" data-testid="cu-generating" role="status" aria-label="Writing the catch-up" />}
        <button type="button" className="cu-iconbtn" data-testid="cu-refresh" aria-label="Refresh the catch-up" title="Rewrite it now (it also rewrites itself as new messages arrive)" disabled={status === 'generating' || status === 'unavailable'} onClick={refresh}>
          <IconRefresh size={12} />
        </button>
      </div>
      {body}
      {bullets.length > 0 && status !== 'unavailable' && (
        <ul ref={list} className={'cu-bullets' + (status === 'stale' || status === 'generating' ? ' old' : '') + (more ? '' : ' clamp')} data-testid="cu-bullets">
          {bullets.map((b, i) => (
            <li key={i} data-testid="cu-bullet">
              <BoldText text={b} />
            </li>
          ))}
        </ul>
      )}
      {(over || more) && bullets.length > 0 && status !== 'unavailable' && (
        <button type="button" className="cu-linkbtn cu-cumore" data-testid="cu-more" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? 'Less' : 'More'}
        </button>
      )}
      {status === 'stale' && bullets.length > 0 && (
        <div className="cu-small" data-testid="cu-stale">
          New messages since: it rewrites itself shortly.
        </div>
      )}
      {status === 'error' && (
        <div className="cu-small cu-err" data-testid="cu-error" title={st?.error}>
          {st ? `Could not update it${st.error ? ': ' + st.error : ''}` : 'Could not load it'}
        </div>
      )}
    </section>
  )
}

/** The answer, sent with the version this card shows; a 409 is the request changed meanwhile. failed:
 *  also told when it did not go (to undo what the card showed). */
function useAnswer(onDone: () => void, onConflict: () => void) {
  const app = useApp()
  const [busy, setBusy] = useState(false)
  const run = (p: () => Promise<unknown>, after?: () => void, failed?: () => void) => {
    if (busy) return
    setBusy(true)
    p()
      .then(() => {
        after?.()
        onDone()
      })
      .catch((e) => {
        failed?.()
        if (e instanceof ApiError && e.status === 409) onConflict()
        else app.error(e)
      })
      .finally(() => setBusy(false))
  }
  return { busy, run }
}

/** How long a one-click answer waits before it goes, so Undo can take it back (the server has no undo). */
export const HOLD_MS = 5000

type Held = { label: string; at: number; timer: ReturnType<typeof setTimeout> | null }

/**
 * A one-click answer (a pick-one choice), held HOLD_MS before it is sent: the card shows it picked with
 * "Sent · Undo"; Undo takes it back. The card going away first (the pane closed, the person moved on,
 * the page hidden) sends it at once, so it is never lost; a request that changed or closed meanwhile
 * refuses it (409) and the list says "This changed — refreshed".
 */
function useHeldAnswer(r: Request, send: (label: string) => void, sendNow: (label: string) => void) {
  const [held, setHeld] = useState<Held | null>(null)
  const ref = useRef<Held | null>(null)
  const nowRef = useRef(sendNow)
  nowRef.current = sendNow
  const sendRef = useRef(send)
  sendRef.current = send
  const hold = (label: string) => {
    if (ref.current) return
    const h: Held = { label, at: Date.now(), timer: null }
    h.timer = setTimeout(() => {
      ref.current = null
      // Sending: still shown picked, no more Undo.
      setHeld({ ...h, timer: null })
      sendRef.current(label)
    }, HOLD_MS)
    ref.current = h
    setHeld(h)
  }
  const undo = () => {
    const h = ref.current
    if (!h) return
    if (h.timer) clearTimeout(h.timer)
    ref.current = null
    setHeld(null)
  }
  /** Drops what is shown as held (it went, or failed). */
  const clear = () => setHeld(null)
  useEffect(() => {
    const flush = () => {
      const h = ref.current
      if (!h || !h.timer) return
      clearTimeout(h.timer)
      h.timer = null
      ref.current = null
      nowRef.current(h.label)
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [r.id])
  return { held, hold, undo, clear }
}

/** "Sent · Undo" under a held answer, with what is left of the window drawn as a bar. */
function SentUndo({ held, onUndo }: { held: Held; onUndo: () => void }) {
  const undoRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    undoRef.current?.focus({ preventScroll: true })
  }, [])
  return (
    <div className="cu-sent" data-testid="cu-sent">
      <div className="cu-row">
        <span role="status" className="cu-sentt">
          Sent <span className="cu-sr">: {held.label}. Undo within 5 seconds</span>
        </span>
        {held.timer && (
          <>
            <span aria-hidden="true">·</span>
            <button ref={undoRef} type="button" className="cu-linkbtn cu-undo" data-testid="cu-undo" onClick={onUndo}>
              Undo
            </button>
          </>
        )}
      </div>
      {held.timer && (
        <div className="cu-prog cu-holdbar" aria-hidden="true">
          <span style={{ animationDuration: HOLD_MS + 'ms' }} />
        </div>
      )}
    </div>
  )
}

/** An optional note for the agent, behind "Add note": it goes with the answer (the agent reads it under
 *  the answer). ⌘↵ / Ctrl+↵ in it sends. */
function NoteField({ open, value, onOpen, onChange, onSubmit, disabled }: { open: boolean; value: string; onOpen: () => void; onChange: (v: string) => void; onSubmit: () => void; disabled?: boolean }) {
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (open) ta.current?.focus()
  }, [open])
  if (!open)
    return (
      <button type="button" className="cu-linkbtn cu-addnote" data-testid="cu-add-note" disabled={disabled} onClick={onOpen}>
        Add note
      </button>
    )
  return (
    <label className="cu-notel">
      <span className="cu-notelt">Note for the agent</span>
      <textarea
        ref={ta}
        className="cu-text cu-notet"
        data-testid="cu-note"
        rows={2}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            onSubmit()
          }
        }}
      />
    </label>
  )
}

/** What the phone's cards (Now, the dock) add to the pane's: the phone's look (full-width answers at least 48px tall, the choices past
 *  the first three and the pros and cons behind "+N more" / "Why?"), and a word on each answer. */
export type CardOpts = { phone?: boolean; onAnswered?: (said: string) => void; /** Under its row (Now): without its head and title (the row shows them). */ bare?: boolean }

/** An item's meta line, under its title (never a label above it): what kind, its task, when. */
function CardHead({ label, r, tone }: { label: string; r: Request; tone: 'wait' | 'work' }) {
  return (
    <div className="cu-ch">
      <span className={'cu-kind ' + tone}>{label}</span>
      {r.source === 'chief' && (
        <span className="cu-chief" data-testid="request-chief-confirm" title="minbox asks you to confirm an action of Chief's; it runs only if you approve">
          Chief wants to…
        </span>
      )}
      <span className="cu-task">{r.task_title ?? ''}</span>
      <span>{ago(r.created_at)}</span>
    </div>
  )
}

const isMacKeys = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

export function QuestionCard({ r, onDone, onConflict, phone, onAnswered, bare }: { r: Request; onDone: () => void; onConflict: () => void } & CardOpts) {
  const app = useApp()
  const { busy, run } = useAnswer(onDone, onConflict)
  // The phone's card: the first three choices (the recommended one among them), the rest and every
  // choice's pros and cons behind "+N more" / "Why?".
  const [more, setMore] = useState(false)
  const [why, setWhy] = useState(false)
  const style = r.style ?? (r.multi ? 'multi' : 'single')
  const recLabel = r.choices.find((c) => c.recommended)?.label ?? (r.recommended && r.choices.some((c) => c.label === r.recommended) ? r.recommended : undefined)
  const [picked, setPicked] = useState<string[]>([])
  const [text, setText] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState('')
  const said = (a: { selected?: string[]; text?: string }) => a.text ?? (a.selected ?? []).join(', ')
  const body = (a: { selected?: string[]; text?: string }) => ({ id: r.id, ...a, ...(note.trim() ? { note: note.trim() } : {}), version: r.version })
  const answer = (a: { selected?: string[]; text?: string }, failed?: () => void) =>
    run(
      () => requestsApi.answer([body(a)]),
      onAnswered && (() => onAnswered(said(a))),
      failed,
    )
  // A pick-one choice without a note: held, then sent (Undo in between); sent at once when the card goes.
  const held = useHeldAnswer(
    r,
    (label) => answer({ selected: [label] }, () => held.clear()),
    (label) => {
      requestsApi.answer([{ id: r.id, selected: [label], version: r.version }]).then(
        () => {
          onAnswered?.(label)
          onDone()
        },
        (e) => (e instanceof ApiError && e.status === 409 ? onConflict() : app.error(e)),
      )
    },
  )
  const holding = !!held.held
  const autoAt = autoAtMs(r)
  const PH_MAX = 3
  const choices = phone && !more && r.choices.length > PH_MAX + 1 ? r.choices.slice(0, PH_MAX) : r.choices
  const hidden = r.choices.length - choices.length
  const hasWhy = !!phone && (!!r.body?.trim() || !!r.recommended_reason || r.choices.some((c) => (c.pros?.length ?? 0) > 0 || (c.cons?.length ?? 0) > 0 || !!c.description))
  const showWhy = !phone || why
  // With the note open a pick-one choice only selects; Send (or ⌘↵) sends it with the note.
  const explicit = style === 'multi' || style === 'text' || noteOpen
  const canSend = !busy && !holding && (style === 'text' ? !!text.trim() : picked.length > 0)
  const send = () => {
    if (!canSend) return
    answer(style === 'text' ? { text: text.trim() } : { selected: picked })
  }
  const pick = (label: string) => {
    if (style === 'multi') return setPicked((p) => (p.includes(label) ? p.filter((x) => x !== label) : [...p, label]))
    if (noteOpen) return setPicked([label])
    held.hold(label)
  }
  const undo = () => {
    const label = held.held?.label
    held.undo()
    // Focus back on the choice it took, so the keyboard picks up where it was.
    if (label) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.cu-card[data-request="${CSS.escape(r.id)}"] [data-testid="cu-choice"][data-label="${CSS.escape(label)}"]`)?.focus())
  }
  const sendKey = isMacKeys ? '⌘↵' : 'Ctrl+↵'
  return (
    <article className={'cu-card' + (phone ? ' ph' : '') + (bare ? ' bare' : '')} data-testid="cu-question" data-request={r.id} data-version={r.version ?? ''} data-style={style} data-held={holding || undefined} aria-label={`Question: ${r.title}`}>
      {!bare && <h3 className="cu-title">{r.title}</h3>}
      {!bare && <CardHead label="Question" r={r} tone="wait" />}
      {r.chief_proposal && <ChiefProposalBar r={r} onDone={onDone} />}
      {r.body?.trim() && showWhy && (
        <p className="cu-body">
          <BoldText text={r.body.trim()} />
        </p>
      )}
      {style !== 'text' &&
        choices.map((c) => {
          const rec = c.label === recLabel
          const on = held.held ? held.held.label === c.label : picked.includes(c.label)
          const inner = (
            <>
              <span className="cu-cl">
                {style === 'multi' && <input type="checkbox" tabIndex={-1} readOnly checked={on} aria-hidden="true" />}
                <span className="cu-clt">{c.label}</span>
                {rec && (
                  <span className="cu-rec" data-testid="cu-recommended">
                    Recommended
                  </span>
                )}
              </span>
              {c.description && showWhy && <span className="cu-why">{c.description}</span>}
              {rec && r.recommended_reason && showWhy && (
                <span className="cu-why" data-testid="cu-recommended-reason">
                  Why: {r.recommended_reason}
                </span>
              )}
              {showWhy && ((c.pros?.length ?? 0) > 0 || (c.cons?.length ?? 0) > 0) && (
                <span className="cu-pc">
                  {c.pros?.slice(0, 1).map((p, i) => (
                    <Fragment key={'p' + i}>
                      <span aria-hidden="true" className="cu-pro">
                        +
                      </span>
                      <span>
                        <span className="cu-sr">Pro: </span>
                        {p}
                      </span>
                    </Fragment>
                  ))}
                  {c.cons?.slice(0, 1).map((p, i) => (
                    <Fragment key={'c' + i}>
                      <span aria-hidden="true" className="cu-con">
                        −
                      </span>
                      <span>
                        <span className="cu-sr">Con: </span>
                        {p}
                      </span>
                    </Fragment>
                  ))}
                </span>
              )}
            </>
          )
          return (
            <button
              key={c.label}
              type="button"
              className={'cu-choice' + (rec ? ' rec' : '') + (on ? ' on' : '')}
              data-testid="cu-choice"
              data-label={c.label}
              role={style === 'multi' ? 'checkbox' : undefined}
              aria-checked={style === 'multi' ? on : undefined}
              aria-pressed={style !== 'multi' ? on : undefined}
              disabled={busy || (holding && !on)}
              title={style === 'multi' ? 'Tick it, then Send' : noteOpen ? 'Pick it, then Send' : 'Answer with this option (Undo for 5 seconds)'}
              onClick={() => !holding && pick(c.label)}
            >
              {inner}
            </button>
          )
        })}
      {(hidden > 0 || hasWhy) && (
        <div className="cu-row cu-more">
          {hidden > 0 && (
            <button type="button" className="cu-linkbtn" data-testid="cu-more-choices" onClick={() => setMore(true)}>
              +{hidden} more
            </button>
          )}
          {hasWhy && (
            <button type="button" className="cu-linkbtn" data-testid="cu-why" aria-expanded={why} onClick={() => setWhy(!why)}>
              {why ? 'Less' : 'Why?'}
            </button>
          )}
        </div>
      )}
      {style === 'text' && <textarea className="cu-text" data-testid="cu-text" aria-label="Your answer" rows={3} placeholder="Your answer…" value={text} onChange={(e) => setText(e.target.value)} />}
      {held.held && <SentUndo held={held.held} onUndo={undo} />}
      {!holding && style !== 'text' && <NoteField open={noteOpen} value={note} disabled={busy} onOpen={() => setNoteOpen(true)} onChange={setNote} onSubmit={send} />}
      {!holding && explicit && (
        <div className="cu-row">
          <button type="button" className="cu-btn pri" data-testid="cu-send" disabled={!canSend} title={`Send (${sendKey} in the note)`} onClick={send}>
            Send
          </button>
          {style === 'single' && !picked.length && <span className="cu-hint">Pick an option, then Send</span>}
        </div>
      )}
      {autoAt !== null && recLabel && !holding && <AutoBar r={r} at={autoAt} label={recLabel} onDone={onDone} onConflict={onConflict} />}
    </article>
  )
}

/** The design's full countdown (5 minutes from when it was asked). */
const AUTO_SPAN = 300

function AutoBar({ r, at, label, onDone, onConflict }: { r: Request; at: number; label: string; onDone: () => void; onConflict: () => void }) {
  const { busy, run } = useAnswer(onDone, onConflict)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [])
  const left = Math.max(0, Math.round((at - now) / 1000))
  const pct = Math.min(100, Math.round((left / AUTO_SPAN) * 100))
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <div className="cu-auto" data-testid="cu-auto">
      <div className="cu-prog" role="progressbar" aria-label="Time until the recommended option is used" aria-valuemin={0} aria-valuemax={AUTO_SPAN} aria-valuenow={left}>
        <span style={{ width: pct + '%' }} />
      </div>
      <div className="cu-row">
        <span className="cu-autot">
          Goes ahead with <b>{label}</b> in{' '}
          <span className="cu-mono" data-testid="cu-countdown">
            {mmss}
          </span>
        </span>
        <button type="button" className="cu-btn" data-testid="cu-wait" disabled={busy} title="Stop the countdown. The agent waits for your answer" onClick={() => run(() => requestsApi.wait(r.id, r.version))}>
          Wait for me
        </button>
      </div>
    </div>
  )
}

/** A request's body as Markdown, clamped to a few lines with More / Less when it is longer. */
function ClampedBody({ text }: { text: string }) {
  const [more, setMore] = useState(false)
  const [over, setOver] = useState(false)
  const el = useRef<HTMLDivElement>(null)
  const html = useMemo(() => renderMarkdown(text), [text])
  useLayoutEffect(() => {
    const e = el.current
    setOver(!!e && !more && e.scrollHeight > e.clientHeight + 1)
  }, [html, more])
  return (
    <>
      <div ref={el} className={'md cu-body cu-md' + (more ? '' : ' clamp')} data-testid="cu-confirm-body" dangerouslySetInnerHTML={{ __html: html }} />
      {(over || more) && (
        <button type="button" className="cu-linkbtn cu-cumore" data-testid="cu-confirm-more" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? 'Less' : 'More'}
        </button>
      )}
    </>
  )
}

export function ConfirmCard({ r, onDone, onConflict, phone, onAnswered, bare }: { r: Request; onDone: () => void; onConflict: () => void } & CardOpts) {
  const app = useApp()
  const { busy, run } = useAnswer(onDone, onConflict)
  const said = (w: string) => (onAnswered ? () => onAnswered(w) : undefined)
  const label = r.kind === 'command' ? 'Command' : r.kind === 'approval' ? 'Approval' : 'To confirm'
  const say = r.kind === 'command' ? r.title || 'Run this command?' : r.title
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState('')
  const n = note.trim()
  // An approval's two answers, as the server names its choices (Approve / Reject).
  const approveLabel = r.choices.find((c) => /^approve/i.test(c.label))?.label ?? 'Approve'
  const rejectLabel = r.choices.find((c) => /^reject/i.test(c.label))?.label ?? 'Reject'
  const word = (l: string) => (l === approveLabel ? 'Approved' : l === rejectLabel ? 'Rejected' : l)
  const answer = (l: string, failed?: () => void) => run(() => requestsApi.answer([{ id: r.id, selected: [l], ...(n ? { note: n } : {}), version: r.version }]), said(word(l)), failed)
  // An approval without a note is held 5 s (Sent · Undo), as a one-click question choice is.
  const held = useHeldAnswer(
    r,
    (l) => answer(l, () => held.clear()),
    (l) => {
      requestsApi.answer([{ id: r.id, selected: [l], version: r.version }]).then(
        () => {
          onAnswered?.(word(l))
          onDone()
        },
        (e) => (e instanceof ApiError && e.status === 409 ? onConflict() : app.error(e)),
      )
    },
  )
  const holding = !!held.held
  const decideApproval = (l: string) => (n ? answer(l) : held.hold(l))
  // A command is decided on its message (no note there): the note follows as the person's message on its task.
  const decide = (allow: boolean) =>
    run(async () => {
      await v3.decideCommands(r.message_id, allow ? { allow: [r.command_id!] } : { deny: [r.command_id!] })
      if (n) await v3.send(r.session_id, { words: n, task_id: r.task_id || undefined }, r.thread_id || undefined)
    }, said(allow ? 'Allowed' : 'Denied'))
  const gotIt = () => answer('Done')
  const undo = () => {
    const l = held.held?.label
    held.undo()
    if (l) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.cu-card[data-request="${CSS.escape(r.id)}"] [data-label="${CSS.escape(l)}"]`)?.focus())
  }
  const pressed = (l: string) => held.held?.label === l
  return (
    <article className={'cu-card' + (phone ? ' ph' : '') + (bare ? ' bare' : '')} data-testid="cu-confirm" data-request={r.id} data-kind={r.kind} data-version={r.version ?? ''} data-held={holding || undefined} aria-label={`${label}: ${say}`}>
      {!bare && (
        <p className="cu-body cu-say">
          <BoldText text={say} />
        </p>
      )}
      {!bare && <CardHead label={label} r={r} tone="work" />}
      {r.chief_proposal && <ChiefProposalBar r={r} onDone={onDone} />}
      {r.kind !== 'command' && r.body?.trim() && <ClampedBody text={r.body.trim()} />}
      {r.kind === 'command' && r.command && (
        <pre className="cu-cmd" data-testid="cu-command">
          {r.command}
        </pre>
      )}
      {noteOpen && !holding && <NoteField open value={note} disabled={busy} onOpen={() => {}} onChange={setNote} onSubmit={() => (r.kind === 'action' ? gotIt() : undefined)} />}
      {held.held && <SentUndo held={held.held} onUndo={undo} />}
      <div className={'cu-row end' + (phone ? ' cu-fill' : '')}>
        {!noteOpen && !holding && <NoteField open={false} value="" disabled={busy} onOpen={() => setNoteOpen(true)} onChange={() => {}} onSubmit={() => {}} />}
        {r.kind === 'command' ? (
          <>
            <button type="button" className="cu-btn bad" data-testid="cu-deny" disabled={busy || !r.command_id} onClick={() => decide(false)}>
              Deny
            </button>
            <button type="button" className="cu-btn pri" data-testid="cu-allow" disabled={busy || !r.command_id} onClick={() => decide(true)}>
              Allow
            </button>
          </>
        ) : r.kind === 'approval' ? (
          <>
            <button type="button" className={'cu-btn bad' + (pressed(rejectLabel) ? ' on' : '')} data-testid="cu-reject" data-label={rejectLabel} aria-pressed={pressed(rejectLabel)} disabled={busy || (holding && !pressed(rejectLabel))} title={n ? 'Reject, with your note' : 'Reject (Undo for 5 seconds)'} onClick={() => !holding && decideApproval(rejectLabel)}>
              {rejectLabel}
            </button>
            <button type="button" className={'cu-btn pri' + (pressed(approveLabel) ? ' on' : '')} data-testid="cu-approve" data-label={approveLabel} aria-pressed={pressed(approveLabel)} disabled={busy || (holding && !pressed(approveLabel))} title={n ? 'Approve, with your note' : 'Approve (Undo for 5 seconds)'} onClick={() => !holding && decideApproval(approveLabel)}>
              {approveLabel}
            </button>
          </>
        ) : (
          <button type="button" className="cu-btn" data-testid="cu-gotit" disabled={busy} title="Got it: answers Done" onClick={gotIt}>
            Got it
          </button>
        )}
      </div>
    </article>
  )
}
