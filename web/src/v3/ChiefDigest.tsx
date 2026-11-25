// Chief's digest (internal/server/chiefdigest.go): minbox sends Chief a summary of what happened (tasks
// done, needing the person or blocked, new requests, agents that stopped, Chief's confirmations that
// expired) at most every few minutes. The person sets it here; Chief cannot. In Chief's stream each
// digest is one quiet, collapsed row (it is minbox's message to Chief, not the person's).
import { useEffect, useState } from 'react'
import { call } from '../api'
import { hhmm, type V3Message } from './data'
import { useApp } from '../lib/app'
import { Modal } from '../components/ui'
import { IconInfo } from '../components/icons'
import './chief.css'

export type ChiefDigestSettings = {
  enabled: boolean
  interval_min: number
  done: boolean
  attention: boolean
  agents: boolean
  confirms: boolean
}

export const chiefDigestApi = {
  get: () => call<ChiefDigestSettings>('GET', '/api/chief/digest'),
  put: (patch: Partial<ChiefDigestSettings>) => call<ChiefDigestSettings>('PUT', '/api/chief/digest', patch),
}

const KINDS: { key: 'done' | 'attention' | 'agents' | 'confirms'; label: string }[] = [
  { key: 'done', label: 'Tasks that are done (with their report)' },
  { key: 'attention', label: 'Tasks that need you or are blocked, and agents’ new requests' },
  { key: 'agents', label: 'Agents that stopped, exited or crashed' },
  { key: 'confirms', label: 'Chief’s confirmations nobody answered (expired)' },
]

const INTERVALS = [1, 2, 5, 10, 15, 30, 60]

/** The digest's settings: on/off, how often, and which events. */
export function ChiefDigestDialog({ onClose }: { onClose: () => void }) {
  const { error } = useApp()
  const [set, setSet] = useState<ChiefDigestSettings | null>(null)
  useEffect(() => {
    chiefDigestApi.get().then(setSet).catch(error)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const change = (patch: Partial<ChiefDigestSettings>) => {
    if (set) setSet({ ...set, ...patch })
    chiefDigestApi.put(patch).then(setSet).catch(error)
  }
  return (
    <Modal label="Chief’s digest" onClose={onClose} className="w-[min(520px,100%)] p-4">
      <div className="mb-2 text-[15px] font-semibold">Chief’s digest</div>
      <p className="mb-3 text-[13px] opacity-80">
        minbox tells Chief what happened, in one short summary at most every few minutes, so it can tell you what finished and what is next. The summary is information for Chief, never your approval. Only you change these settings.
      </p>
      {set === null ? (
        <p className="text-[13px] opacity-70">Loading…</p>
      ) : (
        <div className="v-chief-digest-set" data-testid="chief-digest-settings">
          <label className="v-chief-digest-opt">
            <input type="checkbox" data-testid="chief-digest-enabled" checked={set.enabled} onChange={(e) => change({ enabled: e.target.checked })} /> Send Chief a digest
          </label>
          <label className="v-chief-digest-opt">
            At most every{' '}
            <select data-testid="chief-digest-interval" value={set.interval_min} disabled={!set.enabled} onChange={(e) => change({ interval_min: Number(e.target.value) })}>
              {INTERVALS.map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'minute' : 'minutes'}
                </option>
              ))}
            </select>
          </label>
          <div className="v-chief-digest-kinds">
            {KINDS.map((k) => (
              <label key={k.key} className="v-chief-digest-opt">
                <input type="checkbox" data-testid={'chief-digest-' + k.key} checked={set[k.key]} disabled={!set.enabled} onChange={(e) => change({ [k.key]: e.target.checked })} /> {k.label}
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="mt-3 flex justify-end">
        <button type="button" className="v-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}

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
