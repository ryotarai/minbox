import { useCallback, useEffect, useState } from 'react'
import { api, type PushEvents, type PushSubscriptionInfo } from '../api'
import { useApp } from '../lib/app'
import { currentSubscription, disablePush, enablePush, endpointHash, pushSupport, type PushSupport } from '../lib/push'
import { Button, Segmented, cx } from './ui'

// Settings › Notifications › Push notifications: this browser (a phone's home-screen app, usually)
// gets a system notification for each new message from an agent, like a Slack destination does,
// with no tab open. Every subscribed browser is listed so an old phone can be removed.

function ago(iso?: string | null): string {
  if (!iso) return ''
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (min < 1) return 'just now'
  return min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`
}

/** Why push cannot be enabled here, in words; null when it can. */
function blocker(s: PushSupport): string | null {
  switch (s) {
    case 'insecure':
      return 'Push notifications need HTTPS. Open minbox at its Tailscale address (minbox start --tailscale), not over plain http.'
    case 'ios-install':
      return 'On iPhone and iPad, push works only in the home-screen app (iOS 16.4 or later): tap Share › Add to Home Screen, open minbox from there, pair it, then enable here.'
    case 'unsupported':
      return 'This browser does not support push notifications.'
    case 'denied':
      return 'Notifications are blocked for this site. Allow them in the browser’s site settings, then come back.'
    default:
      return null
  }
}

const eventOptions: { value: PushEvents; label: string }[] = [
  { value: 'all', label: 'Every message' },
  { value: 'action', label: 'Needs you only' },
]

export function PushSection() {
  const { error, isPhone } = useApp()
  const [support, setSupport] = useState<PushSupport>(() => pushSupport())
  const [subs, setSubs] = useState<PushSubscriptionInfo[] | null>(null)
  // The hash of this browser's endpoint ('' when it has no subscription).
  const [mine, setMine] = useState('')
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string } | 'sending'>>({})

  const load = useCallback(() => {
    setSupport(pushSupport())
    api
      .push()
      .then((d) => setSubs(d.subscriptions ?? []))
      .catch(error)
    currentSubscription()
      .then(async (s) => setMine(s ? await endpointHash(s.endpoint) : ''))
      .catch(() => setMine(''))
  }, [error])
  useEffect(() => {
    load()
    window.addEventListener('minbox:notifications', load)
    return () => window.removeEventListener('minbox:notifications', load)
  }, [load])

  const here = subs?.find((s) => mine !== '' && s.endpoint_sha256 === mine)
  const why = blocker(support)
  const state = why ? support : here ? 'on' : 'off'

  const enable = async () => {
    setBusy(true)
    try {
      await enablePush()
    } catch (e) {
      error(e)
    } finally {
      setBusy(false)
      load()
    }
  }
  const disable = async () => {
    setBusy(true)
    try {
      await disablePush(here?.id)
    } catch (e) {
      error(e)
    } finally {
      setBusy(false)
      load()
    }
  }
  const test = (s: PushSubscriptionInfo) => {
    setResults((r) => ({ ...r, [s.id]: 'sending' }))
    api
      .pushTest(s.id)
      .then((res) => setResults((r) => ({ ...r, [s.id]: { ok: res.ok, text: res.ok ? 'Test sent' : res.removed ? `Removed: ${res.error}` : res.error || 'Failed' } })))
      .catch((e) => setResults((r) => ({ ...r, [s.id]: { ok: false, text: String(e?.message ?? e) } })))
      .finally(load)
  }
  const remove = (s: PushSubscriptionInfo) => {
    const p = s === here ? disablePush(s.id) : api.pushUnsubscribe(s.id).then(() => {})
    p.catch(error).finally(load)
  }

  return (
    <section className="flex max-w-[860px] flex-col gap-3" data-testid="push-section">
      <h2 className="m-0 text-[14px] font-[650] text-muted">Push notifications on this device</h2>
      <p className="m-0 max-w-[680px] text-[13.5px] leading-[1.6] text-muted">
        Get a system notification on this phone or computer for each new message from an agent, the same messages the destinations above get, without minbox open. Tapping one opens its task.
      </p>
      <div className={cx('flex gap-3 rounded-xl border border-line bg-surface px-4 py-3.5', isPhone ? 'flex-col' : 'items-center')}>
        <span data-testid="push-state" data-state={state} className={cx('flex-1 text-[13.5px] leading-[1.5]', why ? 'text-muted' : state === 'on' ? 'text-ok' : 'text-fg')}>
          {why ?? (state === 'on' ? 'On for this browser.' : 'Off for this browser.')}
        </span>
        {!why && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {state === 'on' && here ? (
              <>
                <Button size="sm" data-testid="push-test" disabled={results[here.id] === 'sending'} onClick={() => test(here)}>
                  Send test notification
                </Button>
                <Button size="sm" variant="quiet" data-testid="push-disable" disabled={busy} onClick={disable}>
                  Turn off
                </Button>
              </>
            ) : (
              <Button variant="primary" data-testid="push-enable" disabled={busy || !subs} onClick={enable}>
                {busy ? 'Turning on…' : 'Turn on for this browser'}
              </Button>
            )}
          </div>
        )}
      </div>

      {subs && subs.length > 0 && (
        <div data-testid="push-list" className="flex flex-col rounded-xl border border-line bg-surface">
          {subs.map((s) => {
            const res = results[s.id]
            const failed = !!s.last_error
            return (
              <div
                key={s.id}
                data-testid="push-row"
                data-this={s === here ? 'true' : undefined}
                className={cx('box-border flex gap-3 border-b border-[#1d1d22] px-4 py-3 last:border-b-0 [[data-theme=light]_&]:border-line', isPhone ? 'flex-col' : 'items-center')}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[14px] font-[650]" data-testid="push-label">
                      {s.label || s.device_name || 'Browser'}
                    </span>
                    {s === here && <span className="rounded border border-linestrong px-1.5 text-[11px] leading-[17px] text-muted">This browser</span>}
                  </span>
                  <span className="truncate text-[12px] text-subtle">
                    {s.device_name ? `Paired as ${s.device_name}` : 'Paired device'} · added {ago(s.created_at)}
                  </span>
                  <span data-testid="push-status" data-state={failed ? 'failed' : s.last_ok_at ? 'ok' : 'never'} className={cx('text-[12px]', failed ? 'text-danger' : 'text-subtle')}>
                    {failed ? `Failed ${ago(s.last_error_at)}: ${s.last_error}` : s.last_ok_at ? `Last sent ${ago(s.last_ok_at)}` : 'Nothing sent yet'}
                  </span>
                  {res && (
                    <span data-testid="push-test-result" className={cx('text-[12px]', res !== 'sending' && !res.ok ? 'text-danger' : 'text-ok')}>
                      {res === 'sending' ? 'Sending…' : res.text}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Segmented size="sm" value={s.events} options={eventOptions} testidPrefix="push-events" onChange={(v) => api.pushSetEvents(s.id, v).then(load).catch(error)} />
                  {s !== here && (
                    <Button size="sm" data-testid="push-row-test" disabled={res === 'sending'} onClick={() => test(s)}>
                      Send test
                    </Button>
                  )}
                  <Button size="sm" variant="quiet" data-testid="push-remove" onClick={() => remove(s)}>
                    Remove
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
