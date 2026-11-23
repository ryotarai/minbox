// Reloading the app (web/src/lib/reload.ts). The installed home-screen app (display: standalone) has
// no browser chrome: Settings › General › App and Quick actions reload it; in the installed app the
// phone's ⋯ menu does too, and a pull down at the top of the Inbox, the Agents tab or Search; a newer
// build on the server shows a "minbox was updated" toast with Reload.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

/** Marks this page load: the marker is gone once the page has reloaded. */
async function mark(page: Page) {
  await page.evaluate(() => ((window as unknown as { __beforeReload: boolean }).__beforeReload = true))
}
async function expectReloaded(page: Page) {
  await expect.poll(() => page.evaluate(() => !(window as unknown as { __beforeReload?: boolean }).__beforeReload).catch(() => false)).toBe(true)
}
async function expectNotReloaded(page: Page) {
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => !!(window as unknown as { __beforeReload?: boolean }).__beforeReload)).toBe(true)
}

/** Runs the page as the installed app: matchMedia('(display-mode: standalone)') matches. */
async function standalone(page: Page) {
  await page.addInitScript(() => {
    const orig = window.matchMedia.bind(window)
    window.matchMedia = (q: string) => {
      const m = orig(q)
      if (/display-mode:\s*standalone/.test(q)) Object.defineProperty(m, 'matches', { get: () => true })
      return m
    }
  })
}

/** A one-finger drag straight down from (x, y) by dy px, through the DevTools protocol's touch events. */
async function pull(page: Page, x: number, y: number, dy: number) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  const steps = 8
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / steps }] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach().catch(() => {})
}

async function pullOn(page: Page, testid: string, dy: number) {
  const box = (await page.getByTestId(testid).boundingBox())!
  await pull(page, box.x + box.width / 2, box.y + 30, dy)
}

/** The Inbox scrolls in its sections under the header (a phone): pull there. */
async function pullOnInbox(page: Page, dy: number) {
  const box = (await page.locator('[data-scroll="inbox"]').boundingBox())!
  await pull(page, box.x + box.width / 2, box.y + 20, dy)
}

test('Settings › General › App: Reload reloads the page', async ({ page, minbox }) => {
  await page.goto(`${minbox.url}/#v=settings&ss=general`)
  await expect(page.getByTestId('settings-reload')).toBeVisible()
  await mark(page)
  await page.getByTestId('settings-reload').click()
  await expectReloaded(page)
  await expect(page.getByTestId('settings')).toBeVisible()
})

test('Quick actions: "Reload minbox" reloads the page', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()
  await mark(page)
  await page.keyboard.press(`${MOD}+k`)
  await page.getByTestId('palette-input').fill('reload')
  const item = page.getByTestId('palette-item').filter({ hasText: 'Reload minbox' })
  await expect(item).toBeVisible()
  await item.click()
  await expectReloaded(page)
  await expect(page.getByTestId('inbox')).toBeVisible()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('installed app: a pull down at the top of the Inbox, the Agents tab and Search reloads; a short one does not', async ({ page, minbox }) => {
    await standalone(page)
    await page.goto(minbox.url)
    await expect(page.getByTestId('inbox')).toBeVisible()

    // Too short: the indicator shows while pulling, nothing reloads.
    await mark(page)
    await pullOnInbox(page, 40)
    await expectNotReloaded(page)
    await expect(page.getByTestId('pull-refresh')).toHaveCount(0)

    await pullOnInbox(page, 160)
    await expectReloaded(page)
    await expect(page.getByTestId('inbox')).toBeVisible()

    await page.getByTestId('tab-agents').tap()
    await expect(page.getByTestId('agents-view')).toBeVisible()
    await mark(page)
    await pullOn(page, 'agents-view', 160)
    await expectReloaded(page)

    await page.goto(`${minbox.url}/#v=search`)
    await expect(page.getByTestId('search-view')).toBeVisible()
    await mark(page)
    const results = page.getByTestId('search-view').locator('.v-scroll')
    const box = (await results.boundingBox())!
    await pull(page, box.x + box.width / 2, box.y + 20, 160)
    await expectReloaded(page)
  })

  test('installed app: the Agents tab ⋯ menu has Reload', async ({ page, minbox }) => {
    await standalone(page)
    await page.goto(minbox.url)
    await page.getByTestId('tab-agents').tap()
    await expect(page.getByTestId('agents-view')).toBeVisible()
    await mark(page)
    await page.getByTestId('phone-more').tap()
    await page.getByTestId('phone-reload').tap()
    await expectReloaded(page)
  })

  test('in the browser: no pull to refresh, no Reload in ⋯ (the browser has its own)', async ({ page, minbox }) => {
    await page.goto(minbox.url)
    await expect(page.getByTestId('inbox')).toBeVisible()
    await mark(page)
    await pullOnInbox(page, 160)
    await expectNotReloaded(page)
    await expect(page.getByTestId('pull-refresh')).toHaveCount(0)

    await page.getByTestId('tab-agents').tap()
    await page.getByTestId('phone-more').tap()
    await expect(page.getByTestId('phone-more-menu')).toBeVisible()
    await expect(page.getByTestId('phone-reload')).toHaveCount(0)
  })
})

