// On a phone, the Inbox's item open full screen steps through the rows with a sideways swipe, in the order
// of j / k: swipe left for the next row, right for the previous one. A vertical drag scrolls its
// conversation; at the first row a swipe right bounces and stays; a swipe on a code block that scrolls
// sideways is the code block's. The swipes are real touch input (the DevTools protocol), at 390px with touch.
import { test, expect } from './fixtures'
import { asAgent, startAgent } from './v3'
import type { Page } from '@playwright/test'
import type { Minbox } from './fixtures'

const QUESTION = 'Two ways to store it.\n\n:::question\nWhich store should the audit log use?\n- [ ] SQLite\n- [ ] Postgres\n:::'
const WIDE = 'const x = ' + '"' + 'a'.repeat(300) + '"'
const LONG = '**Changed** Invoice PDFs embed Noto Sans JP.\n\n```js\n' + WIDE + '\n```\n\n' + Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the report.`).join('\n\n')

async function seed(m: Minbox) {
  const a = await startAgent(m, 'api')
  const task = async (f: Record<string, unknown>) => (await asAgent(m, a, 'POST', '/api/agent/tasks', f)).task_id as string
  const needs = await task({ title: 'Store the audit log' })
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: needs, task_status: 'needs_you', body: QUESTION })
  const read = await task({ title: 'Invoice PDFs print Japanese' })
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: read, task_status: 'done', body: LONG })
  const work = await task({ title: 'Webhook signatures v2', summary: 'Comparing headers' })
  return { needs, read, work }
}

/** A one-finger drag from (x, y) by (dx, dy), through the DevTools protocol's touch events. */
async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  const steps = 10
  for (let i = 1; i <= steps; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach().catch(() => {})
}

const title = (page: Page) => page.getByTestId('inbox-detail').getByTestId('task-title')
/** A sideways swipe across the item's title (dx < 0: left). */
async function swipe(page: Page, dx: number) {
  const b = (await title(page).boundingBox())!
  await drag(page, dx < 0 ? 330 : 60, b.y + b.height / 2, dx, 6)
}
const k = (page: Page) => new URL(page.url()).hash.match(/[#&]k=([^&]+)/)?.[1] ?? null

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a sideways swipe on the open item steps to the next and previous row; the first one bounces', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    await page.locator(`[data-testid="inbox-request-card"][data-task="${s.needs}"]`).tap()
    const d = page.getByTestId('inbox-detail')
    await expect(title(page)).toHaveText('Store the audit log')
    await expect.poll(async () => Math.round((await d.boundingBox())!.x)).toBe(0)
    expect(k(page)).toBe(s.needs)

    // The first card: a swipe right bounces back and stays.
    await swipe(page, 220)
    await page.waitForTimeout(400)
    expect(k(page)).toBe(s.needs)
    await expect(title(page)).toHaveText('Store the audit log')
    expect(await d.locator('.ib-dt-body').evaluate((el) => el.style.transform)).toBe('')

    // Left: the next card (the report in To read), right: back to the request.
    await swipe(page, -220)
    await expect.poll(() => k(page)).toBe(s.read)
    await expect(title(page)).toHaveText('Invoice PDFs print Japanese')
    await expect(d).not.toHaveAttribute('data-request')
    await swipe(page, -220)
    await expect.poll(() => k(page)).toBe(s.work)
    await expect(title(page)).toHaveText('Webhook signatures v2')
    await swipe(page, 220)
    await expect.poll(() => k(page)).toBe(s.read)
    await swipe(page, 220)
    await expect.poll(() => k(page)).toBe(s.needs)
    await expect(title(page)).toHaveText('Store the audit log')
    await expect(d).toHaveAttribute('data-request', /.+/)

    // A short or mostly vertical move is no swipe.
    const b = (await title(page).boundingBox())!
    await drag(page, 300, b.y + b.height / 2, -40, 0)
    await page.waitForTimeout(400)
    expect(k(page)).toBe(s.needs)
  })

  test('a vertical drag scrolls the item without switching; a swipe on a wide code block scrolls it', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    await page.locator(`[data-testid="inbox-card"][data-task="${s.read}"]`).tap()
    const d = page.getByTestId('inbox-detail')
    await expect(d.getByTestId('task-column')).toContainText('Line 60 of the report')
    await expect.poll(async () => Math.round((await d.boundingBox())!.x)).toBe(0)
    const body = d.locator('.v-scroll[data-scroll^="task-"]')

    // The wide code block scrolls sideways itself: a swipe on it stays on this item.
    const pre = d.getByTestId('task-column').locator('pre').first()
    await pre.scrollIntoViewIfNeeded()
    expect(await pre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    const pb = (await pre.boundingBox())!
    await drag(page, 330, pb.y + pb.height / 2, -220, 4)
    await page.waitForTimeout(400)
    expect(k(page)).toBe(s.read)
    await expect(title(page)).toHaveText('Invoice PDFs print Japanese')

    // A vertical drag (a little sideways too) scrolls the report; the item stays.
    const top0 = await body.evaluate((el) => el.scrollTop)
    const bb = (await body.boundingBox())!
    await drag(page, 200, bb.y + bb.height - 20, -30, -Math.min(400, bb.height - 40))
    await expect.poll(() => body.evaluate((el) => el.scrollTop - 0)).toBeGreaterThan(top0 + 100)
    await page.waitForTimeout(300)
    expect(k(page)).toBe(s.read)
    await expect(title(page)).toHaveText('Invoice PDFs print Japanese')
  })
})
