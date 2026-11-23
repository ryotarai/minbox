import { useCallback, useEffect, useState } from 'react'
import { api, type Passkey } from '../api'
import { useApp } from '../lib/app'
import { deviceName } from '../lib/device'
import { shortTime } from '../lib/format'
import { passkeyUnavailable, registerPasskey } from '../lib/passkey'
import { Button, cx } from './ui'

/** Settings › Passkeys: register passkeys here, so that a browser not paired yet can sign in with one. */
export function PasskeysSection() {
  const { error, toast, devicesVersion } = useApp()
  const [data, setData] = useState<{ passkeys: Passkey[]; rp_id: string; unavailable: string } | null>(null)
  const [name, setName] = useState(() => deviceName().replace(/^\w+ on /, ''))
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const load = useCallback(() => {
    api.passkeys().then(setData).catch(error)
  }, [error])
  useEffect(load, [load, devicesVersion])
  const why = passkeyUnavailable() || data?.unavailable || ''
  const register = async () => {
    setBusy(true)
    try {
      if (await registerPasskey(name.trim())) {
        toast(`Registered the passkey ${name.trim()}`)
        load()
      }
    } catch (e) {
      error(e)
    } finally {
      setBusy(false)
    }
  }
  const act = (p: Promise<unknown>, msg: string) =>
    p
      .then(() => {
        toast(msg)
        load()
      })
      .catch(error)
  const saveName = () => {
    if (!editing) return
    const n = editing.name.trim()
    setEditing(null)
    if (n) act(api.renamePasskey(editing.id, n), `Renamed the passkey to ${n}`)
  }
  return (
    <>
      <p className="m-0 max-w-[680px] text-[13.5px] leading-[1.6] text-muted">
        A browser not paired yet can sign in with a passkey registered here, instead of waiting for its pairing code to be accepted. It is paired then, and shows in Devices as
        “Passkey: <i>name</i> on <i>browser</i>”. A passkey works only on the host name it was registered on
        {data?.rp_id ? (
          <>
            {' '}
            (here: <code className="mono rounded bg-chip px-[5px] text-[12.5px]">{data.rp_id}</code>)
          </>
        ) : null}
        : register one on each address you open minbox at. Deleting a passkey does not sign out the browsers that used it: revoke them in Devices. Revoking the browser a passkey was registered from deletes the passkey.
      </p>
      <section className="flex max-w-[860px] flex-col gap-2.5">
        <h2 className="m-0 text-[14px] font-[650] text-muted">Register a passkey</h2>
        {why ? (
          <span className="text-[13px] text-dangerfg" data-testid="passkey-unavailable">
            {why}
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <input
              data-testid="passkey-name"
              aria-label="Passkey name"
              placeholder="Name, e.g. iPhone"
              value={name}
              maxLength={64}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && name.trim() && !busy) void register()
              }}
              className="h-9 w-[260px] rounded-lg border border-linestrong bg-sunken px-3 text-[14px] text-fg outline-none focus:border-accent"
            />
            <Button variant="primary" data-testid="passkey-register" disabled={!name.trim() || busy} onClick={() => void register()}>
              {busy ? 'Waiting for the passkey…' : 'Register a passkey'}
            </Button>
          </div>
        )}
      </section>
      <section className="flex max-w-[860px] flex-col gap-2.5">
        <h2 className="m-0 text-[14px] font-[650] text-muted">Passkeys ({data?.passkeys.length ?? 0})</h2>
        <div className="flex flex-col rounded-xl border border-line bg-surface">
          {data?.passkeys.length === 0 && <span className="px-4 py-5 text-[13px] text-subtle">None yet.</span>}
          {data?.passkeys.map((p) => (
            <div key={p.id} data-testid="passkey-row" className="flex min-h-14 items-center gap-3.5 border-b border-[#1d1d22] px-4 py-3 last:border-b-0 [[data-theme=light]_&]:border-line">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                {editing?.id === p.id ? (
                  <input
                    autoFocus
                    data-testid="passkey-rename-input"
                    aria-label="New name"
                    value={editing.name}
                    maxLength={64}
                    onChange={(e) => setEditing({ id: p.id, name: e.target.value })}
                    onBlur={saveName}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveName()
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        setEditing(null)
                      }
                    }}
                    className="h-8 w-[260px] rounded-md border border-accent bg-sunken px-2 text-[14px] text-fg outline-none"
                  />
                ) : (
                  <span className="flex items-center gap-2 text-[14px] font-semibold" data-testid="passkey-name-label">
                    {p.name}
                    {p.synced && <span className="rounded border border-linestrong px-1.5 text-[11px] font-normal leading-[17px] text-muted">Synced</span>}
                  </span>
                )}
                <span className={cx('mono truncate text-[11.5px]', p.this_host ? 'text-muted' : 'text-subtle')} data-testid="passkey-host">
                  {p.rp_id}
                  {p.this_host ? ' (this host)' : ' (another host: not offered here)'} · {p.algorithm} · added {shortTime(p.created_at)} · {p.last_used_at ? `last used ${shortTime(p.last_used_at)}` : 'never used'}
                </span>
                <span className="truncate text-[11.5px] text-subtle" data-testid="passkey-from">
                  Registered from {p.created_from || 'a browser'} (revoking it deletes this passkey)
                </span>
              </div>
              <Button size="sm" variant="quiet" data-testid="passkey-rename" onClick={() => setEditing({ id: p.id, name: p.name })}>
                Rename
              </Button>
              <Button
                size="sm"
                variant="quiet"
                className="text-danger"
                data-testid="passkey-delete"
                onClick={() => {
                  if (window.confirm(`Delete the passkey ${p.name}? It can no longer sign in. Browsers that already signed in with it stay paired (revoke them in Devices).`))
                    act(api.deletePasskey(p.id), `Deleted the passkey ${p.name}`)
                }}
              >
                Delete
              </Button>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}
