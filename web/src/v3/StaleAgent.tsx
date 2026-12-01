// A running agent that loaded an older minbox mod or older instructions than a restart would give it
// (the server's stale / stale_reasons, see internal/server/stale.go): a banner under the agent's
// header with Restart. Older instructions alone need no restart (minbox sends the agent the diff when
// it reaches minbox again): then the banner is a grey note that says so, without Restart. Dismissing
// hides it for the version the agent runs (run_version); a restart, or another change, brings it back
// if needed.
import { useEffect, useState } from 'react'
import { api, type Session } from '../api'
import { useApp } from '../lib/app'

const KEY = 'minbox.staleDismissed'
const EVENT = 'minbox-stale-dismissed'

/** What a dismissal covers: the version the agent runs and the reasons shown for it. */
function dismissKey(s: Session): string {
  return `${s.run_version ?? ''}:${(s.stale_reasons ?? []).join(',')}`
}

function readDismissed(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

function dismiss(s: Session) {
  const all = readDismissed()
  all[s.id] = dismissKey(s)
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // no storage: dismissed for this page only (the event below)
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { id: s.id, key: all[s.id] } }))
}

/** Whether the agent's stale notice is up: stale and not dismissed for this version. */
export function useStaleShown(s: Session): boolean {
  const [dismissed, setDismissed] = useState<Record<string, string>>(readDismissed)
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; key: string }>).detail
      setDismissed((cur) => ({ ...cur, ...readDismissed(), ...(d ? { [d.id]: d.key } : {}) }))
    }
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
  return !!s.stale && s.kind !== 'shell' && s.status !== 'ended' && dismissed[s.id] !== dismissKey(s)
}

/** Started by a minbox from before the record: what it loaded is not known. */
function unknown(s: Session): boolean {
  return (s.stale_reasons ?? []).includes('unknown')
}

/** What is older, in words (without the environment variables). */
function whatMinbox(r: string[]): string {
  if (r.includes('plugin')) return r.includes('prompt') ? 'an older minbox mod and instructions' : 'an older minbox mod'
  return r.includes('prompt') ? 'older minbox instructions' : ''
}

/** The agent's own settings that are older (its variables, its custom agent's), in words. */
function whatOwn(s: Session): string {
  const r = s.stale_reasons ?? []
  const parts: string[] = []
  if (r.includes('env')) parts.push('its previous environment variables')
  if (r.includes('custom_agent')) parts.push(`the previous settings of ${s.custom_agent_name || 'its custom agent'}`)
  return parts.length ? `with ${parts.join(' and ')}` : ''
}

/** What is older, in words. */
function what(s: Session): string {
  const m = whatMinbox(s.stale_reasons ?? [])
  const own = whatOwn(s)
  if (!own) return m
  return m ? `${m}, ${own}` : own
}

/**
 * Only the instructions are older: minbox sends the agent the changes itself (a prompt_update, see
 * internal/server/promptupdate.go) as soon as it reaches minbox again, so nothing is asked of the
 * person and the banner is a quiet note without Restart.
 */
function selfUpdating(s: Session): boolean {
  const r = s.stale_reasons ?? []
  return r.length > 0 && r.every((x) => x === 'prompt')
}

/** The banner's sentence. */
function sentence(s: Session): string {
  const r = s.stale_reasons ?? []
  if (r.includes('env') && !r.includes('custom_agent') && !whatMinbox(r)) return 'This agent is running with its previous environment variables. Restart it to apply the new environment variables.'
  return `This agent is running ${what(s)}. Restart it to pick up the changes.`
}

/** The banner under the agent's header. */
export function StaleAgentBanner({ session }: { session: Session }) {
  const { error } = useApp()
  const shown = useStaleShown(session)
  const [busy, setBusy] = useState(false)
  if (!shown) return null
  const restart = () => {
    setBusy(true)
    api
      .restartSession(session.id)
      .catch(error)
      .finally(() => setBusy(false))
  }
  if (selfUpdating(session)) {
    return (
      <div className="v-stale is-note" role="status" data-testid="stale-agent-banner" data-reasons={(session.stale_reasons ?? []).join(' ')}>
        <span className="v-stale-dot" aria-hidden="true" />
        <span className="v-stale-txt">This agent hasn’t received the latest minbox instructions yet. minbox sends them as soon as it reconnects; no restart needed.</span>
        <span className="v-stale-acts">
          <button type="button" className="v-btn" data-testid="stale-agent-dismiss" title="Hide this until the agent's version changes" onClick={() => dismiss(session)}>
            Dismiss
          </button>
        </span>
      </div>
    )
  }
  return (
    <div className="v-stale" role="status" data-testid="stale-agent-banner" data-reasons={(session.stale_reasons ?? []).join(' ')}>
      <span className="v-stale-dot" aria-hidden="true" />
      <span className="v-stale-txt">
        {unknown(session)
          ? 'This agent was started by an older minbox. Restart it to pick up the current mod and instructions.'
          : sentence(session)}
      </span>
      <span className="v-stale-acts">
        <button type="button" className="v-btn pri" data-testid="stale-agent-restart" disabled={busy} title="Restart the agent: it resumes its conversation with the current minbox" onClick={restart}>
          {busy ? 'Restarting…' : 'Restart'}
        </button>
        <button type="button" className="v-btn" data-testid="stale-agent-dismiss" title="Hide this until the agent's version changes" onClick={() => dismiss(session)}>
          Dismiss
        </button>
      </span>
    </div>
  )
}

