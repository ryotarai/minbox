// A task's hover card beside the sidebar (web/src/v3/TaskHoverCard.tsx): hovering a task row (or focusing it
// from the keyboard) for 400 ms shows the full title, the status word, agent and project, the summary, the
// checklist's next steps, the open requests and the task's cached Catch up; the pointer can move into it;
// leaving closes it; Esc closes it. A hover only reads the Catch up (GET), never /watch or /refresh. Never on
// the phone. HOVERCARD_SHOTS=<dir> saves screenshots (light and dark).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const SHOTS = process.env.HOVERCARD_SHOTS

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

async function seedTask(m: Minbox, a: Agent) {
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Retry failed webhook deliveries with exponential backoff and jitter', session_id: a.id })
  await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, {
    summary: 'Writing the backoff schedule and its tests',
    steps: ['Find the delivery queue', 'Read the failure log', 'Pick the schedule', 'Write the backoff', 'Test it against the sandbox', 'Ship it', 'Watch the dashboards'].map((text, i) => ({ text, done: i < 2 })),
  })
  return t as { id: string; title: string }
}

/** Catch up answered by the test (no helper runs), counting requests by path. */
async function mockCatchup(page: Page, bullets: string[]) {
  const calls = { get: 0, watch: 0, refresh: 0 }
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    if (u.pathname.endsWith('/watch')) calls.watch++
    else if (u.pathname.endsWith('/refresh')) calls.refresh++
    else calls.get++
    await route.fulfill({
      json: { target: { kind: 'task', id: u.searchParams.get('task') }, bullets, status: bullets.length ? 'fresh' : 'unavailable', stale: false, generating: false, updated_at: bullets.length ? new Date().toISOString() : null, checked_at: null },
    })
  })
  return calls
}

const card = (page: Page) => page.getByTestId('task-hovercard')

test('hovering a task row shows its card (title, status, checklist, requests, catch up); leaving or Esc closes it; no watch or refresh', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await seedTask(minbox, a)
  await asAgent(minbox, a, 'POST', '/api/agent/messages', {
    task_id: t.id,
    task_status: 'needs_you',
    body: 'One thing before I go on.',
    requests: [{ kind: 'question', title: 'Which retry cap should production use?', choices: [{ label: '5 tries' }, { label: '10 tries' }] }],
  })
  const calls = await mockCatchup(page, ['**Backoff**: schedule picked, **2 of 7** steps done.', 'Waits on you for the retry cap.'])
  // The Agents screen: the sidebar without a Catch up pane (that one watches its target).
  await page.goto(minbox.url + '/#v=agents')
  const row = page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(row).toBeVisible()
  await expect(row).not.toHaveAttribute('title')

  await row.hover()
  // Not at once.
  await page.waitForTimeout(150)
  await expect(card(page)).toHaveCount(0)
  await expect(card(page)).toBeVisible()
  const c = card(page)
  await expect(c).toHaveAttribute('role', 'tooltip')
  await expect(row).toHaveAttribute('aria-describedby', (await c.getAttribute('id'))!)
  await expect(c.getByTestId('thc-title')).toHaveText(t.title)
  await expect(c.getByTestId('thc-status')).toHaveText('Needs you')
  await expect(c.getByTestId('thc-meta')).toContainText('api-server')
  await expect(c.getByTestId('thc-meta')).toContainText('proj')
  await expect(c.getByTestId('thc-summary')).toHaveText('Writing the backoff schedule and its tests')
  await expect(c.getByTestId('thc-progress')).toHaveText('2/7')
  await expect(c.getByTestId('thc-step')).toHaveCount(4)
  await expect(c.getByTestId('thc-step').first()).toHaveText('Pick the schedule')
  await expect(c.getByTestId('thc-checklist')).toContainText('1 more to do')
  await expect(c.getByTestId('thc-requests')).toContainText('1')
  await expect(c.getByTestId('thc-requests')).toContainText('Which retry cap should production use?')
  await expect(c.getByTestId('thc-catchup').locator('li')).toHaveCount(2)
  await expect(c.getByTestId('thc-catchup')).toContainText('schedule picked, 2 of 7 steps done.')
  // Beside the sidebar, not over it.
  const sb = (await page.getByTestId('sidebar').boundingBox())!
  const cb = (await c.boundingBox())!
  expect(cb.x).toBeGreaterThanOrEqual(sb.x + sb.width - 1)
  expect(cb.y + cb.height).toBeLessThanOrEqual(900)
  await shot(page, 'hovercard')

  // Into the card: it stays.
  await page.mouse.move(cb.x + 40, cb.y + 30, { steps: 4 })
  await page.waitForTimeout(400)
  await expect(c).toBeVisible()
  // Away from both: it goes.
  await page.mouse.move(cb.x + cb.width + 200, cb.y + cb.height + 40)
  await expect(card(page)).toHaveCount(0)
  await expect(row).not.toHaveAttribute('aria-describedby')

  // Back on the row, Esc closes it.
  await row.hover()
  await expect(card(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)

  // Read from the cache: one GET for the task; never a watch or a refresh.
  expect(calls.get).toBe(1)
  expect(calls.watch).toBe(0)
  expect(calls.refresh).toBe(0)
})

