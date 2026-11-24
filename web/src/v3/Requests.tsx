// The person's side of requests (requests.ts): the tray above an agent's composer, the Inbox's
// Requests section, the short line a message keeps in the history, and the badges.
//
// The tray (and each agent's group in the Inbox) shows one request at a time, with a pager ‹ 2/3 › in
// its header line. Questions, actions and approvals are answered in place as drafts, and one Send sends
// them; a command is allowed or denied at once; Skip closes a request at once. A pick on a pick-one
// question (or Accept recommended, Approve/Reject, Done/Can't on the last open action) moves on to the
// next unanswered request; pick-any and free-text ones move on with Next (or Enter). After the last one
// a short review says what goes, with Send.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Answer, Message, Session } from '../api'
import { answerIsEmpty } from '../components/QuestionCard'
import { RunCommandsCard } from '../components/RunCommandsCard'
import { IconBack, IconCheck, IconCheckSquare, IconChevronDown, IconChevronRight, IconPanelBottom, IconPanelRight, IconSquare } from '../components/icons'
import { useApp } from '../lib/app'
import { isMac } from '../lib/format'
import { renderMarkdown } from '../lib/markdown'
import { short, type V3Message } from './data'
import { useNav } from './parts'
import { outcomeOf, preselect, requestCounts, requestQuestion, revealRequest, sendDrafts, skipRequests, useRequestDrafts, type Request } from './requestData'
import './requests.css'

const KIND_LABEL: Record<Request['kind'], string> = { question: 'Question', command: 'Command', action: 'To do', approval: 'Approval' }

/** Command requests of one message as the message their card decides on (the card names the commands
 *  by id: Allow all and Stop act on them together, as they run one after another). */
function commandMessage(rs: Request[]): Message {
  const first = rs[0]!
  return { id: first.message_id, thread_id: first.thread_id, run_commands: rs.flatMap((r) => (r.run ? [r.run] : [])) } as unknown as Message
}

/** The requests in order, a message's commands together (one page), and a message's actions of one
 *  checklist together (one list, one Skip). */
function groupRequests(reqs: Request[]): Request[][] {
  const out: Request[][] = []
  const byKey = new Map<string, Request[]>()
  for (const r of reqs) {
    const k = r.kind === 'command' ? 'c:' + r.message_id : r.kind === 'action' ? 'a:' + r.message_id + ':' + (r.meta?.group ?? '') : ''
    if (!k) {
      out.push([r])
      continue
    }
    const g = byKey.get(k)
    if (g) g.push(r)
    else {
      const ng = [r]
      byKey.set(k, ng)
      out.push(ng)
    }
  }
  return out
}

type Drafts = ReturnType<typeof useRequestDrafts>

/** A page is answered when its commands are decided, or every request on it has a draft. */
function pageAnswered(g: Request[], d: Drafts): boolean {
  if (g[0]!.kind === 'command') return g.every((r) => r.status !== 'open')
  return g.every((r) => !!d.get(r))
}

/** What a page's draft (or a command's decision) says, in a few words, for the review. */
function pageAnswer(g: Request[], d: Drafts): string {
  if (g[0]!.kind === 'command') return g.every((r) => r.status !== 'open') ? g.map(outcomeOf).join(' · ') : ''
  return g
    .map((r) => {
      const a = d.get(r)
      if (!a) return ''
      return [...(a.selected ?? []), a.other, a.text].filter((v) => v && String(v).trim()).join(', ') || (a.note?.trim() ? 'note' : '')
    })
    .filter(Boolean)
    .join(' · ')
}

function pageTitle(g: Request[]): string {
  const r = g[0]!
  if (r.kind === 'command') return g.map((x) => x.command || x.title).join(' · ')
  if (r.kind === 'action') return g.map((x) => x.title).join(' · ')
  return r.title
}

const inField = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')

const SUMMARY = '\u0000review'
const pageKey = (g: Request[]) => g[0]!.id

/** One-at-a-time paging over a set of requests: which page shows, what is answered, Send. The page
 *  is kept by its first request's id, so it stays put while requests come and go; when it goes (sent,
 *  skipped, withdrawn) the next unanswered one at its place shows, or the review once all are answered. */
