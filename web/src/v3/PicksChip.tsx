// The reply box's "N picks" chip: the drafted (not yet sent) answers to the conversation's questions
// that go with Send. Pressing it lists each one (the question over the answer) with a Remove button,
// and Clear all; removing one drops that drafted answer the same way unticking it on its card does.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Answer, Question } from '../api'
import { plural } from '../lib/format'
import { IconCheck, IconChevronDown, IconClose } from '../components/icons'
import { Popover } from '../components/ui'
import type { V3Message } from './data'
import { loadAnswers, saveAnswers } from './parts'

export type PickedGroup = { m: V3Message; answers: Answer[] }

/** An answer in a few words: the choices, Other's text, the typed text; else Skipped or its note. */
export function answerSummary(a: Answer): string {
  if (a.skipped) return 'Skipped'
  const parts = [...(a.selected ?? [])]
  if (a.other?.trim()) parts.push(`Other: ${a.other.trim()}`)
  if (a.text?.trim()) parts.push(a.text.trim())
  return parts.join(', ') || (a.note?.trim() ? `Note: ${a.note.trim()}` : '')
}

/** Drops drafted answers (by question key) of a message, as unticking them on the card would. */
function dropAnswers(messageId: string, keys: string[]) {
  const cur = { ...loadAnswers(messageId) }
  for (const k of keys) delete cur[k]
  saveAnswers(messageId, cur)
}

export function PicksChip({ picked, actionsDone, title, phone }: { picked: PickedGroup[]; actionsDone: number; title: string; phone: boolean }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const chip = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const rows = picked.flatMap(({ m, answers }) => {
    const qs = (m.questions ?? []) as Question[]
    return answers.map((a) => ({ m, a, prompt: qs.find((q) => q.key === a.key)?.prompt ?? 'Question' }))
  })
  const count = rows.length
  const open = !!anchor && count > 0

  // Opened: focus goes to the first Remove button (the list is reachable from the keyboard at once).
  useLayoutEffect(() => {
    if (!open) return
    list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
    // Only on opening: removing a row moves the focus itself.
  }, [open])
  // The last one removed: the list closes with the chip.
  useEffect(() => {
    if (anchor && count === 0) setAnchor(null)
  }, [anchor, count])

  if (count === 0) return null

  const close = () => {
    setAnchor(null)
    // Closed by Esc from inside the list: focus goes back to the chip.
    if (list.current?.contains(document.activeElement)) chip.current?.focus({ preventScroll: true })
  }
  const remove = (i: number) => {
    const r = rows[i]!
    // Focus stays in the list: on the row that takes this one's place, else the one before.
    const btns = [...(list.current?.querySelectorAll<HTMLElement>('[data-testid="picks-remove"]') ?? [])]
    const next = btns[i + 1] ?? btns[i - 1]
    dropAnswers(r.m.id, [r.a.key])
    if (count === 1) {
      setAnchor(null)
      document.querySelector<HTMLElement>('[data-testid="composer-text"]')?.focus({ preventScroll: true })
    } else requestAnimationFrame(() => (next?.isConnected ? next : list.current?.querySelector<HTMLElement>('[data-testid="picks-remove"]'))?.focus({ preventScroll: true }))
  }
  const clearAll = () => {
    for (const { m, answers } of picked) dropAnswers(m.id, answers.map((a) => a.key))
    setAnchor(null)
    document.querySelector<HTMLElement>('[data-testid="composer-text"]')?.focus({ preventScroll: true })
  }

  return (
    <>
      <button
        ref={chip}
        type="button"
        className={'v-pchip v-picks-chip' + (open ? ' on' : '')}
        data-testid="picks-chip"
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${plural(count, 'picked answer')}${actionsDone > 0 ? `, ${actionsDone} done` : ''}: show them`}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <IconCheck size={12} /> {plural(count, 'pick')}
        {actionsDone > 0 ? ` · ${actionsDone} done` : ''}
        <IconChevronDown size={12} className="v-picks-caret" />
      </button>
      <Popover anchor={anchor} open={open} onClose={close} side="top" align="start" className="v-picks-pop" testid="picks-list">
        <div ref={list} className={'v-picks' + (phone ? ' phone' : '')} aria-label="Picked answers">
          <div className="v-picks-head">
            <b>Picked answers</b>
            <span>Go with your next Send</span>
          </div>
          <ul className="v-picks-rows">
            {rows.map((r, i) => (
              <li key={r.m.id + ':' + r.a.key} className="v-picks-row" data-testid="picks-item" data-key={r.a.key}>
                <span className="v-picks-text">
                  <span className="v-picks-q">{r.prompt}</span>
                  <span className="v-picks-a">{answerSummary(r.a)}</span>
                </span>
                <button
                  type="button"
                  role="menuitem"
                  className="v-picks-x"
                  data-testid="picks-remove"
                  aria-label={`Remove the answer to “${r.prompt}”`}
                  title="Remove"
                  onClick={() => remove(i)}
                >
                  <IconClose size={14} />
                </button>
              </li>
            ))}
          </ul>
          <div className="v-picks-foot">
            <button type="button" role="menuitem" className="v-picks-clear" data-testid="picks-clear" onClick={clearAll}>
              Clear all
            </button>
          </div>
        </div>
      </Popover>
    </>
  )
}
