// Snooze a request (POST /api/v3/requests/{id}/snooze {until}; Unsnooze: DELETE): it leaves the Actions
// (the pane's pager and its list, the sidebar's Actions view, the phone's Now and dock) and every
// Needs-you count until its time, then comes back by itself (the server wakes it and tells every
// device). The server keeps it as the request's Later (later_at / later_until), so it moves here at once
// (taskState's optimistic Later) and the server follows. An auto question's countdown pauses while it is
// snoozed and resumes when it comes back.
//  - SnoozeButton: a card's "Snooze" (beside "Add note"), opening the times menu.
//  - SnoozeTimes: the times (30 minutes, 1 hour, 3 hours, Tomorrow 9:00, Pick a time…), as menu items.
//  - SnoozedList: the snoozed requests under a "Snoozed (N)" fold, each with when it comes back and
//    Unsnooze (the end of the Actions view, of Now).
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/app'
import { hm } from '../lib/format'
import { Button, MenuItem, MenuLabel, Popover, type MenuAt } from '../components/ui'
import { IconChevronRight } from '../components/icons'
import { laterOf, setLaterLocal } from './taskState'
import { requestsApi, type Request } from './requestData'

/** Tomorrow at 9:00 (local time). */
export function tomorrowAt9(now = Date.now()): Date {
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return d
}

/** The times the menu offers, from now. */
export function snoozeChoices(now = Date.now()): { key: string; label: string; at: Date }[] {
  return [
    { key: '30m', label: '30 minutes', at: new Date(now + 30 * 60_000) },
    { key: '1h', label: '1 hour', at: new Date(now + 3600_000) },
    { key: '3h', label: '3 hours', at: new Date(now + 3 * 3600_000) },
    { key: 'tomorrow', label: 'Tomorrow 9:00', at: tomorrowAt9(now) },
  ]
}