function usePager(reqs: Request[], onSent?: (n: number) => void) {
  const app = useApp()
  const drafts = useRequestDrafts()
  const pages = groupRequests(reqs)
  const n = pages.length
  const answered = pages.map((g) => pageAnswered(g, drafts))
  const answerable = reqs.filter((r) => r.kind !== 'command' && r.status === 'open')
  const drafted = answerable.filter((r) => drafts.get(r))
  const canReview = n > 1 && drafted.length > 0
  const [cur, setCur] = useState<string | null>(null)
  const last = useRef(0)
  const [busy, setBusy] = useState(false)
  /** The current question's pick by number (the 1–9 keys). */
  const pick = useRef<((i: number) => void) | null>(null)

  /** The first unanswered page from `from` on (wrapping), other than `not`; -1 when none. */
  const openFrom = (from: number, not = -1) => {
    for (let k = 0; k < n; k++) {
      const i = (from + k) % n
      if (i !== not && !answered[i]) return i
    }
    return -1
  }
  let idx: number
  if (cur === SUMMARY && canReview) idx = n
  else {
    idx = cur && cur !== SUMMARY ? pages.findIndex((g) => pageKey(g) === cur) : -1
    if (idx < 0) {
      const from = Math.max(0, Math.min(last.current, n - 1))
      const o = n ? openFrom(from) : -1
      idx = o >= 0 ? o : cur !== null && canReview ? n : from
    }
  }
  const review = idx >= n && n > 0
  const key = review ? SUMMARY : n ? pageKey(pages[idx]!) : null
  useEffect(() => {
    last.current = idx
    if (key !== null && key !== cur) setCur(key)
  })

  const go = (i: number) => {
    if (i >= n) {
      if (canReview || n > 1) setCur(SUMMARY)
    } else if (i >= 0) setCur(pageKey(pages[i]!))
  }
  const hasNext = idx < n - 1 || (idx === n - 1 && canReview)
  const send = () => {
    if (busy) return
    setBusy(true)
    sendDrafts(answerable)
      .then((k) => {
        app.toast(k > 1 ? `${k} answers sent` : 'Answer sent')
        onSent?.(k)
      })
      .catch(app.error)
      .finally(() => setBusy(false))
  }
  const p = {
    pages,
    pick,
    n,
    idx,
    review,
    answered,
    answerable,
    drafted,
    drafts,
    busy,
    hasNext,
    go,
    prev: () => go(Math.max(0, idx - 1)),
    next: () => (hasNext ? go(idx + 1) : undefined),
    /** On to the next unanswered page (after this one, wrapping); the review when none is left. */
    advance: () => {
      if (n <= 1) return
      const o = openFrom((idx + 1) % n, idx)
      if (o >= 0) go(o)
      else setCur(SUMMARY)
    },
    reveal: (id: string) => {
      const i = pages.findIndex((g) => g.some((r) => r.id === id))
      if (i >= 0) go(i)
      return i >= 0
    },
    send,
    /** The keys, on the whole tray (or Inbox group): ←/→ page, 1–9 pick, ⌘↵ send; not while typing. */
    keys: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && drafted.length) {
        e.preventDefault()
        send()
        return
      }
      if (inField(e.target) || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'ArrowLeft') go(Math.max(0, idx - 1))
        else if (hasNext) go(idx + 1)
      } else if (/^[1-9]$/.test(e.key) && pick.current) {
        e.preventDefault()
        e.stopPropagation()
        pick.current(Number(e.key) - 1)
      }
    },
    clear: () => drafted.forEach((r) => drafts.clear(r)),
    skip: (rs: Request[]) =>
      void skipRequests(rs)
        .then(() => app.toast(rs.length > 1 ? `Skipped ${rs.length}; the agent is told` : 'Skipped; the agent is told'))
        .catch(app.error),
  }
  return p
}
type Pager = ReturnType<typeof usePager>

/** ‹ 2/3 › and a dot per page (filled once answered). The arrows are aria-disabled at the ends, not
 *  disabled: a disabled button drops the focus, and the ←/→ keys with it. */
function PagerNav({ p }: { p: Pager }) {
  if (p.n <= 1) return null
  return (
    <span className="rq-pager" data-testid="request-pager">
      <button type="button" className="rq-pg" data-testid="request-prev" aria-label="Previous request" title="Previous (←)" aria-disabled={p.idx === 0 || p.n === 0} onClick={p.prev}>
        <IconBack size={14} />
      </button>
      <span className="rq-pos" data-testid="request-pos" aria-live="polite">
        {p.review ? 'Review' : `${p.idx + 1}/${p.n}`}
      </span>
      <button type="button" className="rq-pg" data-testid="request-next" aria-label="Next request" title="Next (→)" aria-disabled={!p.hasNext} onClick={p.next}>
        <IconChevronRight size={14} />
      </button>
      {p.n <= 12 && (
        <span className="rq-dots" data-testid="request-dots">
          {p.pages.map((g, i) => (
            <button
              type="button"
              key={pageKey(g)}
              className={'rq-dot' + (p.answered[i] ? ' on' : '') + (i === p.idx ? ' cur' : '')}
              data-testid="request-dot"
              data-answered={p.answered[i] ? 'true' : 'false'}
              aria-label={`Request ${i + 1}${p.answered[i] ? ', answered' : ''}`}
              aria-current={i === p.idx ? 'step' : undefined}
              onClick={() => p.go(i)}
            />
          ))}
        </span>
      )}
    </span>
  )
}

/** The current page's kind, whether it blocks, and its task (in the header line). */
function PageMeta({ p, showTask = true }: { p: Pager; showTask?: boolean }) {
  const nav = useNav()
  if (p.review) {
    const left = p.answered.filter((x) => !x).length
    return (
      <span className="rq-meta" data-testid="request-meta">
        <span className="rq-kind">Review</span>
        <span className="rq-mtxt">{left ? `${left} not answered` : 'all answered'}</span>
      </span>
    )
  }
  const g = p.pages[p.idx]
  if (!g) return null
  const r = g[0]!
  return (
    <span className="rq-meta" data-testid="request-meta">
      <span className={'rq-kind k-' + r.kind}>{KIND_LABEL[r.kind]}</span>
      {!g.some((x) => x.blocking) && (
        <span className="rq-nb" title="The agent's work does not wait on it">
          not blocking
        </span>
      )}
      {showTask && r.task_id && (
        <button type="button" className="rq-task" title={'Open the task: ' + (r.task_title || r.task_id)} onClick={() => nav.task(r.task_id, r.message_id)}>
          {short(r.task_title || r.task_id, 80)}
        </button>
      )}
    </span>
  )
}

