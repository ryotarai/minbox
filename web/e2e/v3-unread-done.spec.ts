// A done task with an unread agent message about it stays in the agent's OPEN TASKS (its status says
// Done), so it is not missed. Read, its row does not move while the list shows it: it moves to the done
// ones once it is no longer looked at (the list left: on a phone, the agent's sheet; the page hidden).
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

test('an unread done task stays in OPEN TASKS; read and the list left, it moves to DONE TODAY', async ({ page, minbox }) => {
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
  await page.setViewportSize({ width: 390, height: 844 }) // a phone: the agent's sheet lists its tasks (a desktop and a tablet list them in the sidebar)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${other.id}&tab=tasks`)
  const list = page.getByTestId('agent-side').getByTestId('agent-tasks')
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

  // Opening it (its row closes the sheet, the task shows) reads it; back in the sheet (the list left and
  // shown again) it is in DONE TODAY; the unread ones stay open.
  await row(made.gauge.id).click()
  await expect(page.getByTestId('agent-task-detail').getByTestId('task-title')).toHaveText(/Fix the gauge reading/)
  await expect.poll(() => unread(minbox, made.gauge.id)).toBe(0)
  await page.goBack()
  await expect(list).toBeVisible()
  await expect(recent.locator(`[data-task="${made.gauge.id}"]`)).toBeVisible()
  await expect(inOpen(made.billing.id)).toBeVisible()
  await expect(inOpen(made.cache.id)).toBeVisible()
  await expect(list.locator('.v-sec').first()).toContainText('OPEN TASKS 3')
})

test('a done task read while the list shows it moves to the done ones when the page is hidden', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  const other = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Plain open chore', session_id: a.id })
  await doneByAgent(minbox, a, gauge)
  expect(await unread(minbox, gauge.id)).toBeGreaterThan(0)

  await page.setViewportSize({ width: 390, height: 844 }) // a phone: the agent's sheet lists its tasks (a desktop and a tablet list them in the sidebar)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${other.id}&tab=tasks`)
  const list = page.getByTestId('agent-side').getByTestId('agent-tasks')
  const row = list.locator(`[data-testid="agent-task"][data-task="${gauge.id}"]`)
  await expect(row).not.toHaveAttribute('data-recent-done', /.*/)
  // Read elsewhere (another device) while the list shows it: it stays where it was seen.
  const d = await api(minbox, 'GET', `/api/v3/tasks/${gauge.id}`)
  await api(minbox, 'POST', '/api/v3/read', { message_ids: d.messages.map((m: any) => m.id) })
  await expect(row.locator('.v-a')).not.toHaveAttribute('data-unread', /.*/, { timeout: 15_000 })
  await expect(row).not.toHaveAttribute('data-recent-done', /.*/)

  // Hidden (another browser tab): it moves; back again, it is in DONE TODAY.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(list.getByTestId('agent-tasks-recent').locator(`[data-task="${gauge.id}"]`)).toBeVisible()
})