/** Serves the app's HTML as a newer build would (another main script) to the page's fetches of "/". */
async function newerBuildOnServer(page: Page) {
  await page.route(
    (u) => u.pathname === '/',
    async (route) => {
      if (route.request().resourceType() !== 'fetch') return route.fallback()
      const res = await route.fetch()
      const html = (await res.text()).replace(/(src="[^"]*\/)([^"/]+\.js")/, '$1newer-$2')
      await route.fulfill({ response: res, body: html })
    },
  )
}

async function comeBack(page: Page) {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}

test('a newer build on the server: "minbox was updated" with Reload', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()
  await newerBuildOnServer(page)
  await comeBack(page)
  const notice = page.getByTestId('notice').filter({ hasText: 'minbox was updated' })
  await expect(notice).toBeVisible()
  await page.unrouteAll()
  await mark(page)
  await notice.getByRole('button', { name: 'Reload' }).click()
  await expectReloaded(page)
  await expect(page.getByTestId('inbox')).toBeVisible()
  await expect(page.getByTestId('notice').filter({ hasText: 'minbox was updated' })).toHaveCount(0)
})

test('the same build on the server: no update notice', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()
  const checked = page.waitForRequest((r) => new URL(r.url()).pathname === '/' && r.resourceType() === 'fetch')
  await comeBack(page)
  await checked
  await page.waitForTimeout(500)
  await expect(page.getByTestId('notice').filter({ hasText: 'minbox was updated' })).toHaveCount(0)
})

/** The event stream drops and cannot come back (every /api/events request fails) until unblocked. */
async function loseConnection(page: Page) {
  await page.route('**/api/events', (route) => route.abort())
  await page.evaluate(() => (window as unknown as { __minboxReconnect?: () => void }).__minboxReconnect?.())
}

test('"Lost the connection to the server": Reload reloads the page; the banner is gone after it', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()
  await loseConnection(page)
  const banner = page.getByTestId('connection-banner')
  await expect(banner).toContainText('Lost the connection to the server')
  await expect(banner.getByTestId('connection-retry')).toBeVisible()
  await page.unrouteAll()
  await mark(page)
  await banner.getByRole('button', { name: 'Reload' }).click()
  await expectReloaded(page)
  await expect(page.getByTestId('inbox')).toBeVisible()
  await expect(page.getByTestId('connection-banner')).toHaveCount(0)
})

test('"Lost the connection to the server": without Reload, it goes away when the stream comes back', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()
  await loseConnection(page)
  await expect(page.getByTestId('connection-banner')).toBeVisible()
  await mark(page)
  await page.unrouteAll()
  await page.getByTestId('connection-retry').click()
  await expect(page.getByTestId('connection-banner')).toHaveCount(0)
  await expectNotReloaded(page)
})

test.describe('phone: connection banner', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('Reload is a 44 px tap target inside the screen and reloads the page', async ({ page, minbox }) => {
    await page.goto(minbox.url)
    await expect(page.getByTestId('inbox')).toBeVisible()
    await loseConnection(page)
    const reload = page.getByTestId('connection-banner').getByTestId('connection-reload')
    await expect(reload).toBeVisible()
    const box = (await reload.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    await page.unrouteAll()
    await mark(page)
    await reload.tap()
    await expectReloaded(page)
    await expect(page.getByTestId('inbox')).toBeVisible()
  })
})
