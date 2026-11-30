// The Working word's shimmer (web/src/v3/v3.css .shimmer-work, shimmer.ts; DESIGN.md › Working word
// shimmer): on a row's second line (Rich) the blue "Working" carries a lighter band sweeping left to right
// (background-position only), every row in unison; the other status words do not. Reduced motion: the
// solid working blue, no animation. Its base colour stays at least 4.5:1 in light and dark.
// WORKING_SHIMMER_SHOTS=<dir> saves sidebar frames (light and dark) a fraction of a sweep apart.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const shots = process.env.WORKING_SHIMMER_SHOTS
if (shots) test.use({ deviceScaleFactor: 3 })

async function task(m: Minbox, a: Agent, title: string, status: 'working' | 'needs_you' = 'working', extra: Record<string, unknown> = {}) {
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  const patch: Record<string, unknown> = { ...extra }
  if (status !== 'working') patch.status = status
  if (Object.keys(patch).length) await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, patch)
  return t as { id: string; title: string }
}

/** Two working tasks (one in each agent), one that needs the person and one done but unread. */
async function seed(m: Minbox) {
  const asks = await startAgent(m, 'asks')
  const busy = await startAgent(m, 'busy')
  const work = await task(m, busy, 'Retry failed webhooks', 'working', { summary: 'Adding the backoff' })
  const work2 = await task(m, asks, 'Sort the sidebar', 'working', { summary: 'Reordering rows' })
  const report = await task(m, busy, 'Write the guide')
  await asAgent(m, busy, 'POST', '/api/agent/messages', { task_id: report.id, task_status: 'done', body: 'The guide is written.' })
  const need = await task(m, asks, 'Fix the login loop', 'needs_you', { summary: 'Which browser first?' })
  return { work, work2, report, need }
}

const word = (page: Page, id: string) => page.locator(`[data-testid="sb-task"][data-task="${id}"] [data-testid="sb-task-state"]`)
const style = (page: Page, id: string) =>
  word(page, id).evaluate((el) => {
    const cs = getComputedStyle(el)
    const a = el.getAnimations().find((x) => (x as CSSAnimation).animationName === 'v-shimmer')
    return { animation: cs.animationName, fill: cs.webkitTextFillColor, color: cs.color, clip: cs.backgroundClip || (cs as any).webkitBackgroundClip, start: a?.startTime ?? null }
  })

/** WCAG contrast of the word's solid colour against the first painted background behind it. */
const contrast = (page: Page, id: string) =>
  word(page, id).evaluate((el) => {
    const rgb = (s: string) => (s.match(/[\d.]+/g) ?? []).map(Number)
    const lum = ([r, g, b]: number[]) => {
      const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    // Composite translucent backgrounds (a selected row) over the opaque one beneath.
    const layers: number[][] = []
    for (let n: Element | null = el; n; n = n.parentElement) {
      const c = rgb(getComputedStyle(n).backgroundColor)
      if (c.length === 4 && c[3] === 0) continue
      layers.push(c)
      if (c.length === 3 || c[3] === 1) break
    }
    let bg = layers.pop() ?? [255, 255, 255]
    while (layers.length) {
      const [r, g, b, a] = layers.pop()!
      bg = [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a)]
    }
    const fg = rgb(getComputedStyle(el).color)
    const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  })

test('the Working word shimmers in unison; other status words do not; the base colour reads in light and dark', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await expect(word(page, s.work.id)).toHaveText('Working')
  for (const id of [s.work.id, s.work2.id]) {
    await expect(word(page, id)).toHaveClass(/shimmer-work/)
    const st = await style(page, id)
    expect(st.animation).toBe('v-shimmer')
    expect(st.clip).toBe('text')
    expect(st.fill).toBe('rgba(0, 0, 0, 0)')
    // Pinned to the document timeline: every row sweeps in the same phase.
    await expect.poll(async () => (await style(page, id)).start).toBe(0)
  }
  for (const [id, label] of [[s.need.id, 'Needs you'], [s.report.id, 'Done']] as const) {
    await expect(word(page, id)).toHaveText(label)
    await expect(word(page, id)).not.toHaveClass(/shimmer-work/)
    expect((await style(page, id)).animation).toBe('none')
  }
  // Status view and Compact: the word is in the Status view's rows too; Compact has no second line.
  await page.getByTestId('sidebar').getByTestId('sb-group').locator('button[data-value="status"]').click()
  await expect(word(page, s.work.id)).toHaveClass(/shimmer-work/)
  expect((await style(page, s.work.id)).animation).toBe('v-shimmer')

  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
    expect(await contrast(page, s.work.id), theme).toBeGreaterThanOrEqual(4.5)
    // Selected row too.
    await page.locator(`[data-testid="sb-task"][data-task="${s.work2.id}"]`).click()
    if (shots) {
      mkdirSync(shots, { recursive: true })
      // Three moments of one sweep (paused there for the capture), then back to the shared phase.
      const at = (t: number | null) =>
        page.evaluate((t) => {
          for (const a of document.getAnimations()) {
            if ((a as CSSAnimation).animationName !== 'v-shimmer') continue
            if (t === null) (a.play(), (a.startTime = 0))
            else (a.pause(), (a.currentTime = t))
          }
        }, t)
      const box = (await page.getByTestId('sidebar').boundingBox())!
      for (const [i, t] of [600, 1000, 1400].entries()) {
        await at(t)
        await page.screenshot({ path: join(shots, `sidebar-${theme}-${i + 1}.png`), clip: { x: box.x, y: box.y + 150, width: box.width, height: 130 } })
      }
      await at(null)
    }
  }
})

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })
  test('the Working word is the solid working blue, not animated', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    await expect(word(page, s.work.id)).toHaveText('Working')
    const st = await style(page, s.work.id)
    expect(st.animation).toBe('none')
    expect(st.fill).toBe(st.color)
    expect(st.fill).not.toBe('rgba(0, 0, 0, 0)')
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
      expect(await contrast(page, s.work.id), theme).toBeGreaterThanOrEqual(4.5)
    }
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test("Now's rows: the Working word shimmers, the Done word does not", async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    const list = page.getByTestId('now-list')
    const w = list.locator(`[data-task="${s.work.id}"] [data-testid="sb-task-state"]`)
    await expect(w).toHaveText('Working')
    await expect(w).toHaveClass(/shimmer-work/)
    expect(await w.evaluate((el) => getComputedStyle(el).animationName)).toBe('v-shimmer')
    const d = list.locator(`[data-task="${s.report.id}"] [data-testid="sb-task-state"]`)
    await expect(d).toHaveText('Done')
    expect(await d.evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
    if (shots) await list.screenshot({ path: join(shots, 'phone-now.png') })
  })
})
