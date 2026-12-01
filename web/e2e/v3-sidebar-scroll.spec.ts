// The sidebar's list is the one region that scrolls, between the row above it (and the agent strip) and the
// fixed block at its bottom (Agents, New message, Search, …, Quick actions, Settings): never drawn over that
// block. Bug 2026-12-02 (an iPhone, the ☰ drawer): the phone's "the list does not scroll on its own" rule
// (.sb-tree overflow: visible, right for the home, where the whole sidebar scrolls) reached the drawer too,
// so the list ran under Agents / New message / Search and did not scroll. Also: on a phone the bottom block
// is icon buttons on one line (two when they do not fit; 44px targets, named for a screen reader), not
// eight full-width rows.
// SCROLL_SHOTS=<dir>: screenshots (light and dark) of each.
import type { Locator, Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { expect, test, type Minbox } from './fixtures'
import { api, groupBy, startAgent, type Agent } from './v3'

const SHOTS = process.env.SCROLL_SHOTS
async function snap(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.waitForTimeout(250)
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

/** Many agents and more tasks than fit: needs you, working, blocked. */
async function seed(m: Minbox): Promise<Agent[]> {
  const list = await Promise.all(['api', 'web', 'docs', 'mobile', 'infra', 'search'].map((n) => startAgent(m, n)))
  const states = ['needs_you', 'working', 'working', 'blocked']
  for (let i = 0; i < 28; i++) {
    const a = list[i % list.length]
    const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: `Task number ${i + 1} with a longer title`, session_id: a.id })
    await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, { status: states[i % states.length] })
  }
  return list
}

type Box = { x: number; y: number; width: number; height: number }
const box = async (l: Locator): Promise<Box> => (await l.boundingBox())!

/** The list scrolls on its own: more than fits, a scroll (wheel or finger) brings its last row into view
 *  above the bottom block, and no row is ever drawn over that block. */
async function checkList(page: Page, sb: Locator, how: 'wheel' | 'touch') {
  const tree = sb.getByTestId('sb-tree')
  const nav = sb.getByTestId('sidebar-nav')
  await expect.poll(() => sb.getByTestId('sb-task').count()).toBeGreaterThan(20)
  expect(await tree.evaluate((e) => e.scrollHeight > e.clientHeight + 20)).toBe(true)
  expect(await tree.evaluate((e) => getComputedStyle(e).overflowY)).toBe('auto')
  // The list ends above the bottom block.
  const t0 = await box(tree)
  const n0 = await box(nav)
  expect(t0.y + t0.height).toBeLessThanOrEqual(n0.y + 1)
  const last = sb.getByTestId('sb-task').last()
  expect((await box(last)).y).toBeGreaterThan(t0.y + t0.height)

  const tb = await box(tree)
  if (how === 'wheel') {
    await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 600)
  } else {
    // A finger swipe up the list (touch events through CDP: Playwright has no swipe of its own).
    const cdp = await page.context().newCDPSession(page)
    const x = tb.x + tb.width / 2
    for (let r = 0; r < 6; r++) {
      const y0 = tb.y + tb.height - 20
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] })
      for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 - i * Math.min(50, (tb.height - 40) / 10) }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
  }
  await expect.poll(() => tree.evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
  await expect.poll(async () => {
    const l = await box(last)
    const t = await box(tree)
    return l.y + l.height <= t.y + t.height + 1
  }).toBe(true)
  // The last row is in view, above the bottom block, and the block is not covered: what is under each of
  // its items' centres is that item.
  const l = await box(last)
  const n = await box(nav)
  expect(l.y + l.height).toBeLessThanOrEqual(n.y + 1)
  await expectReachable(sb)
}

/** Every item of the bottom block is the topmost element at its centre (nothing drawn over it). */
async function expectReachable(sb: Locator) {
  const hits = await sb.locator('[data-testid="sidebar-nav"] button, [data-testid="sidebar-foot"] button').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect()
      const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return { id: e.getAttribute('data-testid'), ok: !!at && e.contains(at), w: r.width, h: r.height }
    }),
  )
  expect(hits.length).toBeGreaterThan(3)
  for (const h of hits) expect(h, h.id ?? '').toMatchObject({ ok: true })
  return hits
}

/** The bottom block: Agents … Chief, then Quick actions, Settings. */
async function bottomBlock(sb: Locator): Promise<Box> {
  const a = await box(sb.getByTestId('sidebar-nav'))
  const b = await box(sb.getByTestId('sidebar-foot'))
  return { x: a.x, y: a.y, width: a.width, height: b.y + b.height - a.y }
}

