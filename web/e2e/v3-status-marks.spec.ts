// A task row shows its status by its mark alone (owner decision, 2026-12-01; DESIGN.md › The Status Mark
// Rule): no status word on the row (Rich line 2 is what it is doing), the mark carries the name for screen
// readers (role img, aria-label) and as its tooltip. The Working mark is a dashed ring that turns once in
// 3s, linear (web/src/v3/WorkRing.tsx, sidebar.css v-ring-spin), every row in unison (shimmer.ts);
// reduced motion: still. The hover card keeps the Working word and its shimmer.
// STATUS_MARK_SHOTS=<dir> saves the sidebar (light and dark) and the phone's Now.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const shots = process.env.STATUS_MARK_SHOTS
if (shots) {
  test.use({ deviceScaleFactor: 2 })
  mkdirSync(shots, { recursive: true })
}

async function task(m: Minbox, a: Agent, title: string, status: 'working' | 'needs_you' | 'blocked' = 'working', extra: Record<string, unknown> = {}) {
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  const patch: Record<string, unknown> = { ...extra }
  if (status !== 'working') patch.status = status
  if (Object.keys(patch).length) await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, patch)
  return t as { id: string; title: string }
}

/** Two working tasks (one in each agent, one with something unread), one that needs the person, one done
 *  but unread. */
async function seed(m: Minbox) {
  const asks = await startAgent(m, 'asks')
  const busy = await startAgent(m, 'busy')
  const work = await task(m, busy, 'Retry failed webhooks', 'working', { summary: 'Adding the backoff', steps: [{ text: 'Find the queue', done: true }, { text: 'Write it' }] })
  const work2 = await task(m, asks, 'Sort the sidebar', 'working', { summary: 'Reordering rows' })
  await asAgent(m, asks, 'POST', '/api/agent/messages', { task_id: work2.id, task_status: 'working', body: 'Halfway through the rows.' })
  const report = await task(m, busy, 'Write the guide')
  await asAgent(m, busy, 'POST', '/api/agent/messages', { task_id: report.id, task_status: 'done', body: 'The guide is written.' })
  const need = await task(m, asks, 'Fix the login loop', 'needs_you', { summary: 'Which browser first?' })
  return { work, work2, report, need }
}

const row = (scope: Page | Locator, id: string) => scope.locator(`[data-testid="sb-task"][data-task="${id}"]`)
const ring = (scope: Page | Locator, id: string) => row(scope, id).getByTestId('sb-work-ring')
const spin = (l: Locator) =>
  l.evaluate((el) => {
    const cs = getComputedStyle(el)
    const a = el.getAnimations().find((x) => (x as CSSAnimation).animationName === 'v-ring-spin')
    return { name: cs.animationName, duration: cs.animationDuration, timing: cs.animationTimingFunction, start: a?.startTime ?? null, transform: cs.transform }
  })
const WORDS = /^(Needs you|Working|Blocked|Done)\b|^·/

/** Every row: no status word on it; its mark says the status (name and tooltip). */
async function iconOnly(scope: Locator, marks: Record<string, string>) {
  const rows = scope.getByTestId('sb-task')
  await expect(rows.getByTestId('sb-task-state')).toHaveCount(0)
  for (const l2 of await rows.locator('.sb-l2').allTextContents()) expect(l2.trim()).not.toMatch(WORDS)
  for (const [id, label] of Object.entries(marks)) {
    const ic = row(scope, id).getByTestId('sb-task-icon')
    await expect(ic).toHaveAttribute('role', 'img')
    await expect(ic).toHaveAttribute('title', label)
    await expect(row(scope, id).getByRole('img', { name: label, exact: true })).toBeVisible()
    // The row's own name starts with its status (the mark is its first content).
    await expect(row(scope, id)).toHaveAccessibleName(new RegExp('^' + label))
  }
}

