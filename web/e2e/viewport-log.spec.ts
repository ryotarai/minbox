// Settings › About › Send viewport log to server (its own switch, apart from the overlay) makes the
// page send a snapshot of the viewport numbers on every resume / resize / turn event to the server
// (POST /api/client-log), which writes each entry to its log and to <data dir>/logs/client-log.jsonl:
// the sequence of events on the iPhone can be read without screenshots or the overlay in the way.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

type Rec = { kind: string; session: string; event: string; t: number; data: Record<string, unknown> }

function records(dataDir: string): Rec[] {
  const p = join(dataDir, 'logs', 'client-log.jsonl')
  if (!existsSync(p)) return []
  return readFileSync(p, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Rec)
}

/** Hides then shows the page, as switching to another app and back does. */
async function hideShow(page: Page) {
  await page.evaluate(() => {
    let state: DocumentVisibilityState = 'hidden'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    document.dispatchEvent(new Event('visibilitychange'))
    state = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

const storage = (page: Page) =>
  page.evaluate(() => ({
    overlay: localStorage.getItem('minbox.debug.viewport'),
    log: localStorage.getItem('minbox.debug.viewportLog'),
    migrated: localStorage.getItem('minbox.debug.viewportLogMigrated'),
  }))

const logSwitch = (page: Page) => page.getByRole('switch', { name: 'Send viewport log to server', exact: true })
const overlaySwitch = (page: Page) => page.getByRole('switch', { name: 'Viewport diagnostics overlay', exact: true })

test('The viewport log sends resize and visibility snapshots to the server log, with no overlay', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1300, height: 700 })
  await page.goto(`${minbox.url}/#v=settings&ss=about`)
  await logSwitch(page).click()
  await expect(logSwitch(page)).toHaveAttribute('aria-checked', 'true')
  await expect(overlaySwitch(page)).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('viewport-debug')).toHaveCount(0)
  await expect(page.getByTestId('viewport-log-status')).toHaveText('0 entries sent this session')

  await page.setViewportSize({ width: 951, height: 669 })
  await hideShow(page)

  // vis:hidden flushes at once; the rest goes with the 2 s flush, the follow-ups up to 2 s later.
  await expect.poll(() => records(minbox.dataDir).map((r) => r.event), { timeout: 15000 }).toEqual(
    expect.arrayContaining(['resize', 'vis:hidden', 'vis:visible', 'vis:visible+120', 'vis:visible+2000']),
  )
  const recs = records(minbox.dataDir)
  expect(new Set(recs.map((r) => r.kind))).toEqual(new Set(['viewport']))
  expect(new Set(recs.map((r) => r.session)).size).toBe(1)
  const resize = recs.find((r) => r.event === 'resize' && (r.data.inner as number[])[0] === 951)!
  expect(resize).toBeTruthy()
  expect(resize.data).toMatchObject({
    inner: [951, 669],
    client: [951, 669],
    vv: { w: 951, h: 669, top: 0, left: 0, scale: 1 },
    standalone: false,
    fix: null,
    vis: 'visible',
  })
  for (const k of ['outer', 'screen', 'avail', 'orient', 'dpr', 'safe', 'root', 'html', 'body']) expect(resize.data).toHaveProperty(k)
  expect(recs.find((r) => r.event === 'vis:hidden')!.data.vis).toBe('hidden')
  await expect(page.getByTestId('viewport-log-status')).toHaveText(/^[1-9]\d* entr(y|ies) sent this session$/)
  await expect(page.getByTestId('viewport-debug')).toHaveCount(0)

  // With the overlay on too, it shows the count.
  await overlaySwitch(page).click()
  await expect(page.getByTestId('viewport-debug')).toContainText(/log: on, [1-9]\d* sent/)
  await overlaySwitch(page).click()
  await expect(page.getByTestId('viewport-debug')).toHaveCount(0)

  // Another page load has another id; the log stays on with no overlay.
  const first = recs[0].session
  await page.reload()
  await expect(logSwitch(page)).toHaveAttribute('aria-checked', 'true')
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await expect.poll(() => new Set(records(minbox.dataDir).map((r) => r.session)).size, { timeout: 10000 }).toBe(2)
  expect(records(minbox.dataDir).at(-1)!.session).not.toBe(first)
  await expect(page.getByTestId('viewport-debug')).toHaveCount(0)

  // Off: nothing more is sent.
  await logSwitch(page).click()
  await expect(page.getByTestId('viewport-log-status')).toHaveCount(0)
  const n = records(minbox.dataDir).length
  await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')))
  await page.waitForTimeout(2500)
  expect(records(minbox.dataDir).length).toBe(n)
})

test('#debug=viewportlog in the URL sends the log without the overlay', async ({ page, minbox }) => {
  await page.goto(`${minbox.url}/#debug=viewportlog`)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await expect.poll(() => records(minbox.dataDir).map((r) => r.event), { timeout: 10000 }).toContain('resize')
  await expect(page.getByTestId('viewport-debug')).toHaveCount(0)
})

test('The old single switch (overlay on) becomes the log alone, once', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  // What a device had before the two switches: only the overlay key, no migration yet.
  await page.evaluate(() => {
    localStorage.removeItem('minbox.debug.viewportLog')
    localStorage.removeItem('minbox.debug.viewportLogMigrated')
    localStorage.setItem('minbox.debug.viewport', '1')
  })
  await page.reload()
  await expect(page.getByTestId('v3-app')).toBeVisible()
  expect(await storage(page)).toEqual({ overlay: null, log: '1', migrated: '1' })
  await expect(page.getByTestId('viewport-debug')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await expect.poll(() => records(minbox.dataDir).map((r) => r.event), { timeout: 10000 }).toContain('resize')

  // The overlay can be turned back on; the migration does not run again.
  await page.goto(`${minbox.url}/#v=settings&ss=about`)
  await expect(logSwitch(page)).toHaveAttribute('aria-checked', 'true')
  await expect(overlaySwitch(page)).toHaveAttribute('aria-checked', 'false')
  await overlaySwitch(page).click()
  await page.reload()
  await expect(page.getByTestId('viewport-debug')).toBeVisible()
  await expect(page.getByTestId('viewport-debug')).toContainText(/log: on, \d+ sent/)
  expect(await storage(page)).toEqual({ overlay: '1', log: '1', migrated: '1' })
})

test('The overlay alone sends nothing, and neither does a page with both off', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  let posts = 0
  page.on('request', (r) => {
    if (r.url().includes('/api/client-log')) posts++
  })
  await page.setViewportSize({ width: 951, height: 669 })
  await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')))
  await page.waitForTimeout(2500)
  expect(posts).toBe(0)

  await page.goto(`${minbox.url}/#v=settings&ss=about`)
  await overlaySwitch(page).click()
  const overlay = page.getByTestId('viewport-debug')
  await expect(overlay).toBeVisible()
  await expect(overlay).toContainText('log: off')
  await page.setViewportSize({ width: 800, height: 600 })
  await hideShow(page)
  await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')))
  await page.waitForTimeout(2500)
  expect(posts).toBe(0)
  expect(records(minbox.dataDir)).toEqual([])
})
