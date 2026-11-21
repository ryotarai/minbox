// The Claude subscription's usage limits, next to a Claude agent's kind in its header: how much of
// the 5-hour and the weekly window is used. The figures are the latest any Claude agent under minbox
// reported (Claude Code measures them from its API responses; the minbox mod forwards them: see
// internal/server/usage.go). Nothing shows before a report; a report older than STALE_MS is dimmed
// and says how old it is. Beside each figure, a linear forecast: how much will be used at the reset at
// the pace so far (lib/usageForecast.ts), or when it runs out, if that comes first.
import { useEffect, useState } from 'react'
import { call } from '../api'
import { forecastUsage, WINDOW_MS, type UsageForecast } from '../lib/usageForecast'

export type UsageWindow = { kind: string; used_percent: number; resets_at?: string }
export type UsageSnapshot = { windows: UsageWindow[]; reported_at: string; session_id: string; session_name?: string; host_id?: string; host_name?: string }

/** A report older than this is marked stale. */
export const STALE_MS = 30 * 60_000

const WINDOWS: Record<string, { short: string; long: string }> = {
  five_hour: { short: '5h', long: '5-hour limit' },
  seven_day: { short: 'wk', long: 'Weekly limit' },
  spend_limit: { short: 'spend', long: 'Spend limit' },
}

/** The latest usage report, reloaded on the server's `usage` event (window "minbox:usage"). */
export function useUsage(): UsageSnapshot | null {
  const [snap, setSnap] = useState<UsageSnapshot | null>(null)
  useEffect(() => {
    let alive = true
    const load = () =>
      call<{ usage: UsageSnapshot | null }>('GET', '/api/v3/usage')
        .then((r) => alive && setSnap(r.usage && r.usage.windows?.length ? r.usage : null))
        .catch(() => {
          /* an older server, or offline: nothing shows */
        })
    load()
    window.addEventListener('minbox:usage', load)
    return () => {
      alive = false
      window.removeEventListener('minbox:usage', load)
    }
  }, [])
  return snap
}

/** Redraws every minute (the age and the reset countdowns move); answers the time now. */
function useMinute(): number {
  const [, setTick] = useState(0)
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), 60_000)
    return () => window.clearInterval(t)
  }, [])
  return Date.now()
}

function span(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 1) return 'less than a minute'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 48) return m % 60 && h < 10 ? `${h} h ${m % 60} min` : `${h} h`
  return `${Math.round(h / 24)} days`
}

function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}

function when(d: Date, now: number): string {
  const sameDay = new Date(now).toDateString() === d.toDateString()
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return sameDay ? time : `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${time}`
}

/** A time for the chip: "17:40" today, "Sun 17:40" on another day. */
function short(d: Date, now: number): string {
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

type Shown = { kind: string; short: string; long: string; used: number; resets: Date | null; reset: boolean; forecast: UsageForecast | null }

/** The windows to show, with how much of each is used: a window whose reset time has passed is unused again. */
export function shownWindows(snap: UsageSnapshot, now: number): Shown[] {
  const out: Shown[] = []
  for (const w of snap.windows) {
    const names = WINDOWS[w.kind]
    if (!names) continue
    const resets = w.resets_at ? new Date(w.resets_at) : null
    const reset = !!resets && resets.getTime() <= now
    const used = reset ? 0 : Math.max(0, w.used_percent)
    const forecast = resets && !reset && WINDOW_MS[w.kind] ? forecastUsage(used, resets.getTime(), WINDOW_MS[w.kind], now) : null
    out.push({ kind: w.kind, ...names, used, resets, reset, forecast })
  }
  return out
}

/** The compact readout: "5h ▮ 62% → out ~17:40 · wk ▮ 18% → ~42% used", the tooltip says the rest. */
export function UsageLimits({ className }: { className?: string }) {
  const snap = useUsage()
  const now = useMinute()
  if (!snap) return null
  const shown = shownWindows(snap, now)
  if (!shown.length) return null
  const age = now - new Date(snap.reported_at).getTime()
  const stale = age > STALE_MS
  const who = [snap.session_name, snap.host_name && snap.host_id !== 'local' ? `on ${snap.host_name}` : ''].filter(Boolean).join(' ')
  const title = [
    `Claude usage limits — as of ${ago(age)}${who ? ` (reported by ${who})` : ''}${stale ? '; may be out of date' : ''}`,
    ...shown.map((w) => {
      const r = w.resets ? (w.reset ? `reset at ${when(w.resets, now)}; no reading since` : `resets ${when(w.resets, now)} (in ${span(w.resets.getTime() - now)})`) : ''
      const f = w.forecast
      const pace = !f ? '' : f.runsOutAt !== null ? `; at this pace it runs out ~${when(new Date(f.runsOutAt), now)}` : `; at this pace ~${Math.round(f.usedAtReset)}% used at reset`
      return `${w.long}: ${Math.round(w.used)}% used${r ? ` — ${r}` : ''}${pace}`
    }),
    'The latest figures any Claude agent here reported; agents signed in to other accounts overwrite them.',
  ].join('\n')
  return (
    <span className={'v-usage' + (stale ? ' stale' : '') + (className ? ' ' + className : '')} data-testid="usage-limits" data-stale={stale ? 'true' : 'false'} title={title} aria-label={title}>
      {shown.map((w, i) => (
        <span key={w.kind} className={'v-usage-w' + (w.used >= 95 ? ' crit' : w.used >= 80 ? ' low' : '')} data-testid={`usage-${w.kind}`} data-used={Math.round(w.used)}>
          {i > 0 && <span className="v-usage-sep">·</span>}
          <span className="v-usage-k">{w.short}</span>
          <span className="v-usage-bar" aria-hidden="true">
            <span style={{ width: `${Math.min(100, w.used)}%` }} />
          </span>
          <span className="v-usage-n">{Math.round(w.used)}%</span>
          {w.forecast && (
            <span
              className={'v-usage-f' + (w.forecast.runsOutAt !== null ? ' out' : '')}
              data-testid={`usage-forecast-${w.kind}`}
              data-used-at-reset={Math.round(w.forecast.usedAtReset)}
            >
              → {w.forecast.runsOutAt !== null ? `out ~${short(new Date(w.forecast.runsOutAt), now)}` : `~${Math.round(w.forecast.usedAtReset)}%`}
            </span>
          )}
        </span>
      ))}
      <span className="v-usage-k">used</span>
      {stale && <span className="v-usage-age">· {ago(age)}</span>}
    </span>
  )
}
