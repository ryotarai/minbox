// With Viewport diagnostics on, the page also sends a snapshot of the viewport numbers on every
// resume / resize / turn event to the server (POST /api/client-log), which writes each entry to its
// log and to <data dir>/logs/client-log.jsonl: the sequence of events on the iPhone can be read
// without screenshots.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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

test('Viewport diagnostics send resize and visibility snapshots to the server log', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1300, height: 700 })
  await page.goto(`${minbox.url}/#v=settings&ss=about`)
  await page.getByRole('switch', { name: 'Viewport diagnostics' }).click()
  const overlay = page.getByTestId('viewport-debug')
  await expect(overlay).toContainText('log: on, 0 sent')

  await page.setViewportSize({ width: 951, height: 669 })
  await page.evaluate(() => {
    let state: DocumentVisibilityState = 'hidden'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    document.dispatchEvent(new Event('visibilitychange'))
    state = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
  })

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
  await expect(overlay).toContainText(/log: on, [1-9]\d* sent/)

  // Another page load has another id.
  const first = recs[0].session
  await page.reload()
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await expect.poll(() => new Set(records(minbox.dataDir).map((r) => r.session)).size, { timeout: 10000 }).toBe(2)
  expect(records(minbox.dataDir).at(-1)!.session).not.toBe(first)
})

test('With Viewport diagnostics off, nothing is sent', async ({ page, minbox }) => {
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
  expect(records(minbox.dataDir)).toEqual([])
})
