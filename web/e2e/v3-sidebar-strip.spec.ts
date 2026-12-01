// The agent strip at the top of the sidebar (web/src/v3/AgentStrip.tsx; owner request 2026-12-02): when the
// list is grouped by Status or None, every agent side by side under the row above the list (a round mark
// with its initials, its name under it), in the person's agent order; grouped by Agent there is none (the
// list's agent rows are the agents). A click opens the agent's stream and marks its item (aria-current).
// It scrolls sideways (trackpad / Shift + wheel / a finger) with no scrollbar, never the page past its
// ends (overscroll-behavior-x: contain); ← → Home End move along it, one Tab stop. The filter menu's
// "Agents across the top" turns it off. On the desktop, a tablet and a phone (its home and the ☰ drawer).
// STRIP_SHOTS=<dir>: screenshots (light and dark) of each.
import type { Locator, Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { expect, test, type Minbox } from './fixtures'
import { api, groupBy, startAgent, type Agent } from './v3'

const SHOTS = process.env.STRIP_SHOTS
async function snap(page: Page, name: string, el?: Locator) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.waitForTimeout(250)
    await (el ?? page).screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

const strip = (root: Locator) => root.getByTestId('sb-strip')
const order = (root: Locator) => root.getByTestId('sb-strip-agent').evaluateAll((els) => els.map((e) => e.getAttribute('data-session')))
const item = (root: Locator, id: string) => root.locator(`[data-testid="sb-strip-agent"][data-session="${id}"]`)

async function agents(m: Minbox, names: string[]): Promise<Agent[]> {
  const out = await Promise.all(names.map((n) => startAgent(m, n)))
  return out
}

test('desktop: shown grouped by Status or None, not by Agent; agent order; a click opens the agent and marks it; the filter menu turns it off', async ({ page, minbox }) => {
  const [a, b, c] = await agents(minbox, ['alpha', 'bravo', 'charlie'])
  // The person's order: charlie, alpha, bravo (not the order they started in).
  await api(minbox, 'PUT', '/api/v3/agents/order', { ids: [c.id, a.id, b.id] })
  const t = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Pick a color', session_id: a.id })
  await api(minbox, 'PATCH', `/api/v3/tasks/${t.id}`, { status: 'needs_you' })
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/#v=agents')
  const sb = page.getByTestId('sidebar')
  // By Agent (the default): no strip.
  await expect(sb.getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'agent')
  await expect(strip(sb)).toHaveCount(0)

  for (const g of ['status', 'all'] as const) {
    await groupBy(page, g)
    await expect(strip(sb)).toBeVisible()
    await expect.poll(() => order(sb)).toEqual([c.id, a.id, b.id])
  }
  // Between the row above the list and the list.
  const row = (await sb.locator('.sb-switch').boundingBox())!
  const box = (await strip(sb).boundingBox())!
  const list = (await sb.getByTestId('sb-tree').boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(row.y + row.height - 1)
  expect(list.y).toBeGreaterThanOrEqual(box.y + box.height - 1)
  // Each item: the initials in a circle, the name under it; alpha waits on the person: its dot.
  await expect(item(sb, a.id)).toContainText('alpha')
  await expect(item(sb, a.id).locator('.sb-strip-av')).toHaveText(/^AL/)
  await expect(item(sb, a.id).getByTestId('sb-strip-dot')).toHaveClass(/d-wait/)
  await expect(item(sb, b.id).getByTestId('sb-strip-dot')).toHaveCount(0)
  await expect(item(sb, a.id)).toHaveAttribute('aria-label', /^alpha, .*1/)
  // No item is selected on the Agents screen.
  await expect(sb.locator('[data-testid="sb-strip-agent"][aria-current]')).toHaveCount(0)

  // A click opens the agent's stream; its item is the selected (filled) one.
  await item(sb, b.id).click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', b.id)
  await expect(item(sb, b.id)).toHaveAttribute('aria-current', 'true')
  await expect(item(sb, b.id)).toHaveClass(/\bsel\b/)
  await expect(sb.locator('[data-testid="sb-strip-agent"].sel')).toHaveCount(1)
  const fill = (id: string) => item(sb, id).evaluate((e) => getComputedStyle(e).backgroundColor)
  expect(await fill(b.id)).not.toBe('rgba(0, 0, 0, 0)')
  expect(await fill(c.id)).toBe('rgba(0, 0, 0, 0)')
  // On one of its tasks too, the agent's item is the selected one.
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  await expect(item(sb, a.id)).toHaveAttribute('aria-current', 'true')
  await snap(page, 'desktop-status', sb)

  // The filter menu: "Agents across the top" off hides it, on shows it; by Agent it is off (disabled).
  await sb.getByTestId('sb-filter').click()
  await page.getByTestId('sb-strip-toggle').uncheck()
  await expect(strip(sb)).toHaveCount(0)
  await page.getByTestId('sb-strip-toggle').check()
  await expect(strip(sb)).toBeVisible()
  await page.getByTestId('sb-group-agent').check()
  await expect(page.getByTestId('sb-strip-toggle')).toBeDisabled()
  await expect(strip(sb)).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('many agents: it scrolls sideways (trackpad, Shift + wheel, keys), not the page; no scrollbar', async ({ page, minbox }) => {
  const names = Array.from({ length: 12 }, (_, i) => 'agent-' + String.fromCharCode(97 + i))
  const list = await agents(minbox, names)
  await api(minbox, 'PUT', '/api/v3/agents/order', { ids: list.map((x) => x.id) })
  await page.setViewportSize({ width: 1280, height: 800 })
  // On the first agent's page: the strip starts at its left end (the selected item is kept in view).
  await page.goto(minbox.url + `/#v=agent&s=${list[0].id}`)
  const sb = page.getByTestId('sidebar')
  await groupBy(page, 'status')
  await expect.poll(() => order(sb)).toEqual(list.map((x) => x.id))
  const sc = sb.getByTestId('sb-strip-scroll')
  const m = await sc.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth, ch: e.clientHeight, oh: e.offsetHeight, ob: getComputedStyle(e).overscrollBehaviorX, more: e.dataset.more }))
  expect(m.sw).toBeGreaterThan(m.cw)
  expect(m.ob).toBe('contain')
  // No scrollbar takes room under the items.
  expect(m.oh - m.ch).toBe(0)
  // The right edge fades: more past it.
  expect(m.more).toBe('r')
  await snap(page, 'desktop-many', sb)
  const left = () => sc.evaluate((e) => e.scrollLeft)

  // A trackpad's two-finger swipe (a horizontal wheel).
  const b = (await sc.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.wheel(60, 0)
  await expect.poll(left).toBeGreaterThan(0)
  await expect(sc).toHaveAttribute('data-more', 'both')
  // Shift + a mouse wheel.
  await sc.evaluate((e) => (e.scrollLeft = 0))
  await page.keyboard.down('Shift')
  await page.mouse.wheel(0, 60)
  await page.keyboard.up('Shift')
  await expect.poll(left).toBeGreaterThan(0)
  // The page never scrolled sideways.
  expect(await page.evaluate(() => document.documentElement.scrollLeft + document.body.scrollLeft)).toBe(0)

  // The keys: one Tab stop (the first item), End to the last (scrolled into view), Home back.
  await sc.evaluate((e) => (e.scrollLeft = 0))
  const tabbable = await sb.locator('[data-testid="sb-strip-agent"][tabindex="0"]').count()
  expect(tabbable).toBe(1)
  await item(sb, list[0].id).focus()
  await page.keyboard.press('End')
  const last = item(sb, list[11].id)
  await expect(last).toBeFocused()
  await expect.poll(async () => {
    const lb = (await last.boundingBox())!
    const sbb = (await sc.boundingBox())!
    return lb.x + lb.width <= sbb.x + sbb.width + 1
  }).toBe(true)
  await page.keyboard.press('ArrowLeft')
  await expect(item(sb, list[10].id)).toBeFocused()
  await page.keyboard.press('Home')
  await expect(item(sb, list[0].id)).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', list[1].id)
})

test.describe('tablet', () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true })
  test('beside the stream: shown grouped by Status, a tap opens the agent', async ({ page, minbox }) => {
    const [a, b] = await agents(minbox, ['api', 'web'])
    await api(minbox, 'PUT', '/api/v3/agents/order', { ids: [b.id, a.id] })
    await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
    const sb = page.getByTestId('sidebar')
    await expect(sb).toBeVisible()
    await groupBy(page, 'status')
    await expect.poll(() => order(sb)).toEqual([b.id, a.id])
    await expect(item(sb, a.id)).toHaveAttribute('aria-current', 'true')
    await item(sb, b.id).tap()
    await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', b.id)
    await expect(item(sb, b.id)).toHaveAttribute('aria-current', 'true')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await snap(page, 'tablet-1024')
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('the home and the ☰ drawer: finger-sized items, a tap opens the agent, a swipe scrolls it', async ({ page, minbox }) => {
    const list = await agents(minbox, ['api', 'web', 'docs', 'mobile', 'infra', 'search', 'billing'])
    await api(minbox, 'PUT', '/api/v3/agents/order', { ids: list.map((x) => x.id) })
    await page.goto(minbox.url + '/#')
    const home = page.getByTestId('sidebar')
    await groupBy(page, 'all', home)
    await expect.poll(() => order(home)).toEqual(list.map((x) => x.id))
    const box = (await item(home, list[0].id).boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.width).toBeGreaterThanOrEqual(44)
    const sc = home.getByTestId('sb-strip-scroll')
    expect(await sc.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await snap(page, 'phone-home')

    // A finger swipe (touch events through CDP: Playwright has no swipe of its own).
    const sb = (await sc.boundingBox())!
    const y = sb.y + sb.height / 2
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: string, x: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    await touch('touchStart', sb.x + sb.width - 30)
    for (let i = 1; i <= 8; i++) await touch('touchMove', sb.x + sb.width - 30 - i * 25)
    await touch('touchEnd', 0)
    await expect.poll(() => sc.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0)

    // A tap opens the agent; ☰ opens the same sidebar as a drawer, the agent's item marked there.
    await sc.evaluate((e) => (e.scrollLeft = 0))
    await item(home, list[1].id).tap()
    await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', list[1].id)
    await page.getByTestId('sidebar-toggle').tap()
    const drawer = page.getByTestId('sidebar')
    await expect(drawer).toHaveAttribute('data-drawer', 'true')
    await expect(strip(drawer)).toBeVisible()
    await expect(item(drawer, list[1].id)).toHaveAttribute('aria-current', 'true')
    await snap(page, 'phone-drawer')
    await item(drawer, list[2].id).tap()
    await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', list[2].id)
  })
})