/** "1 of 3 answered" and Send (on every page while something is drafted). */
function SendBar({ p, big }: { p: Pager; big?: boolean }) {
  const d = p.drafted.length
  if (!d) return null
  return (
    <span className={'rq-bar' + (big ? ' big' : '')} data-testid="answer-bar">
      <span className="rq-bar-n">
        {d} of {p.answerable.length} answered
      </span>
      {big && (
        <button type="button" className="rq-a" onClick={p.clear}>
          Clear
        </button>
      )}
      <button type="button" className="v-btn pri rq-send" data-testid="requests-send" disabled={p.busy} autoFocus={big} onClick={p.send} title={`Send the picked answers (${isMac() ? '⌘↵' : 'Ctrl+Enter'})`}>
        Send {d > 1 ? `${d} answers` : 'answer'}
      </button>
    </span>
  )
}


/** The current page (or the review); it keeps the focus when a page change takes it away. */
function RequestPage({ p, phone, testid }: { p: Pager; phone?: boolean; testid: string }) {
  const box = useRef<HTMLDivElement>(null)
  const pick = p.pick
  const g = p.review ? null : p.pages[p.idx]
  const key = g ? pageKey(g) : SUMMARY
  const first = useRef(true)
  // A page change unmounts what had focus: keep it in the pager so the keys go on working.
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const a = document.activeElement
    if (!a || a === document.body) box.current?.focus({ preventScroll: true })
  }, [key])
  // A pick shows for a moment before the next page comes.
  const timer = useRef<number | undefined>(undefined)
  const advance = useRef(p.advance)
  advance.current = p.advance
  const shown = useRef(key)
  shown.current = key
  useEffect(() => () => window.clearTimeout(timer.current), [])
  // Only from the page that was answered: if it went meanwhile (a command that ran, a request sent from
  // elsewhere), the pager has moved on already.
  const soon = () => {
    window.clearTimeout(timer.current)
    const from = key
    timer.current = window.setTimeout(() => {
      if (shown.current === from) advance.current()
    }, 160)
  }
  pick.current = null
  const foot = (
    <>
      {p.n > 1 && g && <NextBtn p={p} />}
      <SendBar p={p} />
    </>
  )
  return (
    <div
      ref={box}
      tabIndex={-1}
      className="rq-body"
      data-testid={testid}
    >
      {p.review ? (
        <Review p={p} />
      ) : g ? (
        <div
          key={key}
          className="rq-item"
          data-testid="request"
          data-request={g[0]!.id}
          data-requests={g.map((x) => x.id).join(' ')}
          data-kind={g[0]!.kind}
          data-blocking={g.some((x) => x.blocking) ? 'true' : 'false'}
        >
          {g[0]!.kind === 'command' ? (
            <>
              <RunCommandsCard
                m={commandMessage(g)}
                phone={phone}
                inline
                onDecided={(b) => {
                  const ids = new Set([...(b.allow ?? []), ...(b.deny ?? [])])
                  if (g.every((x) => !x.run || x.run.state !== 'pending' || ids.has(x.run.id))) soon()
                }}
              />
              {p.drafted.length > 0 && (
                <div className="rq-foot">
                  <span className="rq-sp" />
                  {foot}
                </div>
              )}
            </>
          ) : g[0]!.kind === 'action' ? (
            <ActionPage g={g} p={p} onAnswered={soon} foot={foot} />
          ) : (
            <QuestionPage r={g[0]!} p={p} phone={phone} onPicked={soon} pickRef={pick} foot={foot} />
          )}
        </div>
      ) : null}
    </div>
  )
}

function NextBtn({ p }: { p: Pager }) {
  if (!p.hasNext) return null
  return (
    <button type="button" className="rq-a rq-next" data-testid="request-next-page" onClick={p.next}>
      Next ›
    </button>
  )
}

/** After the last page: what goes with Send, each line back to its page. */
function Review({ p }: { p: Pager }) {
  return (
    <div className="rq-review" data-testid="request-review">
      <ol className="rq-rv-list">
        {p.pages.map((g, i) => {
          const a = pageAnswer(g, p.drafts)
          return (
            <li key={pageKey(g)}>
              <button type="button" className="rq-rv-i" data-testid="request-review-item" data-answered={p.answered[i] ? 'true' : 'false'} onClick={() => p.go(i)}>
                <span aria-hidden="true" className={'rq-dot' + (p.answered[i] ? ' on' : '')} />
                <span className="t">{pageTitle(g)}</span>
                <span className="o">{a ? '→ ' + a : 'not answered'}</span>
              </button>
            </li>
          )
        })}
      </ol>
      <div className="rq-foot">
        <span className="rq-sp" />
        <SendBar p={p} big />
      </div>
    </div>
  )
}