/** When it comes back, in a few words: "14:30" today, "Tomorrow 9:00", "Fri 9:00", "Dec 12 9:00". */
export function wakeWords(until: string | Date, now = Date.now()): string {
  const d = typeof until === 'string' ? new Date(until) : until
  const n = new Date(now)
  if (d.toDateString() === n.toDateString()) return hm(d)
  const tm = new Date(now)
  tm.setDate(tm.getDate() + 1)
  if (d.toDateString() === tm.toDateString()) return `Tomorrow ${hm(d)}`
  if (d.getTime() - now < 6 * 86_400_000) return `${d.toLocaleDateString([], { weekday: 'short' })} ${hm(d)}`
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${hm(d)}`
}

/** A datetime-local value for a date (local time, to the minute). */
const localValue = (d: Date) => {
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Snoozes and unsnoozes, moving the request at once (the server follows; a failure puts it back). */
export function useSnooze() {
  const { toast, error } = useApp()
  const unsnooze = (r: Request, said = true) => {
    setLaterLocal(r.id, r, null)
    requestsApi
      .unsnooze(r.id)
      .then(() => said && toast('Back in Actions'))
      .catch((e) => {
        setLaterLocal(r.id, r, r.later_at ?? null, r.later_until ?? null)
        error(e)
      })
  }
  const snooze = (r: Request, until: Date) => {
    const iso = until.toISOString()
    setLaterLocal(r.id, r, new Date().toISOString(), iso)
    requestsApi
      .snooze(r.id, iso)
      .then(() => toast(`Snoozed until ${wakeWords(until)}`, { action: 'Undo', undo: true, onAction: () => unsnooze(r, false) }))
      .catch((e) => {
        setLaterLocal(r.id, r, r.later_at ?? null, r.later_until ?? null)
        error(e)
      })
  }
  return { snooze, unsnooze }
}

/** The times as menu items, then "Pick a time…" (a date and time field with Snooze). */
export function SnoozeTimes({ onPick, testid = 'snooze' }: { onPick: (until: Date) => void; testid?: string }) {
  const [custom, setCustom] = useState(false)
  const [value, setValue] = useState(() => localValue(new Date(Date.now() + 3600_000)))
  const now = Date.now()
  const at = value ? new Date(value) : null
  const ok = !!at && Number.isFinite(at.getTime()) && at.getTime() > Date.now()
  return (
    <>
      <MenuLabel>Snooze until</MenuLabel>
      {snoozeChoices(now).map((c) => (
        <MenuItem key={c.key} testid={`${testid}-${c.key}`} hint={c.key === 'tomorrow' ? undefined : <span className="text-[11px] text-faint">{hm(c.at)}</span>} onClick={() => onPick(c.at)}>
          {c.label}
        </MenuItem>
      ))}
      {custom ? (
        <form
          className="flex flex-col gap-1.5 p-1.5"
          data-testid={`${testid}-custom-form`}
          onSubmit={(e) => {
            e.preventDefault()
            if (ok && at) onPick(at)
          }}
        >
          <label className="flex flex-col gap-1 text-[11px] text-subtle">
            Date and time
            <input
              type="datetime-local"
              autoFocus
              data-testid={`${testid}-custom-input`}
              value={value}
              min={localValue(new Date())}
              onChange={(e) => setValue(e.target.value)}
              className="h-8 min-w-0 rounded-md border border-linestrong bg-sunken px-1.5 text-[12px] text-fg outline-none focus:border-accent"
            />
          </label>
          <Button size="sm" variant="primary" type="submit" disabled={!ok} data-testid={`${testid}-custom-go`}>
            Snooze
          </Button>
        </form>
      ) : (
        <MenuItem testid={`${testid}-custom`} onClick={() => setCustom(true)}>
          Pick a time…
        </MenuItem>
      )}
    </>
  )
}

/** A card's "Snooze": a quiet text button (beside "Add note") opening the times. */
export function SnoozeButton({ r, disabled, onSnoozed }: { r: Request; disabled?: boolean; /** After a snooze from here (the card goes away). */ onSnoozed?: () => void }) {
  const { snooze } = useSnooze()
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  // The menu opens with focus on its first time, so the keyboard picks at once (↑/↓, Enter; Esc closes).
  useEffect(() => {
    if (!open) return
    const raf = requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="snooze-menu"] [role="menuitem"]')?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(raf)
  }, [open])
  const close = () => {
    setOpen(false)
    btn.current?.focus({ preventScroll: true })
  }
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="cu-linkbtn cu-snooze"
        data-testid="cu-snooze"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        title="Hide it from Actions and the counts until a time"
        onClick={() => setOpen(!open)}
      >
        Snooze
      </button>
      <Popover anchor={open ? btn.current : null} open={open} onClose={close} align="start" className="w-[220px]" testid="snooze-menu">
        <SnoozeTimes
          onPick={(until) => {
            setOpen(false)
            onSnoozed?.()
            snooze(r, until)
          }}
        />
      </Popover>
    </>
  )
}

/** A request row's right-click (long-press, Shift+F10) menu in the Actions view: Open, Snooze ▸ (the
 *  times, as a submenu; Enter or → opens it). */
export function RequestRowMenu({ r, at, onClose, onOpen }: { r: Request; at: MenuAt | null; onClose: () => void; onOpen: () => void }) {
  const { snooze } = useSnooze()
  const [sub, setSub] = useState<HTMLElement | null>(null)
  const close = () => {
    setSub(null)
    onClose()
  }
  useEffect(() => {
    if (!sub) return
    const raf = requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="snooze-menu"] [role="menuitem"]')?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(raf)
  }, [sub])
  return (
    <>
      <Popover anchor={null} at={at} open={!!at} onClose={close} testid="request-row-menu" className="w-[200px]">
        <MenuItem testid="menu-open-request" onClick={() => (close(), onOpen())}>
          Open
        </MenuItem>
        <span
          className="contents"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' && (e.target as HTMLElement).dataset.testid === 'menu-snooze') {
              e.preventDefault()
              setSub(e.target as HTMLElement)
            }
          }}
        >
          <MenuItem testid="menu-snooze" active={!!sub} hint={<IconChevronRight size={14} className="text-subtle" aria-hidden />} onClick={(e) => setSub(e.currentTarget)}>
            Snooze
          </MenuItem>
        </span>
      </Popover>
      <Popover anchor={sub} open={!!sub} onClose={close} side="right" align="start" className="w-[220px]" testid="snooze-menu">
        <SnoozeTimes
          onPick={(until) => {
            close()
            snooze(r, until)
          }}
        />
      </Popover>
    </>
  )
}

/** The snoozed ones among these requests (optimistic moves included), soonest back first. */
export function snoozedOf(rs: Request[], now = Date.now()): Request[] {
  return rs
    .filter((r) => r.status === 'open' && laterOf(r.id, r, now))
    .sort((a, b) => {
      const x = laterOf(a.id, a, now)?.until ?? '~'
      const y = laterOf(b.id, b, now)?.until ?? '~'
      return x < y ? -1 : x > y ? 1 : 0
    })
}

/** When a snoozed request comes back, as its row says it ("until it changes" without a time). */
export function backWords(r: Request, now = Date.now()): string {
  const u = laterOf(r.id, r, now)?.until
  return u ? `until ${wakeWords(u, now)}` : 'until it changes'
}

/** "Snoozed (N)", folded by default; open, each with its title, where it is from, when it comes back and Unsnooze. */
export function SnoozedList({ items, where, testid = 'snoozed' }: { items: Request[]; where: (r: Request) => string; testid?: string }) {
  const { unsnooze } = useSnooze()
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  return (
    <div className="sb-sgroup sz-group" data-testid={testid} data-count={items.length}>
      <button type="button" className="sb-shead" data-testid={`${testid}-head`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Snoozed ({items.length})</span>
        <IconChevronRight size={11} className={'sb-chev' + (open ? ' open' : '')} aria-hidden />
      </button>
      {open &&
        items.map((r) => {
          const title = r.kind === 'command' ? r.title || r.command || 'Run this command?' : r.title
          const sub = [backWords(r), where(r)].filter(Boolean).join(' · ')
          return (
            <div key={r.id} className="sb-action sz-row" data-testid={`${testid}-row`} data-request={r.id}>
              <div className="sb-action-main sz-main">
                <span className="sb-l1">
                  <span className="sb-tt">{title}</span>
                </span>
                <span className="sb-l2">
                  <span className="sb-sub" data-testid={`${testid}-when`}>
                    {sub}
                  </span>
                </span>
              </div>
              <button type="button" className="sb-gotit" data-testid={`${testid}-unsnooze`} aria-label={`Unsnooze: ${title}`} onClick={() => unsnooze(r)}>
                Unsnooze
              </button>
            </div>
          )
        })}
    </div>
  )
}
