// Every agent's open requests (GET /api/v3/requests?status=open), as the sidebar's Actions view lists
// them (and, later, the Actions pane): the questions, and what is only to confirm (a command, an action,
// an approval). Always the server's list: loaded again on the v3 events (tasks, thread, requests), a
// "requests" event, every 30 s while the page is visible, and after an answer from here. Nothing is
// kept or removed locally, except a snooze made here (Snooze.tsx), which moves at once.
// Snoozed requests are not among `requests` (nor questions, confirms): they are in `snoozed` until their
// time, when the server brings them back (a "requests" event; a timer here as well).
import { useCallback, useEffect } from 'react'
import { useLive } from './data'
import { requestsApi, type Request } from './requestData'
import { laterOf, useTaskStateOverrides } from './taskState'
import { snoozedOf } from './Snooze'

export type OpenActions = {
  /** null until the first load. Not the snoozed ones. */
  requests: Request[] | null
  /** Snoozed: hidden until their time (soonest back first). */
  snoozed: Request[]
  /** kind question. */
  questions: Request[]
  /** kinds command, action, approval. */
  confirms: Request[]
  reload: () => void
  /** Answers a request to confirm straight from a list (an action: Done; an approval: Approve), then
   *  loads the list again. A command is never allowed from here: false (open its card instead). */
  gotIt: (r: Request) => Promise<boolean>
}

/** The answer "Got it" gives: an action is Done. An approval (Approve or Reject, after reading its body)
 *  and a command (Allow or Deny) have none: they are decided on their card. */
export function gotItAnswer(r: Pick<Request, 'kind'>): string | null {
  if (r.kind === 'action') return 'Done'
  return null
}

export function useOpenActions(): OpenActions {
  const [all, reload] = useLive<Request[]>('open-actions', () => requestsApi.list({ status: 'open' }).then((r) => r.requests ?? []))
  useTaskStateOverrides()
  const now = Date.now()
  const requests = all === null ? null : all.filter((r) => !laterOf(r.id, r, now))
  const snoozed = snoozedOf(all ?? [], now)
  // The soonest snooze ends: loaded again then (the server's event says so too; this is for a clock ahead).
  const wake = snoozed.reduce((m, r) => {
    const u = laterOf(r.id, r, now)?.until
    const t = u ? Date.parse(u) : NaN
    return Number.isFinite(t) && t < m ? t : m
  }, Infinity)
  useEffect(() => {
    if (!Number.isFinite(wake)) return
    const t = setTimeout(reload, Math.min(2 ** 31 - 1, Math.max(0, wake - Date.now()) + 250))
    return () => clearTimeout(t)
  }, [wake, reload])
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    const on = () => {
      if (t) clearTimeout(t)
      t = setTimeout(reload, 120)
    }
    window.addEventListener('minbox:requests', on)
    const iv = setInterval(() => document.visibilityState === 'visible' && reload(), 30000)
    return () => {
      window.removeEventListener('minbox:requests', on)
      clearInterval(iv)
      if (t) clearTimeout(t)
    }
  }, [reload])
  const gotIt = useCallback(
    async (r: Request) => {
      const label = gotItAnswer(r)
      if (!label) return false
      try {
        await requestsApi.answer([{ id: r.id, selected: [label], version: r.version }])
      } finally {
        reload()
      }
      return true
    },
    [reload],
  )
  const list = requests ?? []
  return { requests, snoozed, questions: list.filter((r) => r.kind === 'question'), confirms: list.filter((r) => r.kind !== 'question'), reload, gotIt }
}
