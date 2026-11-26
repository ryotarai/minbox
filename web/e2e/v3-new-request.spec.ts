// UC3 (give a new request without thinking where it goes): ⌘N writes to an agent minbox picks from the
// words (see v3-new-message-shortcut.spec.ts), or "Let minbox choose" (the helper picks one of the dialog
// project's agents at send, else a new agent), or a chosen agent or a new one; the agent decides existing task / new task, and says so in its reply's header. Every
// message is about a task: chit-chat gets a small task of its own, done at once.
import { test, expect } from './fixtures'
import { agentReply, api, board, shot, startAgent, taskOn } from './v3'

test('New message to the default agent: new work becomes a task, a follow-up is about it, chit-chat is a small done task', async ({ page, minbox }) => {
  const main = await startAgent(minbox, 'api')
  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()

  // New work.
  await page.getByTestId('new-message').click()
  const dlg = page.getByTestId('new-message-dialog')
  await expect(page.getByTestId('new-to')).toHaveValue('')
  await expect(page.getByTestId('new-body')).toBeFocused()
  await page.keyboard.type('please add a dark mode toggle to settings')
  // The only running agent: minbox's pick.
  await expect(page.getByTestId('new-to')).toHaveValue(main.id)
  await expect(page.getByTestId('new-route-auto')).toHaveAttribute('title', 'the only running agent')
  await shot(page, 'uc3-new-message', 'dark')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(dlg).toBeHidden()
  // The toast opens the agent's stream; the reply says what it decided.
  await page.getByTestId('notice').filter({ hasText: 'Sent to api' }).getByTestId('undo').click()
  const stream = page.getByTestId('stream-view')
  await expect(stream).toHaveAttribute('data-session', main.id)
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

test('New message to a new agent starts a session and its stream gets the message', async ({ page, minbox }) => {
  const main = await startAgent(minbox, 'api')
  await page.goto(minbox.url)
  await page.getByTestId('new-message').click()
  await page.getByTestId('new-to').selectOption('new')
  await page.getByLabel('Agent name').fill('helper')
  await page.getByTestId('new-body').fill('is the staging server up?')
  await page.getByTestId('new-send').click()
  const stream = page.getByTestId('stream-view')
  await expect(page.getByTestId('agent-name')).toHaveText('helper')
  await expect(stream.locator('[data-testid="v3-message"][data-author="agent"]')).toContainText('Sure', { timeout: 20_000 })
  const sessions = await api(minbox, 'GET', '/api/sessions')
  expect(sessions.map((s: any) => s.name).sort()).toEqual(['api', 'helper'])
  expect(sessions.find((s: any) => s.name === 'helper').id).not.toBe(main.id)
  await expect(page.getByTestId('agent-row')).toHaveCount(2)
})

test('New message in a project: "Let minbox choose"; the helper picks the agent at send, or a new one', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api', 'api')
  await page.goto(minbox.url)
  await page.getByTestId('new-message').click()
  await page.getByTestId('new-to').selectOption('auto')
  await page.getByTestId('new-body').fill('is the staging server up?')
  await page.getByTestId('new-send').click()
  // The fake helper picks the most recently active agent: the message lands in its stream.
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  // Asked for a new agent, the helper starts one in the project.
  await page.getByTestId('nav-inbox').click()
  await page.getByTestId('new-message').click()
  await page.getByTestId('new-to').selectOption('auto')
  await expect(page.getByTestId('new-to')).toHaveValue('auto')
  await page.getByTestId('new-body').fill('new agent please: look at the docs')
  await page.getByTestId('new-send').click()
  await expect(page.getByTestId('stream-view')).not.toHaveAttribute('data-session', a.id)
  await expect.poll(async () => (await api(minbox, 'GET', '/api/sessions')).filter((s: any) => s.project_id === a.project_id).length).toBe(2)
})
