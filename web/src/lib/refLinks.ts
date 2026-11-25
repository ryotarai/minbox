/**
 * minbox ids in a message's text become links inside the app: msg_… (the message, in its agent's
 * stream, scrolled to and flashed), ses_… (the agent), tsk_… (the task), req_… (the request, on its
 * task). Chief names what it did by them; one tap opens it. The id is the whole token (prefix,
 * underscore, the 20 hex digits store.NewID makes), not part of a longer word. The link shows a word,
 * not the id: メッセージ for a message, a task's or a request's title and an agent's name (タスク, 依頼,
 * エージェント until it is known, or when it cannot be); the id stays in its tooltip and its href. The
 * href is built here from the id alone (an in-app hash); nothing else of the text goes into it. Ids in
 * code blocks and in links stay as they are; an inline code span that is only an id becomes the link.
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

/** The word a linked id shows until (or unless) its title or name is known. Japanese, as the person asked. */
export const REF_WORD: Record<RefKind, string> = { msg: 'メッセージ', ses: 'エージェント', tsk: 'タスク', req: '依頼' }

const LABEL_MAX = 40

// Characters a reader cannot see or that reorder text (controls, bidi, zero-width, other format and
// default-ignorable characters, as the server's visible() marks them): dropped from a label.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f­͏؜ᅟᅠ᠎​-‏‪-‮⁠-⁩ㅤ︀-️﻿ﾠ]|\p{Cf}|\p{Default_Ignorable_Code_Point}/gu

/**
 * A title or name as a link's label: hidden and bidi characters dropped, any run of white space one
 * space, at most 40 characters (…). Empty when nothing visible is left. Set it as text, never as HTML.
 */
export function refLabelText(raw: string): string {
  const t = raw.replace(HIDDEN, '').replace(/[\s\p{Z}]+/gu, ' ').trim()
  const cs = Array.from(t)
  return cs.length > LABEL_MAX ? cs.slice(0, LABEL_MAX - 1).join('').trimEnd() + '…' : t
}

/** The title or name already at hand for an id (undefined: not known yet). */
export type RefLabeler = (id: string, kind: RefKind) => string | undefined

/** What a linked id shows: its title or name (cleaned) when known, else its kind's word. */
export function refLabel(id: string, kind: RefKind, known?: RefLabeler): string {
  return (kind !== 'msg' && refLabelText(known?.(id, kind) ?? '')) || REF_WORD[kind]
}

/** The ids found in a text, with where they are. */
export function findRefs(text: string): { id: string; kind: RefKind; index: number }[] {
  const out: { id: string; kind: RefKind; index: number }[] = []
  for (const m of text.matchAll(REF_RE)) out.push({ id: m[0], kind: m[1] as RefKind, index: m.index })
  return out
}

/** Makes a an in-app link to the id, showing label (as text); the id is its tooltip. */
function makeRef(a: HTMLElement, id: string, kind: RefKind, label: string) {
  a.setAttribute('href', refHref(id))
  a.dataset.ref = id
  a.dataset.refKind = kind
  a.className = 'mb-ref'
  a.title = id
  a.textContent = label
}

/** Shows a title or name that arrived after the links were drawn on every worded link to id in root. */
export function relabelRefs(root: ParentNode, id: string, label: string) {
  const kind = refKind(id)
  if (!kind) return
  const text = refLabel(id, kind, () => label)
  for (const a of Array.from(root.querySelectorAll<HTMLElement>(`a.mb-ref[data-ref="${id}"]:not([data-ref-raw])`))) {
    if (a.textContent !== text) a.textContent = text
  }
}

/**
 * Turns the ids in a rendered body's text into links (a[data-ref]) showing a word (known: the titles
 * and names already at hand); not in pre, a, button or form fields. An inline code span that is only an
 * id becomes the link; in a longer code span the id is linked but shown as it is (data-ref-raw).
 */
export function linkifyRefs(root: HTMLElement, known?: RefLabeler) {
  const doc = root.ownerDocument
  for (const code of Array.from(root.querySelectorAll('code'))) {
    if (code.children.length || code.closest('pre, a, button, [data-ref]')) continue
    const id = (code.textContent ?? '').trim()
    const kind = refKind(id)
    if (!kind) continue
    const a = doc.createElement('a')
    makeRef(a, id, kind, refLabel(id, kind, known))
    code.replaceWith(a)
  }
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
    const inCode = !!t.parentElement?.closest('code')
    const frag = doc.createDocumentFragment()
    let at = 0
    for (const r of findRefs(text)) {
      if (r.index > at) frag.append(text.slice(at, r.index))
      const a = doc.createElement('a')
      makeRef(a, r.id, r.kind, inCode ? r.id : refLabel(r.id, r.kind, known))
      if (inCode) a.dataset.refRaw = ''
      frag.append(a)
      at = r.index + r.id.length
    }
    if (at < text.length) frag.append(text.slice(at))
    t.replaceWith(frag)
  }
}
