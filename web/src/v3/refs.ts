// Opening an id linked in a message's text (lib/refLinks.ts): a message in its agent's stream (scrolled
// to and flashed), an agent, a task (in its agent's page), a request (open: its task in its agent's page,
// the request shown in its requests; else, or with no task, its message flashed in its agent's stream). An id minbox does not
// know: a toast, nothing moves. A task of Chief's (or an open request in one), clicked while Chief's
// floating panel is at hand, opens in the panel instead (chiefRoute.ts); a link opened directly still opens Chief's page.
import { ApiError } from '../api'
import { HOME, type AppState } from '../lib/app'
import { refKind } from '../lib/refLinks'
import { openChiefTask } from './chiefRoute'
import { v3 } from './data'

type Nav = Pick<AppState, 'navigate' | 'sessions' | 'toast' | 'error'>

const GONE = { msg: 'That message is not in minbox (any more)', ses: 'That agent is not in minbox (any more)', req: 'That request is not in minbox (any more)' }

/**
 * Opens what the id names. push: a new history entry (a click); without, the current entry is replaced
 * (a link opened directly, #v=agent&m=… or #r=…, resolved in place; an unknown id then lands on the home screen).
 */
export async function openRef(id: string, app: Nav, push = true): Promise<void> {
  const kind = refKind(id)
  const fail = (what: keyof typeof GONE) => {
    if (!push) app.navigate({ ...HOME, tab: 'inbox' }, { push: false })
    app.toast(GONE[what])
  }
  const err = (what: keyof typeof GONE) => (e: unknown) => (e instanceof ApiError && e.status === 404 ? fail(what) : app.error(e))
  switch (kind) {
    case 'ses':
      if (app.sessions && !app.sessions.some((s) => s.id === id)) return fail('ses')
      return app.navigate({ ...HOME, view: 'agent', s: id, tab: 'inbox' }, { push })
    case 'tsk':
      // A task of Chief's, clicked while its floating panel is at hand: there, the view staying (chiefRoute.ts).
      if (push && openChiefTask(id)) return
      // The app looks the task up (V3App: #v=task&k=…) and opens it in its agent's page.
      return app.navigate({ ...HOME, view: 'task', k: id, tab: 'inbox' }, { push })
    case 'msg':
      return v3
        .locateMessage(id)
        .then((l) => app.navigate({ ...HOME, view: 'agent', s: l.session_id, m: id, tab: 'inbox' }, { push }))
        .catch(err('msg'))
    case 'req':
      return v3
        .locateRequest(id)
        .then((l) => {
          // An open request in a task of Chief's, clicked while its panel is at hand: that task there.
          if (push && l.status === 'open' && l.task_id && openChiefTask(l.task_id, l.session_id || null)) return
          if (l.status === 'open' && l.session_id && l.task_id) return app.navigate({ ...HOME, view: 'agent', s: l.session_id, k: l.task_id, r: id, tab: 'inbox' }, { push })
          if (l.session_id) return app.navigate({ ...HOME, view: 'agent', s: l.session_id, k: l.task_id || null, m: l.message_id || null, tab: 'inbox' }, { push })
          if (l.task_id) return app.navigate({ ...HOME, view: 'task', k: l.task_id, m: l.message_id || null, tab: 'inbox' }, { push })
          fail('req')
        })
        .catch(err('req'))
  }
}
