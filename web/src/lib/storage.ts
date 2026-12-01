// localStorage holds only small per-viewer conveniences (UI state, small drafts, lists of upload
// ids). The origin has ~5MB in all; a write past it throws QuotaExceededError, which must never
// break a render or an action. installStorageGuard makes every setItem quota-safe: on a quota
// error it evicts the minbox caches that can be rebuilt (attached-file lists), retries once, and
// otherwise drops the write.

/** One entry larger than this is not a convenience: it is dropped on load. */
export const MAX_ENTRY_CHARS = 64 * 1024

/** Keys of caches that can be dropped to make room (the server keeps the uploads themselves). */
const EVICTABLE = ['minbox:files:', 'minbox:replyhelp:']

export function isQuotaError(e: unknown): boolean {
  if (!(e instanceof DOMException)) return false
  return e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014
}

function keys(s: Storage): string[] {
  const out: string[] = []
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i)
    if (k !== null) out.push(k)
  }
  return out
}

/** The evictable minbox caches (all but `keep`), largest first. */
function evictable(s: Storage, keep: string): string[] {
  return keys(s)
    .filter((k) => k !== keep && EVICTABLE.some((p) => k.startsWith(p)))
    .map((k) => ({ k, n: s.getItem(k)?.length ?? 0 }))
    .sort((a, b) => b.n - a.n)
    .map((v) => v.k)
}

let installed = false

/** Patches Storage.setItem so a quota error never throws; and drops oversized minbox entries. */
export function installStorageGuard() {
  if (installed) return
  installed = true
  const proto = Storage.prototype
  const set = proto.setItem
  const remove = proto.removeItem
  proto.setItem = function (this: Storage, key: string, value: string) {
    try {
      set.call(this, key, value)
      return
    } catch (e) {
      if (!isQuotaError(e)) throw e
    }
    // Make room: drop the stale copy of this key, then the evictable caches one by one (largest
    // first), trying again after each.
    try {
      remove.call(this, key)
      for (const victim of [null, ...evictable(this, key)]) {
        if (victim !== null) remove.call(this, victim)
        try {
          set.call(this, key, value)
          return
        } catch (e) {
          if (!isQuotaError(e)) throw e
        }
      }
    } catch (e) {
      if (!isQuotaError(e)) throw e
    }
    console.warn(`minbox: localStorage is full; not saving ${key} (${value.length} chars)`)
  }
  cleanOversized()
}

/** Drops minbox entries too large to be a convenience (left by older versions), so a full origin recovers. */
export function cleanOversized() {
  try {
    const s = localStorage
    for (const k of keys(s)) {
      if (!k.startsWith('minbox:')) continue
      const v = s.getItem(k)
      if (v === null || v.length <= MAX_ENTRY_CHARS) continue
      if (k.startsWith('minbox:files:')) {
        // Older versions kept each long paste's whole text: keep the list, without the texts.
        try {
          const slim = JSON.stringify((JSON.parse(v) as { pasted?: { text?: string } }[]).map((f) => (f.pasted ? { ...f, pasted: { ...f.pasted, text: undefined } } : f)))
          if (slim.length <= MAX_ENTRY_CHARS) {
            s.setItem(k, slim)
            continue
          }
        } catch {
          /* not a list: drop it */
        }
      }
      s.removeItem(k)
    }
  } catch {
    /* storage off */
  }
}
