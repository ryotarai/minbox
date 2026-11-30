// UC1 (morning triage), UC5 (progress inline), UC10 (close done work): the Inbox answers "what
// needs me, and what is moving?" at a glance. Needs you is the tasks set to needs you; a working task
// with an open question stays in Working, and the question is answered in the Actions pane. A card opens its
// task; a task marked done moves to Done.
import { test, expect } from './fixtures'
import { agentReply, board, openAsks, say, shot, startAgent, taskNamed } from './v3'

// These drive the request tray above the composer (the pane on the right is the default on a wide window).
test.use({ requestsPlace: 'bottom' })

test('triage on the Inbox: a working task with a question stays in Working; its card opens the task to answer it; Mark done moves it to Done', async ({ page, minbox }) => {
  const api = await startAgent(minbox, 'api')
  await say(minbox, api, 'please fix the gauge reading on the dashboard')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, api, /created a task/)
  await say(minbox, api, 'ASK about the gauge deploy')
  const q = await agentReply(minbox, api, /One decision first/)
  await say(minbox, api, 'is the staging server up?')
  await agentReply(minbox, api, /Sure — noted/)

  await page.goto(minbox.url)
  // No per-question entries: the task is working (its status), so Needs you is empty.
  await expect(page.getByTestId('inbox-group-needs').getByTestId('inbox-card')).toHaveCount(0)
  await expect(page.getByTestId('needs-count')).toHaveText('0 need you')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveCount(0)
  const card = page.getByTestId('inbox-group-work').locator(`[data-testid="inbox-card"][data-task="${gauge.id}"]`)
  await expect(card).toBeVisible()
  await expect(card.getByTestId('inbox-card-steps')).toBeVisible()
  await expect(card.locator('.v-dot').first()).not.toHaveClass(/d-wait/)
  await shot(page, 'uc1-inbox', 'dark')
  await shot(page, 'uc1-inbox', 'light')

  // The card unfolds; Open the task, where the question is answered.
  await card.click()
  await page.getByTestId('inbox-detail').getByTestId('inbox-open-task').click()
  await expect(page).toHaveURL(new RegExp(`v=agent.*k=${gauge.id}`))
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${q.id}"]`)
  // A desktop answers in the Actions pane: a choice is the answer.
  await page.getByTestId('catchup-pane').getByTestId('cu-question').locator('[data-testid="cu-choice"][data-label="Oregon"]').click()
  await expect(msg.getByTestId('request-ref')).toHaveAttribute('data-open', '0')
  await agentReply(minbox, api, /carrying on/)
  await expect.poll(async () => openAsks(minbox, api)).toBe(0)

  // Back on the Inbox (Esc): still in Working. A bare X does nothing.
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('inbox')).toBeVisible()
  await expect(card).toBeVisible()
  await page.keyboard.press('x')
  await page.waitForTimeout(200)
  expect((await board(minbox)).tasks.find((t: any) => t.id === gauge.id)?.status).not.toBe('done')

  // Mark done in the task: it leaves Working for Done.
  await card.click()
  await page.getByTestId('inbox-detail').getByTestId('inbox-open-task').click()
  // Shown in the task: its messages are read (a done task with an unread report would wait in To read).
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === gauge.id)?.unread).toBe(0)
  await page.getByTestId('task-status').selectOption('done')
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === gauge.id)?.status).toBe('done')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('inbox')).toBeVisible()
  await expect(page.getByTestId('inbox-group-work').locator(`[data-task="${gauge.id}"]`)).toHaveCount(0)
  await expect(page.getByTestId('inbox-group-done').locator(`[data-task="${gauge.id}"]`)).toHaveCount(1)
})
