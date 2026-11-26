// minbox's own messages in an agent's stream (stored as the person's, author user, but never their
// words): one quiet event row each, "MINBOX EVENT · …", that opens to show what minbox sent. Chief's
// old digests (ChiefDigest.tsx), a confirmation result and a prompt update (internal/server/promptupdate.go) use it.
import { hhmm, type V3Message } from './data'
import { IconInfo } from '../components/icons'
import './chief.css'

/** The kinds of the person's own messages (author user); minbox writes the others (run_result,
 *  continue, idle_nudge, chief_result, chief_digest, prompt_update, and any it adds later). */
const PERSON_KINDS = new Set<string>(['', 'message', 'note', 'command', 'requests', 'place'])

/** minbox's own notice in a stream, stored as the person's (author user) but never their words. */
export function isMinboxNotice(m: V3Message): boolean {
  return m.author === 'user' && !PERSON_KINDS.has(m.kind ?? 'message')
}

/**
 * minbox's own message in a stream (stored as the person's, but never their words): an event row like
 * a task event's (its icon where an avatar is, no name), labelled "minbox event", with its time. With
 * `text` it opens to show it (collapsed at first); `mono` shows the text in a monospace block (a
 * diff). The agent got it in a <minbox_event> tag; the person reads the plain text.
 */
export function MinboxEventRow({ m, label, text, testid, mono }: { m: V3Message; label: string; text?: string; testid?: string; mono?: boolean }) {
  const waiting = m.delivery && m.delivery !== 'delivered' ? ' · waiting to be delivered' : ''
  const line = (
    <>
      <span className="v-mbev-tag" data-testid="minbox-event-label">
        minbox event
      </span>{' '}
      <span className="v-mbev-what">{label}</span> <span className="v-tm">· {hhmm(m.created_at)}{waiting}</span>
    </>
  )
  return (
    <div className="v-sev v-mbev" data-testid="v3-message" data-kind={m.kind} data-author="minbox" data-message-id={m.id}>
      <span className="v-sev-ic" aria-hidden="true">
        <IconInfo size={12} />
      </span>
      {text !== undefined ? (
        <details className="v-sev-b v-mbev-b" data-testid={testid ?? 'minbox-event'}>
          <summary title="Show what minbox sent">{line}</summary>
          <pre className={'v-mbev-body' + (mono ? ' v-mbev-mono' : '')} data-testid={(testid ?? 'minbox-event') + '-body'}>
            {text}
          </pre>
        </details>
      ) : (
        <span className="v-sev-b v-mbev-b" data-testid={testid ?? 'minbox-event'} title={m.body}>
          {line}
        </span>
      )}
    </div>
  )
}

/** A prompt update as stored: `<minbox_event kind="prompt_update" from="…" to="…">`, the escaped
 *  text, `</minbox_event>`. Its versions and the plain text (entities undone). */
export function parsePromptUpdate(body: string): { from: string; to: string; text: string } {
  const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  const head = /^<minbox_event kind="prompt_update" from="([^"]*)" to="([^"]*)">\n?/.exec(body)
  if (!head) return { from: '', to: '', text: body }
  const inner = body.slice(head[0].length).replace(/\n?<\/minbox_event>\s*$/, '')
  return { from: unescape(head[1]), to: unescape(head[2]), text: unescape(inner) }
}

/** The short name of a version label ("v1.2.0@3f2a9c1b0d4e" → "v1.2.0"). */
function versionName(label: string): string {
  return label.split('@')[0] ?? label
}

/** The row's one line: "Prompt updated" (with the versions when they differ). */
export function promptUpdateLabel(m: V3Message): string {
  const { from, to } = parsePromptUpdate(m.body)
  const a = versionName(from)
  const b = versionName(to)
  return 'Prompt updated' + (a && b && a !== b ? ` · ${a} → ${b}` : '')
}

/** minbox told the agent its instructions and tool descriptions changed: a collapsed event row, the
 *  diff in a monospace block when opened. */
export function PromptUpdateRow({ m }: { m: V3Message }) {
  return <MinboxEventRow m={m} label={promptUpdateLabel(m)} text={parsePromptUpdate(m.body).text} testid="prompt-update" mono />
}
