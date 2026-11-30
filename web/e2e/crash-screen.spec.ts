// When the app breaks, a screen with Reload instead of a blank (black) page, and a report in the
// server's log. The render error is forced with the test-only `minbox:test-crash` event
// (components/CrashScreen.tsx TestCrashProbe); nothing in the UI sends it.
import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

const crash = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('minbox:test-crash')))

async function openApp(page: Page, url: string) {
  await page.goto(url)
  await expect(page.getByTestId('agents-view').or(page.getByTestId('phone-tabs')).first()).toBeVisible()
}

test('a render error shows the crash screen; Reload brings the app back; the server logs it', async ({ page, minbox }) => {
  await openApp(page, minbox.url)
  await page.evaluate(() => ((window as any).__beforeReload = true))
  await crash(page)

  const screen = page.getByTestId('crash-screen')
  await expect(screen).toBeVisible()
  await expect(screen).toContainText('Something went wrong')
  await expect(page.getByTestId('crash-reload')).toBeVisible()
  // The details: the message and where it happened.
  await screen.locator('summary').click()
  await expect(page.getByTestId('crash-details')).toContainText('Test crash (minbox:test-crash)')
  // (The production build minifies component names; the component stack is there all the same.)
  await expect(page.getByTestId('crash-details')).toContainText(/Component stack:\s+at [\w$]+/)
  await page.getByTestId('crash-copy').click()
  await expect(page.getByTestId('crash-copy')).toHaveText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Test crash (minbox:test-crash)')

  // One line in the server's log, with the stack's top frames and the component stack.
  await expect.poll(() => minbox.log).toMatch(/client error: kind="render" .*message="Test crash \(minbox:test-crash\)"/)
  expect(minbox.log).toMatch(/client error: kind="render" .*stack="Error: Test crash.* components="at [\w$]+/)

  await page.getByTestId('crash-reload').click()
  await expect(screen).toHaveCount(0)
  await expect(page.getByTestId('agents-view')).toBeVisible()
  expect(await page.evaluate(() => (window as any).__beforeReload)).toBeUndefined()
})

test('a failed chunk load outside render (the build was replaced) shows the screen that says so', async ({ page, minbox }) => {
  await openApp(page, minbox.url)
  // A real import of a chunk the server no longer has: a 404 (not the app's HTML), so the browser
  // reports a failed dynamic import.
  await page.evaluate(() => {
    void import(/* @vite-ignore */ '/assets/FilesPane-gone' + Date.now() + '.js')
  })
  await expect(page.getByTestId('crash-screen')).toContainText('minbox was updated')
  await expect(page.getByTestId('crash-reload')).toBeVisible()
  await expect.poll(() => minbox.log).toMatch(/client error: kind="chunk" .*Failed to fetch dynamically imported module/)
})

test('an ordinary error outside render is reported but leaves the app as it is', async ({ page, minbox }) => {
  await openApp(page, minbox.url)
  await page.evaluate(() => {
    void Promise.reject(new Error('background hiccup'))
  })
  await expect.poll(() => minbox.log).toMatch(/client error: kind="rejection" .*message="background hiccup"/)
  await expect(page.getByTestId('crash-screen')).toHaveCount(0)
  await expect(page.getByTestId('agents-view')).toBeVisible()
})

test('an emptied page (React gave up) gets the static screen with Reload', async ({ page, minbox }) => {
  await openApp(page, minbox.url)
  await page.evaluate(() => {
    document.getElementById('root')!.replaceChildren()
  })
  await expect(page.locator('#root-fallback')).toBeVisible()
  await page.locator('#root-fallback').getByRole('button', { name: 'Reload' }).click()
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await expect(page.locator('#root-fallback')).toHaveCount(0)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the crash screen fits the phone and Reload is tappable', async ({ page, minbox }) => {
    await openApp(page, minbox.url)
    await crash(page)
    const reload = page.getByTestId('crash-reload')
    await expect(reload).toBeVisible()
    const box = (await reload.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await reload.tap()
    await expect(page.getByTestId('crash-screen')).toHaveCount(0)
    await expect(page.getByTestId('phone-tabs')).toBeVisible()
  })
})
