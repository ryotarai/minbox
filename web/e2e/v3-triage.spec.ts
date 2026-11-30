// UC1 (morning triage), UC5 (progress inline), UC10 (close done work): the sidebar's list answers "what
// needs me, and what is moving?" at a glance (its Status view: the tasks under their state). Needs you is
// the tasks set to needs you; a working task with an open question stays in Working, and the question is
// answered in the Actions pane. A row opens its task; a task marked done moves to Done.
import { test, expect } from './fixtures'
import { agentReply, board, openAsks, say, shot, startAgent, taskNamed } from './v3'

// These drive the request tray above the composer (the pane on the right is the default on a wide window).
test.use({ requestsPlace: 'bottom' })

test('triage in the sidebar: a working task with a question stays in Working; its row opens the task to answer it; Mark done moves it to Done', async ({ page, minbox }) => {
  const api = await startAgent(minbox, 'api')
  await say(minbox, api, 'please fix the gauge reading on the dashboard')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, api, /created a task/)
  await say(minbox, api, 'ASK about the gauge deploy')
  const q = await agentReply(minbox, api, /One decision first/)
  await say(minbox, api, 'is the staging server up?')
  await agentReply(minbox, api, /Sure — noted/)

  await page.goto(minbox.url)
  const sidebar = page.getByTestId('sidebar')
  await sidebar.locator('[data-testid="sb-group"] [data-value="status"]').click()
  // The Done group shows with Done checked in the filter.
  await sidebar.getByTestId('sb-filter').click()
  await page.getByTestId('sb-filter-done').check()
  await page.keyboard.press('Escape')
  const group = (col: string) => sidebar.locator(`[data-testid="sb-status-group"][data-col="${col}"]`)
  // No per-question entries: the task is working (its status), so Needs you is empty.
  await expect(group('needs')).toHaveCount(0)
  const row = group('work').locator(`[data-testid="sb-task"][data-task="${gauge.id}"]`)
  await expect(row).toBeVisible()
  await expect(row.getByTestId('sb-task-ring')).toHaveAttribute('aria-label', /^\d+ of \d+ steps?$/) // its checklist
  await shot(page, 'uc1-sidebar', 'dark')
  await shot(page, 'uc1-sidebar', 'light')

  // The row opens the task, where the question is answered.
  await row.click()
  await expect(page).toHaveURL(new RegExp(`v=agent.*k=${gauge.id}`))
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${q.id}"]`)
  // A desktop answers in the Actions pane: a choice is the answer.
  await page.getByTestId('catchup-pane').getByTestId('cu-question').locator('[data-testid="cu-choice"][data-label="Oregon"]').click()
  await expect(msg.getByTestId('request-ref')).toHaveAttribute('data-open', '0')
  await agentReply(minbox, api, /carrying on/)
  await expect.poll(async () => openAsks(minbox, api)).toBe(0)

  // Still in Working. A bare X does nothing.
  await expect(row).toBeVisible()
  await page.getByTestId('task-title').click()
  await page.keyboard.press('x')
  await page.waitForTimeout(200)
  expect((await board(minbox)).tasks.find((t: any) => t.id === gauge.id)?.status).not.toBe('done')

  // Mark done in the task: it leaves Working for Done.
  // Shown in the task: its messages are read (a done task with an unread report would wait in To read).
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === gauge.id)?.unread).toBe(0)
  await page.getByTestId('task-status').selectOption('done')
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === gauge.id)?.status).toBe('done')
  await expect(group('work').locator(`[data-task="${gauge.id}"]`)).toHaveCount(0)
  await group('done').getByTestId('sb-status-head').click() // Done starts folded
  await expect(group('done').locator(`[data-task="${gauge.id}"]`)).toHaveCount(1)
})
