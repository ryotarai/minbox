// The in-tab alert (an agent starts waiting on the person while the tab is in the background) on a
// browser without page notifications: Android Chrome's `new Notification` always throws "Illegal
// constructor". The alert goes through the service worker's showNotification instead, and an alert
// that cannot be shown never takes the app down (it used to: the throw left a black screen).
import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { agentReply, say, startAgent } from './v3'

type Stub = { sw: boolean; push?: boolean }

/** Android-like browser: Notification permission granted but its constructor throws; optional fake service worker. */
async function stubBrowser(page: Page, stub: Stub) {
  await page.addInitScript((stub: Stub) => {
    const w = window as any
    w.__shown = []
    w.__hidden = false
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (w.__hidden ? 'hidden' : 'visible') })
    function FakeNotification() {
      throw new TypeError("Failed to construct 'Notification': Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.")
    }
    FakeNotification.permission = 'granted'
    FakeNotification.requestPermission = async () => 'granted'
    w.Notification = FakeNotification
    if (!stub.sw) {
      // No service worker at all ('serviceWorker' in navigator is false).
      delete (Navigator.prototype as any).serviceWorker
      return
    }
    const reg = {
      active: {},
      pushManager: { getSubscription: async () => (stub.push ? { endpoint: 'https://push.example/x' } : null) },
      showNotification: async (title: string, opts: any) => {
        w.__shown.push({ title, ...opts })
      },
    }
    const sw = {
      ready: Promise.resolve(reg),
      register: async () => reg,
      getRegistration: async () => reg,
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    Object.defineProperty(Navigator.prototype, 'serviceWorker', { configurable: true, get: () => sw })
  }, stub)
}

/** Opens the agent page, hides the tab, and makes the agent ask a question (its waiting count grows). */
async function askWhileHidden(page: Page, minbox: any) {
  const a = await startAgent(minbox, 'api')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('board').or(page.getByTestId('phone-tabs')).or(page.getByTestId('composer-text')).first()).toBeVisible()
  await page.evaluate(() => ((window as any).__hidden = true))
  await say(minbox, a, 'ASK about the gauge deploy')
  await agentReply(minbox, a, /One decision first/)
  return a
}

async function stillAlive(page: Page) {
  await expect(page.getByTestId('crash-screen')).toHaveCount(0)
  await expect(page.locator('#root')).not.toBeEmpty()
}

test('Android-like: the alert is shown through the service worker with title, tag and a link to the agent; no crash', async ({ page, minbox }) => {
  await stubBrowser(page, { sw: true })
  const a = await askWhileHidden(page, minbox)
  await expect.poll(() => page.evaluate(() => (window as any).__shown.length), { timeout: 15_000 }).toBeGreaterThan(0)
  const n = (await page.evaluate(() => (window as any).__shown[0])) as any
  expect(n.title).toBe('api: Claude Code is waiting on you')
  expect(n.tag).toBe(`minbox:${a.id}`)
  // sw.js opens data.url on a click: the agent's page.
  expect(n.data.url).toMatch(new RegExp(`^/#.*s=${a.id}`))
  expect(n.data.url).toContain('v=agent')
  // Android's status-bar icon is the badge's alpha mask: the monochrome badge, not the opaque app icon.
  expect(n.badge).toBe('/badge-96.png')
  expect(n.icon).toBe('/icon-192.png')
  await stillAlive(page)
})

test('this browser has a Web Push subscription: the server pushes it, so no second in-tab notification', async ({ page, minbox }) => {
  await stubBrowser(page, { sw: true, push: true })
  await askWhileHidden(page, minbox)
  // Give the alert path time to run.
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => (window as any).__shown.length)).toBe(0)
  await stillAlive(page)
})

test('no service worker and a throwing Notification constructor: silently nothing, the app stays up', async ({ page, minbox }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await stubBrowser(page, { sw: false })
  await askWhileHidden(page, minbox)
  await page.waitForTimeout(1500)
  await stillAlive(page)
  expect(errors.filter((e) => /Notification/.test(e))).toEqual([])
  expect(minbox.log).not.toMatch(/client error: .*Notification/)
})
