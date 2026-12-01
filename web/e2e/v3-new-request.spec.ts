// UC3 (give a new request without thinking where it goes): words written in an agent's stream; the agent
// decides existing task / new task, and says so in its reply's header. Every message is about a task:
// chit-chat gets a small task of its own, done at once.
import { test, expect } from './fixtures'
import { board, shot, startAgent, taskOn } from './v3'

test("An agent's stream: new work becomes a task, a follow-up is about it, chit-chat is a small done task", async ({ page, minbox }) => {
  const main = await startAgent(minbox, 'api')
  await page.goto(`${minbox.url}/#v=agent&s=${main.id}`)
  const stream = page.getByTestId('stream-view')
  await expect(stream).toHaveAttribute('data-session', main.id)

  // New work: the reply says what it decided.
  await page.getByTestId('composer-text').fill('please add a dark mode toggle to settings')
  await shot(page, 'uc3-new-request', 'dark')
  await page.getByTestId('composer-send').click()
  const created = stream.locator('[data-testid="decision"][data-decision="created"]')
  await expect(created).toBeVisible({ timeout: 15_000 })
  await expect(created).toHaveAttribute('title', 'Add a dark mode toggle to settings')
  // The person's message is about the new task too.
  const mine = stream.locator('[data-testid="v3-message"][data-author="user"]').first()
  await expect(taskOn(mine)).toHaveAttribute('title', 'Add a dark mode toggle to settings')

  // A follow-up about it: the reply is in the same task (no chip: the task did not change), no decision
  // note (nothing new happened).
  const darkTask = (await taskOn(mine).getAttribute('data-task'))!
  await page.getByTestId('composer-text').fill('the dark toggle should remember the choice')
  await page.getByTestId('composer-send').click()
  const follow = stream.locator('[data-testid="v3-message"][data-author="agent"]').nth(1)
  await expect(follow).toHaveAttribute('data-task', darkTask, { timeout: 15_000 })
  await expect(follow.getByTestId('task-badge')).toHaveCount(0)
  await expect(follow.getByTestId('decision')).toHaveCount(0)

  // Chit-chat: a small task of its own, done at once (off the open lists).
  await page.getByTestId('composer-text').fill('is the staging server up?')
  await page.keyboard.press('ControlOrMeta+Enter')
  const chat = stream.locator('[data-testid="v3-message"][data-author="agent"]').nth(2)
  await expect(chat).toContainText('Sure', { timeout: 15_000 })
  await expect(taskOn(chat)).toHaveAttribute('title', 'Is the staging server up')
  await expect(stream.getByTestId('unplaced')).toHaveCount(0)
  await shot(page, 'uc3-decisions', 'light')
  const b = await board(minbox)
  const dark = b.tasks.find((t: any) => t.title === 'Add a dark mode toggle to settings')
  expect(dark.status).toBe('working')
  expect(dark.message_count).toBe(4)
  expect(b.tasks.find((t: any) => t.title === 'Is the staging server up').status).toBe('done')
})
