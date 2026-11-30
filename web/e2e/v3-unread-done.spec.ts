// A done task with an unread agent message about it stays in the agent's OPEN TASKS (its status says
// Done), so it is not missed. Opening it reads it, yet its row does not move under the click: it moves
// to the done ones once it is no longer looked at (another task selected, the selected one closed, the
// list folded or left, the page hidden).
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { expect, test } from './fixtures'
import type { Minbox } from './fixtures'
import { agentReply, api, board, say, startAgent, taskNamed, type Agent } from './v3'

const SHOTS = process.env.UNREAD_DONE_SHOTS // a folder: screenshots (light and dark)
async function snap(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  }
}

/** The agent sets the task done with a message about it (unread): the person's PATCH makes it done, and
 *  the fake agent's reply about it says task_status done (so it is the agent's, not set by hand). */
async function doneByAgent(m: Minbox, a: Agent, t: { id: string; title: string }) {
  await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, { status: 'done' })
  await say(m, a, 'thanks, that is all', [t.id])
  await expect.poll(async () => (await board(m)).tasks.find((x: any) => x.id === t.id)?.manual_status, { timeout: 20_000 }).toBe('')
}

const unread = async (m: Minbox, id: string) => (await board(m)).tasks.find((t: any) => t.id === id)?.unread ?? -1

test('an unread done task stays in OPEN TASKS; read, it moves only when another is selected, the pane folds or the page hides', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const made: Record<string, any> = {}
  for (const [key, words, re] of [
    ['gauge', 'please fix the gauge reading', /Fix the gauge reading/],
    ['billing', 'please update the billing export', /Update the billing export/],
    ['cache', 'please fix the cache folder', /Fix the cache folder/],
  ] as const) {
    await say(minbox, a, words)
    made[key] = await taskNamed(minbox, re)
    await agentReply(minbox, a, new RegExp('created a task.*' + key))
  }
  const other = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Plain open chore', session_id: a.id })
  for (const k of ['gauge', 'billing', 'cache']) await doneByAgent(minbox, a, made[k])
  for (const k of ['gauge', 'billing', 'cache']) expect(await unread(minbox, made[k].id)).toBeGreaterThan(0)

  // The agent's page with the plain task open (not the stream, which would read every message).
  await page.setViewportSize({ width: 1050, height: 900 }) // a tablet: the agent's Tasks pane (a desktop lists them in the sidebar)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${other.id}`)
  const list = page.getByTestId('tasks-pane').getByTestId('agent-tasks')
  const row = (id: string) => list.locator(`[data-testid="agent-task"][data-task="${id}"]`)
  const inOpen = (id: string) => list.locator(`[data-testid="agent-task"][data-task="${id}"]:not([data-recent-done])`)
  const recent = list.getByTestId('agent-tasks-recent')

  // Unread and done: among the open ones, its status Done, bold; none of them in DONE TODAY.
  for (const k of ['gauge', 'billing', 'cache']) {
    await expect(inOpen(made[k].id)).toBeVisible()
    await expect(inOpen(made[k].id)).toHaveAttribute('data-status', 'done')
    await expect(inOpen(made[k].id).locator('.v-a')).toHaveAttribute('data-unread', 'true')
    await expect(inOpen(made[k].id)).toContainText('Done')
  }
  await expect(recent).toHaveCount(0)
  await expect(list.locator('.v-sec').first()).toContainText('OPEN TASKS 4')
  await snap(page, 'unread-done-open')

  // Selecting it reads it, and its row stays where it is (no longer bold).
  const before = await row(made.gauge.id).boundingBox()
  await row(made.gauge.id).click()
  await expect(row(made.gauge.id)).toHaveAttribute('aria-current', 'true')
  await expect.poll(() => unread(minbox, made.gauge.id)).toBe(0)
  await expect(row(made.gauge.id).locator('.v-a')).not.toHaveAttribute('data-unread', /.*/)
  await page.waitForTimeout(600) // a reload or two after the read
  await expect(inOpen(made.gauge.id)).toBeVisible()
  expect((await row(made.gauge.id).boundingBox())!.y).toBe(before!.y)
  await expect(recent).toHaveCount(0)

  // Another task selected: the read one moves to DONE TODAY; the unread ones stay open.
  await row(other.id).click()
  await expect(row(other.id)).toHaveAttribute('aria-current', 'true')
  await expect(recent.locator(`[data-task="${made.gauge.id}"]`)).toBeVisible()
  await expect(inOpen(made.billing.id)).toBeVisible()
  await expect(inOpen(made.cache.id)).toBeVisible()

  // The selected one closed (its row again): it moves too.
  await row(made.billing.id).click()
  await expect.poll(() => unread(minbox, made.billing.id)).toBe(0)
  await expect(row(made.billing.id).locator('.v-a')).not.toHaveAttribute('data-unread', /.*/)
  await expect(inOpen(made.billing.id)).toBeVisible()
  await row(made.billing.id).click()
  await expect(recent.locator(`[data-task="${made.billing.id}"]`)).toBeVisible()

  // Unmounted (the pane folded and unfolded) while selected: it is in DONE TODAY when the list shows again.
  await row(made.cache.id).click()
  await expect.poll(() => unread(minbox, made.cache.id)).toBe(0)
  await expect(row(made.cache.id).locator('.v-a')).not.toHaveAttribute('data-unread', /.*/)
  await expect(inOpen(made.cache.id)).toBeVisible()
  await page.getByTestId('tasks-pane-toggle').first().click()
  await expect(page.getByTestId('tasks-pane')).toHaveAttribute('data-shown', 'false')
  await page.getByTestId('tasks-pane-toggle').first().click()
  await expect(recent.locator(`[data-task="${made.cache.id}"]`)).toBeVisible()
  await expect(row(made.cache.id)).toHaveAttribute('aria-current', 'true')
})

test('a read done task still selected moves to the done ones when the page is hidden', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  const other = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Plain open chore', session_id: a.id })
  await doneByAgent(minbox, a, gauge)
  expect(await unread(minbox, gauge.id)).toBeGreaterThan(0)

  await page.setViewportSize({ width: 1050, height: 900 }) // a tablet: the agent's Tasks pane (a desktop lists them in the sidebar)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${other.id}`)
  const list = page.getByTestId('tasks-pane').getByTestId('agent-tasks')
  const row = list.locator(`[data-testid="agent-task"][data-task="${gauge.id}"]`)
  await expect(row).not.toHaveAttribute('data-recent-done', /.*/)
  await row.click()
  await expect.poll(() => unread(minbox, gauge.id)).toBe(0)
  await expect(row.locator('.v-a')).not.toHaveAttribute('data-unread', /.*/)
  await expect(row).not.toHaveAttribute('data-recent-done', /.*/)

  // Hidden (another browser tab): it moves; back again, it is in DONE TODAY, still selected.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(list.getByTestId('agent-tasks-recent').locator(`[data-task="${gauge.id}"]`)).toBeVisible()
  await expect(row).toHaveAttribute('aria-current', 'true')
})
