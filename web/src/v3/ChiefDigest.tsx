// The digests of events minbox once sent Chief (internal/server/minboxevent.go). minbox no longer
// sends digests (Chief runs only when the person writes to it); older ones still show, each as one
// quiet, collapsed row (minbox's message to Chief, not the person's). The row itself and
// isMinboxNotice live in MinboxEvent.tsx.
import { type V3Message } from './data'
import { MinboxEventRow } from './MinboxEvent'
import './chief.css'

/** A digest's one line: "Digest for Chief · N events". */
export function digestLabel(m: V3Message): string {
  const count = /^minbox digest: (\d+) event/.exec(m.body.split('\n', 1)[0] ?? '')?.[1]
  return 'Digest for Chief' + (count ? ` · ${count} ${count === '1' ? 'event' : 'events'}` : '')
}

/** A digest in Chief's stream: one quiet event row, the text when opened. */
export function ChiefDigestRow({ m }: { m: V3Message }) {
  return <MinboxEventRow m={m} label={digestLabel(m)} text={m.body} testid="chief-digest" />
}
