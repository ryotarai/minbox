// Chief's digest (internal/server/chiefdigest.go): minbox sends Chief a summary of what happened (tasks
// done, needing the person or blocked, new requests, agents that stopped, Chief's confirmations that
// expired) at most every few minutes. The person sets it here; Chief cannot. In Chief's stream each
// digest is one quiet, collapsed row (it is minbox's message to Chief, not the person's).
import { useEffect, useState } from 'react'
import { call } from '../api'
import type { V3Message } from './data'
import { useApp } from '../lib/app'
import { Modal } from '../components/ui'
import { IconInfo } from '../components/icons'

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

function hhmm(at: string): string {
  const d = new Date(at)
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/** A digest in Chief's stream: one quiet line, the text when opened. */
export function ChiefDigestRow({ m }: { m: V3Message }) {
  const head = m.body.split('\n', 1)[0]
  const count = /^minbox digest: (\d+) event/.exec(head)?.[1]
  return (
    <div className="v-msg cont" data-testid="v3-message" data-kind="chief_digest" data-message-id={m.id}>
      <details className="v-bd v-chief-digest" data-testid="chief-digest">
        <summary>
          <IconInfo size={12} /> minbox digest for Chief{count ? ` · ${count} ${count === '1' ? 'event' : 'events'}` : ''} ({hhmm(m.created_at)}){m.delivery && m.delivery !== 'delivered' ? ' · waiting to be delivered' : ''}
        </summary>
        <pre className="v-chief-digest-body" data-testid="chief-digest-body">
          {m.body}
        </pre>
      </details>
    </div>
  )
}
