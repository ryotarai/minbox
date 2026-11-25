// The titles and names linked ids show (lib/refLinks.ts): an agent's name from the sessions the app
// already has, else a task's or a request's title (or an agent's name) asked of the server in batches
// (GET /api/v3/refs/labels) and kept for the page's life. A link shows its kind's word at once and its
// title when it arrives. Messages show メッセージ and are never asked.
import type { Session } from '../api'
import { refKind, relabelRefs, type RefKind, type RefLabeler } from '../lib/refLinks'
import { v3 } from './data'

/** id → its title or name; '' when the server does not know it (the word stays). */
const cache = new Map<string, string>()
const queued = new Set<string>()
const asked = new Set<string>()
let timer: ReturnType<typeof setTimeout> | null = null
const BATCH = 100

function flush() {
  timer = null
  const ids = Array.from(queued)
  queued.clear()
  for (let i = 0; i < ids.length; i += BATCH) {
    const part = ids.slice(i, i + BATCH)
    v3.refLabels(part)
      .then((r) => {
        for (const id of part) {
          const l = typeof r.labels?.[id] === 'string' ? r.labels[id]! : ''
          cache.set(id, l)
          if (l) relabelRefs(document, id, l)
        }
      })
      .catch(() => {
        // Not now (offline, a restart): a later render asks again.
        for (const id of part) asked.delete(id)
      })
  }
}

function want(id: string) {
  if (asked.has(id)) return
  asked.add(id)
  queued.add(id)
  timer ??= setTimeout(flush, 30)
}

/** The labeler a message body links its ids with. */
export function refLabeler(sessions: Session[] | null | undefined): RefLabeler {
  return (id: string, kind: RefKind) => {
    if (kind === 'msg' || !refKind(id)) return undefined
    if (kind === 'ses') {
      const s = sessions?.find((x) => x.id === id)
      if (s?.name) return s.name
    }
    const c = cache.get(id)
    if (c !== undefined) return c || undefined
    want(id)
    return undefined
  }
}