function contextParts(ctx: string | undefined): { prose: string; meta: string[] } {
  const prose: string[] = []
  const meta: string[] = []
  for (const l of (ctx ?? '').split('\n')) {
    if (/^\s*(Stopped|Holds up|Replaces)\s*:/i.test(l)) meta.push(l.trim())
    else prose.push(l)
  }
  return { prose: prose.join('\n').trim(), meta }
}

const enterOnly = (e: React.KeyboardEvent) => e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing

/** A question (or an approval) as a compact page: the prompt, the choices as rows (a description on
 *  the same line, cut, whole in the tooltip), one row of actions. */
function QuestionPage({ r, p, phone, onPicked, pickRef, foot }: { r: Request; p: Pager; phone?: boolean; onPicked: () => void; pickRef: React.MutableRefObject<((i: number) => void) | null>; foot: ReactNode }) {
  const q = requestQuestion(r)
  const draft = p.drafts.get(r)
  const [noteOpen, setNoteOpen] = useState(!!draft?.note)
  const [otherOpen, setOtherOpen] = useState(!!draft?.other)
  const a: Answer = draft ?? { key: q.key }
  const choices = q.choices ?? []
  const multi = q.kind === 'multi'
  const picked = a.selected ?? []
  const recommended = choices.filter((c) => c.recommended).map((c) => c.label)
  const recommendedPick = multi ? recommended : recommended.slice(0, 1)
  const hasPick = picked.length > 0 || !!a.other?.trim()
  const isRecommendedPick = !a.other?.trim() && picked.length === recommendedPick.length && recommendedPick.every((l) => picked.includes(l))
  const showRecommended = recommended.length > 0 && !isRecommendedPick
  const update = (patch: Partial<Answer>) => p.drafts.set(r, { ...a, skipped: false, ...patch, key: q.key })
  const toggle = (label: string) => {
    if (multi) {
      const sel = new Set(picked)
      if (sel.has(label)) sel.delete(label)
      else sel.add(label)
      update({ selected: [...sel] })
      return
    }
    const on = picked.includes(label)
    update({ selected: on ? [] : [label], other: '' })
    if (!on) {
      setOtherOpen(false)
      onPicked()
    }
  }
  if (q.kind !== 'text') pickRef.current = (i) => choices[i] && toggle(choices[i]!.label)
  const { prose, meta } = contextParts(q.context)
  const confirm = () => {
    if (!answerIsEmpty(p.drafts.get(r))) onPicked()
  }
  return (
    <div className="rq-q" data-testid="question" data-open="true">
      <div className="rq-card" data-testid="question-card" data-question-key={q.key} data-state={answerIsEmpty(draft) ? 'Open' : 'Draft'}>
        <div className="rq-q-t" data-testid="question-text">
          {q.prompt}
          {q.kind !== 'single' && <span className="rq-q-k">{multi ? 'pick any' : 'free text'}</span>}
        </div>
        {prose && <div className="md rq-q-p" dangerouslySetInnerHTML={{ __html: renderMarkdown(prose) }} />}
        {meta.map((m) => (
          <div key={m} className="rq-q-p rq-q-m" title={m}>
            {m}
          </div>
        ))}
        {(q.kind === 'single' || multi) && (
          <div role={multi ? 'group' : 'radiogroup'} aria-label={q.prompt} className="rq-chs">
            {choices.map((c, i) => {
              const on = picked.includes(c.label)
              return (
                <button
                  type="button"
                  key={c.label}
                  role={multi ? 'checkbox' : 'radio'}
                  aria-checked={on}
                  aria-label={c.label}
                  title={c.description ? `${c.label} — ${c.description}` : undefined}
                  data-testid="choice"
                  className={'rq-ch' + (on ? ' on' : '')}
                  onClick={() => toggle(c.label)}
                >
                  <span aria-hidden="true" className={'rq-ch-ic' + (multi ? ' sq' : '')}>
                    {multi ? on ? <IconCheckSquare size={15} /> : <IconSquare size={15} /> : on ? <IconCheck size={11} strokeWidth={3.25} /> : null}
                  </span>
                  <span className="rq-ch-t">
                    <span className="rq-ch-l">{c.label}</span>
                    {c.recommended && <small className="rq-rec">Recommended</small>}
                    {c.settled && <small className="rq-set">decided</small>}
                    {c.description && <span className="rq-ch-d">{c.description}</span>}
                  </span>
                  {!phone && i < 9 && (
                    <kbd className="rq-key" aria-hidden="true">
                      {i + 1}
                    </kbd>
                  )}
                </button>
              )
            })}
            {(otherOpen || !!a.other) && (
              <label className="rq-other" data-testid="choice-other">
                <span aria-hidden="true" className="rq-ch-ic dash" />
                <input
                  aria-label="Other answer"
                  autoFocus={otherOpen && !a.other}
                  placeholder={multi ? 'Other…' : 'Other… (Enter to confirm)'}
                  value={a.other ?? ''}
                  onChange={(e) => update({ other: e.target.value, selected: e.target.value && !multi ? [] : a.selected })}
                  onKeyDown={(e) => {
                    if (!enterOnly(e)) return
                    e.preventDefault()
                    confirm()
                  }}
                />
              </label>
            )}
          </div>
        )}
        {q.kind === 'text' && (
          <textarea
            value={a.text ?? ''}
            onChange={(e) => update({ text: e.target.value })}
            onKeyDown={(e) => {
              if (!enterOnly(e)) return
              e.preventDefault()
              confirm()
            }}
            placeholder={(q.recommended_text ? `Suggested: ${q.recommended_text}` : 'Your answer…') + ' (Enter for next, Shift+Enter for a new line)'}
            rows={2}
            data-testid="question-text-input"
            className="rq-text"
          />
        )}
        {q.kind !== 'text' && q.recommended_text && <div className="rq-q-p rq-sug">Suggested: {q.recommended_text}</div>}
        {noteOpen && (
          <input value={a.note ?? ''} autoFocus={!a.note} onChange={(e) => update({ note: e.target.value })} placeholder="Note for the agent…" data-testid="question-note" className="rq-note" />
        )}
        <div className="rq-foot">
          {(q.kind === 'single' || multi) && !otherOpen && !a.other && (
            <button type="button" className="rq-a" data-testid="choice-other-open" onClick={() => setOtherOpen(true)}>
              Other…
            </button>
          )}
          {!noteOpen && (
            <button type="button" className="rq-a" data-testid="add-note" onClick={() => setNoteOpen(true)}>
              Add note
            </button>
          )}
          {showRecommended && (
            <button
              type="button"
              className="rq-a"
              data-testid="accept-recommended"
              onClick={() => {
                update({ selected: recommendedPick, other: '' })
                setOtherOpen(false)
                if (!multi) onPicked()
              }}
            >
              {hasPick ? 'Switch to recommended' : 'Accept recommended'}
            </button>
          )}
          <button type="button" className="rq-a" data-testid="skip-question" title="Don't answer this one: it closes now, and the agent is told it was skipped (it goes on with its own judgment)" onClick={() => p.skip([r])}>
            Skip
          </button>
          <span className="rq-sp" />
          {foot}
        </div>
      </div>
    </div>
  )
}

