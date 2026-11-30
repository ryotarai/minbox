// The iOS home-screen app resumed in landscape with a band of page background at the top and the app
// squeezed under it, as if the layout viewport (what body is pinned to) were shorter than the screen
// and anchored at its bottom. lib/viewport.ts syncAppBox pins body to the visual viewport when the two
// disagree (not while a text field has focus); Settings › About › Viewport diagnostics overlay (or
// #debug=viewport) shows the live numbers in a corner for a screenshot from the device.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

/** Makes visualViewport report a screen `gap` px taller than the layout viewport, starting `gap` px
 *  above it (what the screenshot shows); `gap` 0 puts the real values back. */
async function staleViewport(page: Page, gap: number) {
  await page.evaluate((gap) => {
    const vv = window.visualViewport!
    if (gap === 0) {
      delete (vv as unknown as Record<string, unknown>).offsetTop
      delete (vv as unknown as Record<string, unknown>).height
    } else {
      Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => -gap })
      Object.defineProperty(vv, 'height', { configurable: true, get: () => window.innerHeight + gap })
    }
  }, gap)
}

/** Hides then shows the page, as switching to another app and back does. */
async function resume(page: Page) {
  await page.evaluate(() => {
    let state: DocumentVisibilityState = 'hidden'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    document.dispatchEvent(new Event('visibilitychange'))
    state = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  })
}

const box = (page: Page, sel: string) =>
  page.evaluate((sel) => {
    const r = document.querySelector(sel)!.getBoundingClientRect()
    return [Math.round(r.top), Math.round(r.height)]
  }, sel)

test('a stale layout viewport on resume: body follows the visual viewport, and back when they agree', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1300, height: 700 })
  await page.goto(minbox.url)
  // The home address with no agent: the Agents screen, its filter focused; out of it (no keyboard up).
  await expect(page.getByTestId('agents-filter')).toBeFocused()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expect.poll(() => box(page, 'body')).toEqual([0, 700])

  await staleViewport(page, 82)
  await resume(page)
  await expect.poll(() => box(page, 'body')).toEqual([-82, 782])
  await expect.poll(() => box(page, '[data-testid="v3-app"]')).toEqual([-82, 782])
  await expect(page.locator('html')).toHaveAttribute('data-viewport-fix', '')

  // A text field has focus (the keyboard): left to iOS, nothing pinned.
  await page.evaluate(() => {
    const t = document.createElement('textarea')
    t.id = 'kbd'
    t.style.cssText = 'position:fixed;left:0;top:200px;width:100px;height:40px'
    document.body.appendChild(t)
    t.focus()
  })
  await expect.poll(() => box(page, 'body')).toEqual([0, 700])
  await page.evaluate(() => (document.getElementById('kbd') as HTMLTextAreaElement).blur())
  await expect.poll(() => box(page, 'body')).toEqual([-82, 782])

  // The viewport is right again: body back on the layout viewport.
  await staleViewport(page, 0)
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await expect.poll(() => box(page, 'body')).toEqual([0, 700])
  await expect(page.locator('html')).not.toHaveAttribute('data-viewport-fix', '')

  // A keyboard-like shrink (smaller, at the top, same width), even with no field focused: left alone.
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, get: () => 200 })
    window.visualViewport!.dispatchEvent(new Event('resize'))
  })
  await resume(page)
  await page.waitForTimeout(300)
  expect(await box(page, 'body')).toEqual([0, 700])
  await expect(page.locator('html')).not.toHaveAttribute('data-viewport-fix', '')
  await staleViewport(page, 0)
})

test('Settings › About turns the viewport diagnostics on; they stay on after a reload and never take a tap', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1300, height: 700 })
  await page.goto(`${minbox.url}/#v=settings&ss=about`)
  const overlay = page.getByTestId('viewport-debug')
  await expect(overlay).toHaveCount(0)
  const sw = page.getByRole('switch', { name: 'Viewport diagnostics overlay', exact: true })
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await expect(overlay).toBeVisible()
  await expect(overlay).toContainText('inner 1300x700')
  await expect(overlay).toContainText(/vv 1300x700 off 0,0/)
  await expect(overlay).toContainText(/safe t r b l \d/)
  await expect(overlay).toContainText(/root 0,0 1300x700/)
  await expect(overlay).toContainText('standalone no')
  // The log is its own switch (viewport-log.spec.ts): off here.
  await expect(overlay).toContainText('log: off')
  await expect(overlay).toHaveCSS('pointer-events', 'none')
  // A tap where it sits goes to the app underneath.
  const hit = await overlay.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return document.elementFromPoint(r.left + 10, r.top + 10)?.id !== 'mb-vpdebug'
  })
  expect(hit).toBe(true)

  // Events are listed with their times, and the stale-viewport fix shows.
  await staleViewport(page, 82)
  await resume(page)
  await expect(overlay).toContainText(/\d\d:\d\d\.\d{3} pageshow\(bf\)/)
  await expect(overlay).toContainText('fix top -82 h 782')
  await staleViewport(page, 0)

  await page.reload()
  await expect(page.getByTestId('viewport-debug')).toBeVisible()
  await page.getByRole('switch', { name: 'Viewport diagnostics overlay', exact: true }).click()
  await expect(page.getByTestId('viewport-debug')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('settings')).toBeVisible()
  await expect(page.getByTestId('viewport-debug')).toHaveCount(0)
})

test('html and body both carry the app background in dark and light (iOS paints it into the status-bar rail)', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  const bgs = () =>
    page.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor])
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  expect(await bgs()).toEqual(['rgb(11, 11, 13)', 'rgb(11, 11, 13)'])
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
  expect(await bgs()).toEqual(['rgb(243, 243, 245)', 'rgb(243, 243, 245)'])
})

test('#debug=viewport in the URL shows the diagnostics', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${minbox.url}/#debug=viewport`)
  await expect(page.getByTestId('viewport-debug')).toBeVisible()
  await expect(page.getByTestId('viewport-debug')).toContainText('inner 390x844')
  await expect(page.getByTestId('viewport-debug')).toContainText(/rail w -?\d+ h -?\d+/)
  await expect(page.getByTestId('viewport-debug')).toContainText(/bg html rgb/)
})