test('keyboard focus on a task row opens its card; no cached catch up says so', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await seedTask(minbox, a)
  const calls = await mockCatchup(page, [])
  await page.goto(minbox.url + '/#v=agents')
  const row = page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(row).toBeVisible()
  // Focus the row before it from the keyboard, then Tab onto the task.
  await page.getByTestId("sidebar").getByTestId("sb-agent-open").first().focus()
  await expect(card(page)).toHaveCount(0)
  for (let i = 0; i < 6 && !(await row.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(row).toBeFocused()
  await expect(card(page)).toBeVisible()
  await expect(card(page).getByTestId('thc-status')).toHaveText('Working')
  await expect(card(page).getByTestId('thc-catchup')).toContainText('No catch up yet')
  await expect(card(page).getByTestId('thc-requests')).toHaveCount(0)
  await shot(page, 'hovercard-nocatchup')
  // Focus stays on the row (no trap); Tab moves on and the card goes.
  await page.keyboard.press('Tab')
  await expect(card(page)).toHaveCount(0)
  // A click (mouse) on a row opens the task, and no card.
  expect(calls.watch + calls.refresh).toBe(0)
})

test('no card while an agent is dragged to reorder it (pointer drag over a task row)', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'alpha')
  const b = await startAgent(minbox, 'bravo')
  await api(minbox, 'PUT', '/api/v3/agents/order', { ids: [a.id, b.id] })
  const t = await seedTask(minbox, b)
  await mockCatchup(page, ['Something'])
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url)
  const sbar = page.getByTestId('sidebar')
  const row = sbar.locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(row).toBeVisible()
  const from = (await sbar.locator(`[data-testid="sb-agent"][data-session="${a.id}"]`).boundingBox())!
  const to = (await row.boundingBox())!
  // alpha held and dragged down onto bravo's task row; the pointer rests there.
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + ((to.y + to.height / 2 - from.y - from.height / 2) * i) / 8)
  await expect(sbar.getByTestId('sb-agents')).toHaveAttribute('data-dragging', a.id)
  await page.waitForTimeout(900)
  await expect(card(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  // After the drag a plain hover shows it again.
  await page.mouse.move(0, 0)
  await row.hover()
  await expect(card(page)).toBeVisible()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('never shows a hover card', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api-server')
    const t = await seedTask(minbox, a)
    await mockCatchup(page, ['Something'])
    await page.goto(minbox.url)
    await page.getByTestId('tab-agents').tap()
    const row = page.getByTestId('phone-agents-tree').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
    await expect(row).toBeVisible()
    await row.hover()
    await page.waitForTimeout(900)
    await expect(card(page)).toHaveCount(0)
  })
})