/** A checklist of actions: each Done or Can't do it (drafts), a note, one Skip for them all. */
function ActionPage({ g, p, onAnswered, foot }: { g: Request[]; p: Pager; onAnswered: () => void; foot: ReactNode }) {
  const last = g[g.length - 1]!
  const [noteOpen, setNoteOpen] = useState(!!p.drafts.get(last)?.note)
  const title = g[0]!.body?.trim()
  const set = (x: Request, v: string) => {
    const a = p.drafts.get(x)
    const on = a?.selected?.[0] === v
    p.drafts.set(x, { key: requestQuestion(x).key, selected: on ? [] : [v], note: a?.note })
    if (!on && g.every((y) => y === x || p.drafts.get(y)?.selected?.length)) onAnswered()
  }
  return (
    <div className="rq-card" data-testid="action-items">
      {title && <div className="rq-q-p">{title}</div>}
      {g.map((x) => {
        const v = p.drafts.get(x)?.selected?.[0]
        const done = v === 'Done'
        const cant = v === "Can't do it"
        return (
          <div key={x.id} className="rq-act" data-testid="action-item" data-state={v ?? 'open'}>
            <span aria-hidden="true" className={'rq-act-box' + (done ? ' done' : cant ? ' cant' : '')}>
              {done && <IconCheck size={11} strokeWidth={3.25} />}
            </span>
            <span className={'rq-act-t' + (done ? ' done' : '')}>{x.title}</span>
            <button type="button" data-testid="action-done" aria-pressed={done} className={'rq-ab' + (done ? ' ok' : '')} onClick={() => set(x, 'Done')}>
              Done
            </button>
            <button type="button" data-testid="action-cant" aria-pressed={cant} className={'rq-ab' + (cant ? ' bad' : '')} onClick={() => set(x, "Can't do it")}>
              Can't do it
            </button>
          </div>
        )
      })}
      {noteOpen && (
        <input
          aria-label="Note"
          autoFocus
          placeholder="Note for the agent…"
          defaultValue={p.drafts.get(last)?.note ?? ''}
          onBlur={(e) => {
            const note = e.target.value.trim()
            const a = p.drafts.get(last)
            if (note || a?.note) p.drafts.set(last, { key: requestQuestion(last).key, selected: a?.selected ?? [], note })
          }}
          className="rq-note"
        />
      )}
      <div className="rq-foot">
        {!noteOpen && (
          <button type="button" className="rq-a" onClick={() => setNoteOpen(true)}>
            Add note
          </button>
        )}
        <button type="button" className="rq-a" data-testid="skip-actions" title="Not doing them: they close now, and the agent is told they were skipped" onClick={() => p.skip(g)}>
          Skip
        </button>
        <span className="rq-sp" />
        {foot}
      </div>
    </div>
  )
}

const trayKey = (id: string) => 'minbox:v3:tray:' + id

// ---- where the requests show: the tray above the composer (bottom) or a pane on the right ----
//
// The person's choice, per browser; the pane unless they chose the tray. The right pane needs room:
// under 900px the tray shows whatever was chosen, and the switch is not offered.

