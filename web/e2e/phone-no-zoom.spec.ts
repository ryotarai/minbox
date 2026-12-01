// The page never zooms on a phone: the viewport meta forbids it, pinches (WebKit gesture events and
// two-finger touch moves) are cancelled, double-tap zoom is off (touch-action: manipulation). Text fields
// are at a message's 14px (owner, 2026-12-02: nothing larger than the conversation's text): iOS's focus
// zoom obeys the viewport meta's user-scalable=no / maximum-scale=1, so they need not be 16px. No real gestures: the events are
// dispatched and their defaultPrevented read.
import { test, expect } from './fixtures'
import { startAgent } from './v3'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

test('viewport meta forbids zoom and keeps viewport-fit / interactive-widget', async ({ page, minbox: m }) => {
  await page.goto(m.url)
  const content = await page.locator('meta[name="viewport"]').getAttribute('content')
  const parts = (content ?? '').split(',').map((s) => s.trim())
  for (const p of ['width=device-width', 'initial-scale=1', 'maximum-scale=1', 'user-scalable=no', 'viewport-fit=cover', 'interactive-widget=resizes-content']) expect(parts).toContain(p)
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe('manipulation')
  expect(await page.evaluate(() => getComputedStyle(document.body).touchAction)).toBe('manipulation')
  // No status-bar-style meta: iOS lays out the standalone web view frame by its default (iPhone Duo experiment).
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveCount(0)
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveCount(1)
})

test('pinch gestures and two-finger moves are cancelled; one-finger moves are not', async ({ page, minbox: m }) => {
  await page.goto(m.url)
  await expect(page.getByTestId('sidebar')).toBeVisible()
  const r = await page.evaluate(() => {
    const el = document.getElementById('root')!
    const gesture = ['gesturestart', 'gesturechange', 'gestureend'].map((type) => {
      const e = new Event(type, { bubbles: true, cancelable: true })
      el.dispatchEvent(e)
      return e.defaultPrevented
    })
    const touch = (id: number, x: number) => new Touch({ identifier: id, target: el, clientX: x, clientY: 200 })
    const move = (ts: Touch[]) => {
      const e = new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: ts, targetTouches: ts, changedTouches: ts })
      el.dispatchEvent(e)
      return e.defaultPrevented
    }
    return { gesture, two: move([touch(1, 100), touch(2, 200)]), one: move([touch(1, 100)]) }
  })
  expect(r.gesture).toEqual([true, true, true])
  expect(r.two).toBe(true)
  expect(r.one).toBe(false)
})

test('the composer, the Agents filter and the search box are at a message\'s 14px and still fit the screen', async ({ page, minbox: m }) => {
  const a = await startAgent(m, 'api')
  await page.goto(m.url)
  await page.getByTestId('nav-agents').tap()
  expect(await page.getByTestId('agents-filter').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBe(14)
  await page.locator(`[data-testid="agent-row"][data-session="${a.id}"]`).tap()
  const text = page.getByTestId('composer-text')
  await expect(text).toBeVisible()
  const size = (l: typeof text) => l.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  expect(await size(text)).toBe(14)
  const box = (await text.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)

  await page.goto(m.url + '/#')
  await page.getByTestId('sidebar').getByTestId('nav-search').tap()
  const search = page.getByTestId('search-input')
  await expect(search).toBeVisible()
  expect(await size(search)).toBe(14)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})