test('rows show the status by their mark alone; the Working ring turns, every row in unison', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.route(/\/api\/v3\/catchup/, (route: Route) => route.fulfill({ json: { target: { kind: 'task', id: '' }, bullets: [], status: 'unavailable', stale: false, generating: false, updated_at: null, checked_at: null } }))
  // The Agents screen: no agent's stream open (an open stream would read work2's message).
  await page.goto(minbox.url + '/#v=agents')
  const sb = page.getByTestId('sidebar')
  await expect(row(sb, s.work.id)).toBeVisible()
  await expect(row(sb, s.work2.id)).toHaveAttribute('data-unread', 'true')
  const marks = { [s.work.id]: 'Working', [s.work2.id]: 'Working, unread', [s.need.id]: 'Needs you', [s.report.id]: 'Done, unread' }
  await iconOnly(sb, marks)
  // Line 2 is what it is doing, the progress ring still at the right edge.
  await expect(row(sb, s.work.id).getByTestId('sb-task-sub')).toHaveText('Adding the backoff')
  await expect(row(sb, s.need.id).locator('.sb-l2')).toHaveText('Which browser first?')
  const l2 = (await row(sb, s.work.id).locator('.sb-l2').boundingBox())!
  const rg = (await row(sb, s.work.id).getByTestId('sb-task-ring').boundingBox())!
  expect(l2.x + l2.width - (rg.x + rg.width)).toBeLessThanOrEqual(1)
  // A working task keeps its ring with something unread (the weight says unread).
  expect(await row(sb, s.work2.id).evaluate((e) => getComputedStyle(e).fontWeight)).toBe('600')
  await expect(row(sb, s.report.id).getByTestId('sb-task-icon')).toHaveText('●')
  // The ring: only on working rows; it turns (3s, linear), pinned to the document timeline (in unison).
  for (const id of [s.need.id, s.report.id]) await expect(ring(sb, id)).toHaveCount(0)
  for (const id of [s.work.id, s.work2.id]) {
    const st = await spin(ring(sb, id))
    expect(st.name).toBe('v-ring-spin')
    expect(st.duration).toBe('3s')
    expect(st.timing).toBe('linear')
    await expect.poll(async () => (await spin(ring(sb, id))).start).toBe(0)
  }
  // Both rings read in one frame (one evaluate), so they must match exactly.
  const both = () =>
    page.evaluate((ids) => ids.map((id) => getComputedStyle(document.querySelector(`[data-testid="sidebar"] [data-task="${id}"] [data-testid="sb-work-ring"]`)!).transform), [s.work.id, s.work2.id])
  const [a1, b1] = await both()
  expect(a1).toBe(b1)
  await page.waitForTimeout(400)
  const [a2, b2] = await both()
  expect(a2).toBe(b2)
  expect(a2).not.toBe(a1)
  // The Status view: the same rows, the heads still name their groups.
  await sb.getByTestId('sb-group').locator('button[data-value="status"]').click()
  await expect(sb.locator('[data-testid="sb-status-head"][data-col="work"]')).toContainText('Working')
  await iconOnly(sb, marks)
  expect((await spin(ring(sb, s.work.id))).name).toBe('v-ring-spin')
  await sb.getByTestId('sb-group').locator('button[data-value="agent"]').click()
  // The hover card (a detail card) keeps the word, and its shimmer.
  await row(sb, s.work.id).hover()
  const st = page.getByTestId('task-hovercard').getByTestId('thc-status')
  await expect(st).toHaveText('Working')
  expect(await st.evaluate((el) => getComputedStyle(el).animationName)).toBe('v-shimmer')
  await page.mouse.move(600, 600)
  await expect(page.getByTestId('task-hovercard')).toHaveCount(0)

  if (shots) {
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
      await page.waitForTimeout(200)
      const box = (await sb.boundingBox())!
      await page.screenshot({ path: join(shots, `sidebar-${theme}.png`), clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 420) } })
    }
  }
})

test('All view: the mark alone says the status; the row names its agent', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'asks')
  const t = await task(minbox, a, 'Pick a store')
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'needs_you', body: 'Which one?', requests: [{ kind: 'question', title: 'Which session store?', choices: [{ label: 'Redis' }, { label: 'Postgres' }] }] })
  await page.goto(minbox.url)
  const sb = page.getByTestId('sidebar')
  await sb.getByTestId('sb-group').locator('button[data-value="all"]').click()
  const r = sb.getByTestId('sb-all').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(r.getByRole('img', { name: 'Needs you', exact: true })).toBeVisible()
  await expect(r.getByTestId('sb-task-agent')).toHaveText('asks')
  await expect(r).not.toContainText('Needs you')
})

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })
  test('the Working ring is still', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    const r = ring(page.getByTestId('sidebar'), s.work.id)
    await expect(r).toBeVisible()
    const st = await spin(r)
    expect(st.name).toBe('none')
    expect(st.transform).toBe('none')
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test("Now's rows: the mark alone, the Working ring turns", async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    const list = page.getByTestId('now-list')
    await expect(row(list, s.work.id)).toBeVisible()
    await iconOnly(list, { [s.work.id]: 'Working', [s.report.id]: 'Done, unread' })
    expect((await spin(ring(list, s.work.id))).name).toBe('v-ring-spin')
    // The task that needs the person: its mark says so, line 2 is where it is from and what it is doing.
    const need = page.locator(`[data-testid="now-task-open"][data-task="${s.need.id}"]`)
    await expect(need.getByRole('img', { name: 'Needs you', exact: true })).toBeVisible()
    await expect(need.locator('.sb-l2')).not.toContainText('Needs you')
    if (shots) {
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
        await page.waitForTimeout(200)
        await page.screenshot({ path: join(shots, `phone-now-${theme}.png`) })
      }
    }
  })
})