const PLACE_KEY = 'minbox:v3:requests-place'
const SIDE_KEY = 'minbox:v3:requests-side'
const WIDE = '(min-width: 900px)'
type Place = 'bottom' | 'right'
const placeSubs = new Set<() => void>()

function readPlace(): Place {
  try {
    return localStorage.getItem(PLACE_KEY) === 'bottom' ? 'bottom' : 'right'
  } catch {
    return 'right'
  }
}

function setPlace(v: Place) {
  try {
    localStorage.setItem(PLACE_KEY, v)
  } catch {
    /* ignore */
  }
  placeSubs.forEach((f) => f())
}

const subscribePlace = (f: () => void) => {
  placeSubs.add(f)
  return () => void placeSubs.delete(f)
}

const subscribeWide = (f: () => void) => {
  const m = window.matchMedia(WIDE)
  m.addEventListener('change', f)
  return () => m.removeEventListener('change', f)
}

/** The pane's width, and the least the stream (or task) column keeps beside it: when its column is
 *  narrower than both (a docked terminal or files pane takes the room), the tray shows instead. */
const SIDE_W = 360
const MAIN_MIN = 420
/** Whether the column RequestSplit wraps has room for the pane (true outside one). */
const SplitRoom = createContext(true)

/** Where the requests show: right is true when the pane is chosen (the default), the window is wide
 *  enough and the column has room for it. wide says whether the switch is offered. */
export function useRequestsPlace() {
  const place = useSyncExternalStore(subscribePlace, readPlace)
  const room = useContext(SplitRoom)
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches) && room
  return { place, wide, right: wide && place === 'right' }
}

/** The switch between the tray and the pane (in each one's header). */
function PlaceToggle({ to }: { to: Place }) {
  const label = to === 'right' ? 'Show on the right' : 'Show at the bottom'
  return (
    <button type="button" className="rq-pg rq-place" data-testid="requests-place" data-to={to} aria-label={label} title={label} onClick={() => setPlace(to)}>
      {to === 'right' ? <IconPanelRight size={14} /> : <IconPanelBottom size={14} />}
    </button>
  )
}

/** Shows a request when the history's Open asks for it (the tray's or the pane's pager). */
function useReveal(p: Pager, on: boolean, show: () => void) {
  useEffect(() => {
    if (!on) return
    const h = (e: Event) => {
      if (p.reveal((e as CustomEvent<string>).detail)) show()
    }
    window.addEventListener('minbox:reveal-request', h)
    return () => window.removeEventListener('minbox:reveal-request', h)
  })
}

/**
 * The stream (or task) column with the requests pane on its right, when the pane is chosen, the window
 * is wide and the column has room; else just the column (and its tray). The column's width is measured
 * here, outside the pane, so showing the pane does not change whether it fits. */
