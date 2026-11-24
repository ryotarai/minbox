/**
 * minbox ids in a message's text become links inside the app: msg_… (the message, in its agent's
 * stream, scrolled to and flashed), ses_… (the agent), tsk_… (the task), req_… (the request, on its
 * task). Chief names what it did by them ("sent … as message msg_…"); one tap opens it. The id is the
 * whole token (prefix, underscore, the 20 hex digits store.NewID makes), not part of a longer word.
 * The link's href is built here from the id alone (an in-app hash); nothing else of the text goes into
 * it. Ids in code blocks and in links stay as they are; inline code is linked.
 */

export type RefKind = 'msg' | 'ses' | 'tsk' | 'req'

export const REF_RE = /(?<![A-Za-z0-9_-])(msg|ses|tsk|req)_[0-9a-f]{20}(?![A-Za-z0-9_-])/g

/** The kind of a whole id, or null when the string is not one. */
export function refKind(id: string): RefKind | null {
  const m = /^(msg|ses|tsk|req)_[0-9a-f]{20}$/.exec(id)
  return m ? (m[1] as RefKind) : null
}

/** The in-app hash an id opens (the app resolves a message's agent and a request's task itself). */
export function refHref(id: string): string {
  const e = encodeURIComponent(id)
  switch (refKind(id)) {
    case 'ses':
      return `#v=agent&s=${e}`
    case 'tsk':
      return `#v=task&k=${e}`
    case 'msg':
      return `#v=agent&m=${e}`
    case 'req':
      return `#r=${e}`
    default:
      return '#'
  }
}

const LABEL: Record<RefKind, string> = { msg: 'Open this message', ses: 'Open this agent', tsk: 'Open this task', req: 'Open this request' }

/** The ids found in a text, with where they are. */
export function findRefs(text: string): { id: string; kind: RefKind; index: number }[] {
  const out: { id: string; kind: RefKind; index: number }[] = []
  for (const m of text.matchAll(REF_RE)) out.push({ id: m[0], kind: m[1] as RefKind, index: m.index })
  return out
}

/** Turns the ids in a rendered body's text into links (a[data-ref]); not in pre, a, button or form fields. */
export function linkifyRefs(root: HTMLElement) {
  const doc = root.ownerDocument
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text
    if (!t.data.includes('_')) continue
    const p = t.parentElement
    if (!p || p.closest('pre, a, button, textarea, script, style, svg, [data-ref]')) continue
    if (findRefs(t.data).length) nodes.push(t)
  }
  for (const t of nodes) {
    const text = t.data
    const frag = doc.createDocumentFragment()
    let at = 0
    for (const r of findRefs(text)) {
      if (r.index > at) frag.append(text.slice(at, r.index))
      const a = doc.createElement('a')
      a.setAttribute('href', refHref(r.id))
      a.dataset.ref = r.id
      a.dataset.refKind = r.kind
      a.className = 'mb-ref'
      a.title = LABEL[r.kind]
      a.textContent = r.id
      frag.append(a)
      at = r.index + r.id.length
    }
    if (at < text.length) frag.append(text.slice(at))
    t.replaceWith(frag)
  }
}
