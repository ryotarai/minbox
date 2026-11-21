// A linear forecast of a Claude usage-limit window (v3/UsageLimits.tsx): at the pace so far, how much
// will be used when the window resets, or when it runs out first. Pure, so it can be tested alone.

/** How long each window lasts; a window not listed (the spend limit) gets no forecast. */
export const WINDOW_MS: Record<string, number> = {
  five_hour: 5 * 3600_000,
  seven_day: 7 * 86400_000,
}

/** Too early in a window to tell a pace: under this share of it, or under MIN_ELAPSED_MS. */
export const MIN_ELAPSED_SHARE = 0.05
export const MIN_ELAPSED_MS = 10 * 60_000

export type UsageForecast = {
  /** The share used at reset at this pace (may pass 100). */
  usedAtReset: number
  /** When it reaches 100% at this pace, if before the reset (ms since the epoch); else null. */
  runsOutAt: number | null
}

/**
 * The forecast for a window `windowMs` long that resets at `resetsAt` (ms) and is `used` percent used
 * at `now` (ms). Null when there is nothing to tell: no usage yet, already used up, the window has
 * reset, the times make no sense, or too little of the window has passed for a steady pace.
 */
export function forecastUsage(used: number, resetsAt: number, windowMs: number, now: number): UsageForecast | null {
  if (!(used > 0) || used >= 100 || !(windowMs > 0) || !Number.isFinite(resetsAt)) return null
  if (resetsAt <= now) return null
  const start = resetsAt - windowMs
  const elapsed = now - start
  if (elapsed <= 0 || elapsed < Math.max(windowMs * MIN_ELAPSED_SHARE, MIN_ELAPSED_MS)) return null
  const usedAtReset = (used * windowMs) / elapsed
  const runsOutAt = usedAtReset >= 100 ? start + (elapsed * 100) / used : null
  return { usedAtReset, runsOutAt }
}