export function RequestSplit({ reqs, children }: { reqs: Request[]; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(true)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const f = () => setRoom(el.clientWidth >= SIDE_W + MAIN_MIN)
    f()
    const ro = new ResizeObserver(f)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const pl = useRequestsPlace()
  const right = pl.right && room
  return (
    <SplitRoom.Provider value={room}>
      <div ref={box} className="rq-split" data-testid="request-split" data-right={right ? 'true' : 'false'}>
        <div className="v-col rq-split-main">{children}</div>
        {right && <RequestSide reqs={reqs} />}
      </div>
    </SplitRoom.Provider>
  )
}

/** The pane: the list of all requests at the top (scrolling in itself when long), then the pager and
 *  the current request. Collapsible to a thin rail; a rail too when there are no open requests. */
function RequestSide({ reqs }: { reqs: Request[] }) {
  const [closed, setClosed] = useState(() => {
    try {
      return localStorage.getItem(SIDE_KEY) === 'closed'
    } catch {
      return false
    }
  })
  const close = (v: boolean) => {
    setClosed(v)
    try {
      if (v) localStorage.setItem(SIDE_KEY, 'closed')
      else localStorage.removeItem(SIDE_KEY)
    } catch {
      /* ignore */
    }
  }
  const p = usePager(reqs)
  useReveal(p, true, () => close(false))
  const list = useRef<HTMLOListElement>(null)
  // The current row stays in view as the page changes (a pick that moves on, ‹ ›, Open in the history):
  // only the list scrolls, not the pane or the page around it.
  useEffect(() => {
    const ol = list.current
    const li = ol?.querySelector<HTMLElement>('[aria-current="step"]')?.parentElement
    if (!ol || !li) return
    const top = li.getBoundingClientRect().top - ol.getBoundingClientRect().top - ol.clientTop + ol.scrollTop
    if (top < ol.scrollTop) ol.scrollTop = top
    else if (top + li.offsetHeight > ol.scrollTop + ol.clientHeight) ol.scrollTop = top + li.offsetHeight - ol.clientHeight
  }, [p.idx, p.n, closed])
  const open = reqs.filter((r) => r.status === 'open')
  if (closed || reqs.length === 0) {
    return (
      <aside className="rq-side rail" data-testid="request-side" data-state="rail">
        <button type="button" className="rq-rail" data-testid="request-side-open" title={reqs.length ? 'Show the requests pane' : 'No open requests'} aria-label="Show the requests pane" onClick={() => close(false)}>
          <IconBack size={14} />
          <span className="rq-rail-t">Requests</span>
          {open.length > 0 && <span className="v-badge w">{open.length}</span>}
        </button>
        <span className="rq-sp" />
        <PlaceToggle to="bottom" />
      </aside>
    )
  }
  return (
    <aside className="rq-side" data-testid="request-side" data-state="open" onKeyDown={p.keys}>
      <div className="rq-side-h">
        <b>Requests</b>
        {open.length > 0 && (
          <span className="v-badge w" data-testid="request-tray-count">
            {open.length}
          </span>
        )}
        <span className="rq-sp" />
        <PlaceToggle to="bottom" />
        <button type="button" className="rq-pg" data-testid="request-side-close" aria-label="Collapse the pane" title="Collapse the pane" onClick={() => close(true)}>
          <IconChevronRight size={14} />
        </button>
      </div>
      {reqs.length > 0 ? (
        <div className="rq-side-reqs">
          {p.n > 1 && (
            <ol ref={list} className="rq-side-all" data-testid="request-side-all" aria-label="All open requests">
              {p.pages.map((g, i) => {
                const cur = i === p.idx && !p.review
                return (
                  <li key={pageKey(g)}>
                    <button
                      type="button"
                      className={'rq-rv-i' + (cur ? ' cur' : '')}
                      data-testid="request-side-row"
                      aria-current={cur ? 'step' : undefined}
                      data-answered={p.answered[i] ? 'true' : 'false'}
                      title={pageTitle(g)}
                      onClick={() => p.go(i)}
                    >
                      <span aria-hidden="true" className={'rq-dot' + (p.answered[i] ? ' on' : '')} />
                      <span className={'rq-kind k-' + g[0]!.kind}>{KIND_LABEL[g[0]!.kind]}</span>
                      <span className="t">{pageTitle(g)}</span>
                    </button>
                  </li>
                )
              })}
            </ol>
          )}
          <div className="rq-side-cur" data-testid="request-side-current">
            <div className="rq-side-meta">
              <PagerNav p={p} />
              <PageMeta p={p} />
            </div>
            <RequestPage p={p} testid="request-side-list" />
          </div>
        </div>
      ) : (
        <div className="rq-side-empty" data-testid="request-side-empty">
          No open requests
        </div>
      )}
    </aside>
  )
}

/** The tray at the bottom of an agent's stream, above the composer: its open requests, one at a time. */
export function RequestTray({ sessionId, reqs, phone }: { sessionId: string; reqs: Request[]; phone?: boolean }) {
  const [closed, setClosed] = useState(() => {
    try {
      return localStorage.getItem(trayKey(sessionId)) === 'closed'
    } catch {
      return false
    }
  })
  const [flash, setFlash] = useState(false)
  const p = usePager(reqs)
  const pl = useRequestsPlace()
  const toggle = (v: boolean) => {
    setClosed(v)
    try {
      if (v) localStorage.setItem(trayKey(sessionId), 'closed')
      else localStorage.removeItem(trayKey(sessionId))
    } catch {
      /* ignore */
    }
  }
  useReveal(p, !pl.right, () => {
    toggle(false)
    setFlash(true)
    setTimeout(() => setFlash(false), 1600)
  })
  if (reqs.length === 0 || pl.right) return null
  // Open ones count; commands still running stay (their Stop is here) without counting.
  const open = reqs.filter((r) => r.status === 'open')
  const running = reqs.length - open.length
  const blocking = open.filter((r) => r.blocking).length
  return (
    <div className={'rq-tray' + (closed ? ' closed' : '') + (flash ? ' flash' : '')} data-testid="request-tray" data-count={open.length} onKeyDown={p.keys}>
      <div className="rq-tray-h">
        <button type="button" className="rq-tg" data-testid="request-tray-toggle" aria-expanded={!closed} title={closed ? 'Show the requests' : 'Hide the requests'} onClick={() => toggle(!closed)}>
          <span className="chev">{closed ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}</span>
          <b>Requests</b>
          {open.length > 0 && (
            <span className="v-badge w" data-testid="request-tray-count">
              {open.length}
            </span>
          )}
        </button>
        {closed ? (
          <span className="rq-tray-sum">
            {requestCounts(open)}
            {blocking > 0 && blocking < open.length ? ` · ${blocking} blocking` : ''}
            {running > 0 ? `${open.length ? ' · ' : ''}${running} running` : ''}
          </span>
        ) : (
          <>
            <PagerNav p={p} />
            <PageMeta p={p} />
          </>
        )}
        {pl.wide && (
          <>
            <span className="rq-sp" />
            <PlaceToggle to="right" />
          </>
        )}
      </div>
      {!closed && <RequestPage p={p} phone={phone} testid="request-tray-list" />}
    </div>
  )
}

/** A task's open requests one at a time (the Inbox drawer): the pager, then the current one. */
export function RequestPager({ reqs, phone, testid, onSent }: { reqs: Request[]; phone?: boolean; testid: string; onSent?: (n: number) => void }) {
  const ids = reqs.map((r) => r.id).join(' ')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    preselect(reqs)
    setReady(true)
  }, [ids]) // eslint-disable-line react-hooks/exhaustive-deps
  return ready ? <PagerBody reqs={reqs} phone={phone} testid={testid} onSent={onSent} /> : null
}

