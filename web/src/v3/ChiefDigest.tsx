// minbox's own notices in a stream (MinboxEventRow): a confirmation's result in Chief's stream, and
// the digests of events minbox once sent Chief (internal/server/minboxevent.go). minbox no longer
// sends digests (Chief runs only when the person writes to it); older ones still show, each as one
// quiet, collapsed row (minbox's message to Chief, not the person's).
import { hhmm, type V3Message } from './data'
import { IconInfo } from '../components/icons'
import './chief.css'

/** The kinds of the person's own messages (author user); minbox writes the others (run_result,
 *  continue, idle_nudge, chief_result, chief_digest, and any it adds later). */
const PERSON_KINDS = new Set<string>(['', 'message', 'note', 'command', 'requests', 'place'])

/** minbox's own notice in a stream, stored as the person's (author user) but never their words. */
export function isMinboxNotice(m: V3Message): boolean {
  return m.author === 'user' && !PERSON_KINDS.has(m.kind ?? 'message')
}

/** A digest's one line: "Digest for Chief · N events". */
export function digestLabel(m: V3Message): string {
  const count = /^minbox digest: (\d+) event/.exec(m.body.split('\n', 1)[0] ?? '')?.[1]
  return 'Digest for Chief' + (count ? ` · ${count} ${count === '1' ? 'event' : 'events'}` : '')
}

/**
 * minbox's own message in a stream (stored as the person's, but never their words): an event row like
 * a task event's (its icon where an avatar is, no name), labelled "minbox event", with its time. With
 * `text` it opens to show it (collapsed at first). The agent got it in a <minbox_event> tag; the
 * person reads the plain text.
 */
export function MinboxEventRow({ m, label, text, testid }: { m: V3Message; label: string; text?: string; testid?: string }) {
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
          <pre className="v-mbev-body" data-testid={(testid ?? 'minbox-event') + '-body'}>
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

/** A digest in Chief's stream: one quiet event row, the text when opened. */
export function ChiefDigestRow({ m }: { m: V3Message }) {
  return <MinboxEventRow m={m} label={digestLabel(m)} text={m.body} testid="chief-digest" />
}
