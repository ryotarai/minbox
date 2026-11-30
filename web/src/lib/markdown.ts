import { marked } from 'marked'
import DOMPurify from 'dompurify'

marked.setOptions({ gfm: true, breaks: false })
// GFM also strikes through `~one~`, which mangles "10~20分" and "~/work … ~/foo".
// Only `~~two~~` strikes through: a single tilde stays plain text (returning
// undefined skips strikethrough; false falls back to marked's own tokenizer).
marked.use({ tokenizer: { del: (src) => (src.startsWith('~~') ? false : undefined) } })

/**
 * Where a bare URL ends in CJK writing: GFM's literal autolink runs to the next white space or <,
 * so "https://x/pull/15（ブランチ）" linked the paren too. A bare URL stops before full-width
 * punctuation and spaces (（）「」、。，．！？：；【】 and the like), general punctuation (… — “”),
 * and CJK letters right after it. ASCII stays as marked has it (balanced "(…)", trailing "." etc.).
 */
export const URL_STOP = /[ -⁯⺀-⿿　-鿿ꥠ-꥿가-퟿豈-﫿︐-﹯＀-￯]/u

marked.use({
  tokenizer: {
    url(src) {
      const m = this.rules.inline.url.exec(src)
      if (!m || m[2] === '@') return false
      const cut = m[0].search(URL_STOP)
      if (cut < 0) return false
      // marked's own tokenizer on the text before the stop (it still trims trailing ASCII punctuation).
      return marked.Tokenizer.prototype.url.call(this, src.slice(0, cut))
    },
  },
})

/**
 * Renders Markdown to sanitized HTML. With `breaks` a single newline becomes a
 * <br> (GitHub-comment behaviour; code blocks are untouched). Used for text a
 * person typed; agent prose stays CommonMark-strict.
 */
export function renderMarkdown(src: string, opts: { breaks?: boolean } = {}): string {
  const html = marked.parse(src.replace(/\r\n?/g, '\n'), { async: false, breaks: !!opts.breaks }) as string
  const body = DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'link', 'meta', 'base'], RETURN_DOM: true }) as HTMLElement
  dropRemoteLoads(body)
  return body.innerHTML
}

/**
 * A URL the browser would fetch from somewhere else: any scheme but data: and blob:, or a
 * protocol-relative one (//host, \\host). Relative URLs stay on this minbox.
 */
export function isRemoteUrl(url: string): boolean {
  // eslint-disable-next-line no-control-regex
  const u = url.replace(/[\u0000-\u0020\u007f-\u00a0]+/g, '')
  if (/^[\\/]{2}/.test(u)) return true
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(u)
  return !!scheme && !/^(data|blob)$/i.test(scheme[1]!)
}

/**
 * Nothing rendered from Markdown loads from elsewhere when it is shown (a remote image would tell its
 * host that the person looked, and what the URL carries): remote images become a note with the URL,
 * remote src / srcset / poster / background / xlink:href are dropped, and so is any style with url().
 * Links stay: they load only when the person clicks.
 */
export function dropRemoteLoads(root: HTMLElement) {
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.hasAttribute('srcset')) el.removeAttribute('srcset')
    if (el.hasAttribute('background')) el.removeAttribute('background')
    if (/url\s*\(/i.test(el.getAttribute('style') ?? '')) el.removeAttribute('style')
    for (const attr of ['src', 'poster', 'data', 'xlink:href', 'formaction', 'action']) {
      const v = el.getAttribute(attr)
      if (v === null || !isRemoteUrl(v)) continue
      if (el.tagName === 'IMG' && attr === 'src') {
        el.replaceWith(Object.assign(document.createElement('span'), { className: 'text-[12px] text-subtle', textContent: `[remote image not shown: ${v}]`, title: 'Remote images are not loaded' }))
        break
      }
      el.removeAttribute(attr)
    }
    if (el.tagName !== 'A' && el.hasAttribute('href') && isRemoteUrl(el.getAttribute('href')!)) el.removeAttribute('href') // svg <image href>, <use href>
  }
}

export type Segment =
  | { kind: 'md'; text: string }
  | { kind: 'question'; index: number }
  | { kind: 'actions'; start: number; count: number }

const OPEN = /^\s*:::\s*(question(?:-multi|-text)?|actions)\s*$/
const CLOSE = /^\s*:::\s*$/
const CHOICE = /^\s*(?:[-*+]|\d+[.)])\s+/
const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[( |x|X)\]\s+\S/
const REC = /^\s*(?:Recommended|Recommendation|➡️|->|=>|→)\s*:?/

/**
 * Splits an agent message into Markdown, its question blocks and its action
 * blocks, numbered in the order the server parsed them (a question block with
 * no prompt line is not a question; an actions block yields one per item).
 */
export function splitQuestions(body: string): Segment[] {
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  const out: Segment[] = []
  let buf: string[] = []
  let index = 0
  let fence = false
  const flush = () => {
    const text = buf.join('\n')
    if (text.trim()) out.push({ kind: 'md', text })
    buf = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.trim().startsWith('```')) fence = !fence
    const m = fence ? null : OPEN.exec(line)
    if (!m) {
      buf.push(line)
      continue
    }
    let j = i + 1
    const block: string[] = []
    for (; j < lines.length && !CLOSE.test(lines[j]!); j++) block.push(lines[j]!)
    if (m[1] === 'actions') {
      const count = block.filter((l) => TASK.test(l)).length
      if (count > 0) {
        flush()
        out.push({ kind: 'actions', start: index, count })
        index += count
      }
    } else {
      const valid = block.some((l) => l.trim() !== '' && !CHOICE.test(l) && !REC.test(l))
      if (valid) {
        flush()
        out.push({ kind: 'question', index: index++ })
      }
    }
    i = j
  }
  flush()
  return out
}

/** Strips question/action blocks: a message's prose, for one-line previews. */
export function proseOf(body: string): string {
  return splitQuestions(body)
    .filter((s) => s.kind === 'md')
    .map((s) => (s as { text: string }).text)
    .join('\n')
}