function PagerBody({ reqs, phone, testid, onSent }: { reqs: Request[]; phone?: boolean; testid: string; onSent?: (n: number) => void }) {
  const p = usePager(reqs, onSent)
  return (
    <div className="rq-group" data-testid={testid} onKeyDown={p.keys}>
      <div className="rq-group-h">
        <PagerNav p={p} />
        <PageMeta p={p} showTask={false} />
      </div>
      <RequestPage p={p} phone={phone} testid={testid + '-page'} />
    </div>
  )
}

/** One agent's requests in the Inbox: its name and the pager on one line, then the current one. */
function InboxGroup({ reqs, name, phone }: { reqs: Request[]; name: string; phone?: boolean }) {
  const p = usePager(reqs)
  return (
    <div className="rq-group" data-testid="inbox-requests-agent" data-session={reqs[0]?.session_id} onKeyDown={p.keys}>
      <div className="rq-group-h">
        <b className="rq-agent">{name}</b>
        <PagerNav p={p} />
        <PageMeta p={p} />
      </div>
      <RequestPage p={p} phone={phone} testid="inbox-request-list" />
    </div>
  )
}

/** The Inbox's Requests section: every open request (of the shown projects), by agent, one at a time each. */
export function InboxRequests({ reqs, byId, phone }: { reqs: Request[]; byId: Map<string, Session>; phone?: boolean }) {
  const ids = reqs.map((r) => r.id).join(' ')
  // The groups show once the recommendations are picked, so each opens at its first unanswered one.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    preselect(reqs)
    setReady(true)
  }, [ids]) // eslint-disable-line react-hooks/exhaustive-deps
  if (reqs.length === 0) return null
  const groups: { session: string; reqs: Request[] }[] = []
  for (const r of reqs) {
    const g = groups.find((x) => x.session === r.session_id)
    if (g) g.reqs.push(r)
    else groups.push({ session: r.session_id, reqs: [r] })
  }
  return (
    <section className="rq-inbox" data-testid="inbox-requests" data-count={reqs.length}>
      <div className="rq-inbox-h">
        <b>Requests</b>
        <span className="v-badge w" data-testid="inbox-requests-count">
          {reqs.length}
        </span>
        <span className="rq-tray-sum">{requestCounts(reqs)} from your agents</span>
      </div>
      <div className="rq-inbox-b">
        {ready && groups.map((g) => (
          <InboxGroup key={g.session} reqs={g.reqs} name={byId.get(g.session)?.name ?? 'agent'} phone={phone} />
        ))}
      </div>
    </section>
  )
}

/** The short line an asking message keeps in the history: what it asked, Open while any is open, and
 *  how each one ended. */
export function RequestRef({ m }: { m: V3Message & { requests?: Request[] } }) {
  const reqs = m.requests ?? []
  const [more, setMore] = useState(false)
  if (reqs.length === 0) return null
  const open = reqs.filter((r) => r.status === 'open')
  const closed = reqs.filter((r) => r.status !== 'open')
  const runs = reqs.filter((r) => r.kind === 'command' && r.run && r.run.state !== 'pending')
  const verb = reqs.every((r) => r.kind === 'command') ? 'Asked to run' : 'Asked'
  return (
    <div className="rq-ref" data-testid="request-ref" data-open={open.length} onClick={(e) => e.stopPropagation()}>
      <div className="rq-ref-l">
        <span className="rq-ref-ic" aria-hidden>
          ?
        </span>
        <span>
          {verb} {requestCounts(reqs)}
        </span>
        {open.length > 0 && (
          <button type="button" className="v-link" data-testid="request-ref-open" title="Show it in the requests above the reply box" onClick={() => revealRequest(open[0]!.id)}>
            {open.length < reqs.length ? `${open.length} still open → ` : '→ '}Open
          </button>
        )}
        {open.length === 0 && <span className="rq-ref-done" data-testid="request-ref-state">{closed.length === 1 ? outcomeOf(closed[0]!) : 'all answered'}</span>}
        {(closed.length > 1 || runs.length > 0 || (closed.length === 1 && open.length > 0)) && (
          <button type="button" className="v-link rq-ref-more" data-testid="request-ref-more" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Less' : 'Details'}
          </button>
        )}
      </div>
      {more && (
        <div className="rq-ref-items">
          {closed.map((r) => (
            <div key={r.id} className="rq-ref-i" data-testid="request-ref-item" data-status={r.status}>
              <span className="t">{short(r.title, 90)}</span>
              <span className="o">→ {outcomeOf(r)}</span>
            </div>
          ))}
          {runs.length > 0 && <RunCommandsCard m={commandMessage(runs)} />}
        </div>
      )}
    </div>
  )
}

/** The open requests' count on a sidebar row (amber when one blocks). */
export function RequestsBadge({ n, testid, title }: { n: number; testid: string; title?: string }) {
  if (n <= 0) return null
  return (
    <span className="v-badge rq-badge" data-testid={testid} title={title ?? (n === 1 ? '1 open request' : `${n} open requests`)}>
      {n}
    </span>
  )
}
