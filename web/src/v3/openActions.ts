// Every agent's open requests (GET /api/v3/requests?status=open), as the sidebar's Actions view lists
// them (and, later, the Actions pane): the questions, and what is only to confirm (a command, an action,
// an approval). Always the server's list: loaded again on the v3 events (tasks, thread, requests), a
// "requests" event, every 30 s while the page is visible, and after an answer from here. Nothing is
// kept or removed locally.
import { useCallback, useEffect } from 'react'
import { useLive } from './data'
import { requestsApi, type Request } from './requestData'

export type OpenActions = {
  /** null until the first load. */
  requests: Request[] | null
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
  const [requests, reload] = useLive<Request[]>('open-actions', () => requestsApi.list({ status: 'open' }).then((r) => r.requests ?? []))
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
  return { requests, questions: list.filter((r) => r.kind === 'question'), confirms: list.filter((r) => r.kind !== 'question'), reload, gotIt }
}