for (const vp of [
  { width: 390, height: 844 },
  { width: 430, height: 932 },
]) {
  test.describe(`phone ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp, hasTouch: true, isMobile: true })
    test('the ☰ drawer: the list scrolls under a finger, never over the bottom block; the bottom block is one line of 44px icons', async ({ page, minbox }) => {
      const list = await seed(minbox)
      await page.goto(minbox.url + `/#v=agent&s=${list[0].id}`)
      await page.getByTestId('sidebar-toggle').tap()
      const sb = page.getByTestId('sidebar')
      await expect(sb).toHaveAttribute('data-drawer', 'true')
      await groupBy(page, 'status', sb)
      await expect(sb.getByTestId('sb-strip')).toBeVisible()
      await snap(page, `phone-${vp.width}-drawer`)

      // The bottom block: compact, every item a finger target with a name, in the same order.
      const bb = await bottomBlock(sb)
      expect(bb.height).toBeLessThanOrEqual(120)
      const hits = await expectReachable(sb)
      for (const h of hits) {
        expect(h.w, h.id ?? '').toBeGreaterThanOrEqual(44)
        expect(h.h, h.id ?? '').toBeGreaterThanOrEqual(44)
      }
      expect(hits.map((h) => h.id).slice(0, 3)).toEqual(['nav-agents', 'nav-new-message', 'nav-search'])
      // Agents, New message, Search, Chief, Quick actions, Settings: all six fit on one line, as wide.
      expect(hits).toHaveLength(6)
      expect(bb.height).toBeLessThanOrEqual(60)
      expect(Math.max(...hits.map((h) => h.w)) - Math.min(...hits.map((h) => h.w))).toBeLessThanOrEqual(2)
      await expect(sb.getByRole('button', { name: 'Agents', exact: true })).toBeVisible()
      await expect(sb.getByRole('button', { name: /^New message/ })).toBeVisible()
      await expect(sb.getByRole('button', { name: /^Search/ })).toBeVisible()
      await expect(sb.getByRole('button', { name: /^Quick actions/ })).toBeVisible()
      await expect(sb.getByRole('button', { name: 'Settings' })).toBeVisible()
      // The drawer clears the home indicator: its bottom block ends inside the window.
      expect(bb.y + bb.height).toBeLessThanOrEqual(vp.height)

      await checkList(page, sb, 'touch')
      await snap(page, `phone-${vp.width}-drawer-scrolled`)
      // The items still work: Search opens its dialog.
      await sb.getByTestId('nav-search').tap()
      await expect(page.getByRole('dialog')).toBeVisible()
    })
  })
}

test.describe('phone home', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('the whole sidebar scrolls; its bottom block is the same icons', async ({ page, minbox }) => {
    await seed(minbox)
    await page.goto(minbox.url + '/#')
    const sb = page.getByTestId('sidebar')
    await expect(sb).toHaveClass(/v-home/)
    await expect.poll(() => sb.getByTestId('sb-task').count()).toBeGreaterThan(20)
    expect(await sb.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
    await sb.evaluate((e) => (e.scrollTop = e.scrollHeight))
    expect((await bottomBlock(sb)).height).toBeLessThanOrEqual(120)
    await expectReachable(sb)
    await snap(page, 'phone-home-end')
  })
})

test.describe('tablet portrait', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true })
  test('the ☰ drawer: the list scrolls, never over the bottom block', async ({ page, minbox }) => {
    const list = await seed(minbox)
    await page.goto(minbox.url + `/#v=agent&s=${list[0].id}`)
    await page.getByTestId('sidebar-toggle').tap()
    const sb = page.getByTestId('sidebar')
    await expect(sb).toHaveAttribute('data-drawer', 'true')
    await groupBy(page, 'status', sb)
    await checkList(page, sb, 'touch')
    await snap(page, 'tablet-768-drawer')
  })
})

test('desktop: the list scrolls with the wheel, never over the bottom block', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1400, height: 760 })
  const list = await seed(minbox)
  await page.goto(minbox.url + `/#v=agent&s=${list[0].id}`)
  const sb = page.getByTestId('sidebar')
  await groupBy(page, 'status', sb)
  await checkList(page, sb, 'wheel')
  await snap(page, 'desktop')
})
