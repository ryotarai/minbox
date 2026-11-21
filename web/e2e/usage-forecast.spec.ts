import { expect, test } from '@playwright/test'
import { forecastUsage, MIN_ELAPSED_MS, WINDOW_MS } from '../src/lib/usageForecast'

// The linear forecast of a usage-limit window (lib/usageForecast.ts), on its own (no server).

const H = 3600_000
const D = 24 * H
const NOW = Date.UTC(2026, 10, 21, 12, 0)

test('weekly: 20% used 2 days in projects 70% used at reset', () => {
  const f = forecastUsage(20, NOW + 5 * D, WINDOW_MS.seven_day, NOW)!
  expect(f.usedAtReset).toBeCloseTo(70)
  expect(f.runsOutAt).toBeNull()
})

test('5-hour: 60% used 2 hours in runs out before the reset, at start + elapsed * 100 / used', () => {
  const f = forecastUsage(60, NOW + 3 * H, WINDOW_MS.five_hour, NOW)!
  expect(f.usedAtReset).toBeCloseTo(150)
  // start = NOW - 2h; 100% at start + 2h * 100/60 = NOW + 1h 20m
  expect(f.runsOutAt).toBe(NOW - 2 * H + (2 * H * 100) / 60)
  expect(f.runsOutAt! - NOW).toBe(80 * 60_000)
})

test('exactly on pace to use it all: runs out at the reset', () => {
  const f = forecastUsage(50, NOW + 2.5 * H, WINDOW_MS.five_hour, NOW)!
  expect(f.usedAtReset).toBeCloseTo(100)
  expect(f.runsOutAt).toBe(NOW + 2.5 * H)
})

test('no forecast when there is nothing to tell', () => {
  const five = WINDOW_MS.five_hour
  expect(forecastUsage(0, NOW + 2 * H, five, NOW)).toBeNull() // nothing used
  expect(forecastUsage(100, NOW + 2 * H, five, NOW)).toBeNull() // already used up
  expect(forecastUsage(30, NOW, five, NOW)).toBeNull() // reset now
  expect(forecastUsage(30, NOW - H, five, NOW)).toBeNull() // reset passed
  expect(forecastUsage(30, NOW + 6 * H, five, NOW)).toBeNull() // reset further off than the window is long
  expect(forecastUsage(30, NOW + 2 * H, 0, NOW)).toBeNull() // unknown window
  expect(forecastUsage(30, Number.NaN, five, NOW)).toBeNull()
})

test('no forecast too early in a window: under 5% of it or under 10 minutes', () => {
  const five = WINDOW_MS.five_hour // 5% = 15 min
  expect(forecastUsage(5, NOW + five - 14 * 60_000, five, NOW)).toBeNull()
  expect(forecastUsage(5, NOW + five - 15 * 60_000, five, NOW)).not.toBeNull()
  const week = WINDOW_MS.seven_day // 5% = 8.4 h
  expect(forecastUsage(5, NOW + week - 8 * H, week, NOW)).toBeNull()
  expect(forecastUsage(5, NOW + week - 9 * H, week, NOW)).not.toBeNull()
  // A short window: the 10-minute floor applies.
  expect(forecastUsage(5, NOW + H - MIN_ELAPSED_MS + 60_000, H, NOW)).toBeNull()
  expect(forecastUsage(5, NOW + H - MIN_ELAPSED_MS, H, NOW)).not.toBeNull()
})
