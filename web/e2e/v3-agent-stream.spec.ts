// UC6 (see what one agent is doing / open its terminal): the agent's stream with the task each message
// is about, ⋯ → Put in a task…, the agent's open tasks beside it, and its terminal one key away. Older
// threads read as segments of the stream (divider with their subject).
import { test, expect } from './fixtures'
import { agentReply, api, say, seedOldThread, shot, startAgent, taskOn, taskNamed, openAgent } from './v3'

test('agent stream: task links, put a message in a new task, the terminal beside the stream', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  await say(minbox, a, 'is the staging server up?')
  await agentReply(minbox, a, /Sure — noted/)

  await page.goto(minbox.url)
  await openAgent(page, 'api')
  const stream = page.getByTestId('stream-view')
  await expect(stream.getByTestId('agent-name')).toHaveText('api')
  await expect(stream.getByTestId('v3-message')).toHaveCount(4)
  // The agent's tasks are in the sidebar (under the agent); its Catch up / Actions pane is beside the stream.
  await expect(page.getByTestId('tasks-pane')).toHaveCount(0)
  await expect(page.getByTestId('sidebar')).toContainText('Fix the gauge reading')
  await expect(page.getByTestId('catchup-pane')).toBeVisible()
  await expect(page.locator('[data-side-pane]')).toHaveCount(0)
  await shot(page, 'uc6-stream', 'dark')

  // The header is the agent's name, kind and buttons: no status line under it (no "idle · … · on <task>").
  await expect(stream.getByTestId('agent-state')).toHaveAttribute('data-state', 'idle')
  await expect(stream.getByTestId('now-on')).toHaveCount(0)
  await expect(stream.locator('.v-head .v-r2')).toHaveCount(0)
  // ⋯ → Put in a task… on the question about no task: a new task named in the picker.
  const q = stream.locator('[data-testid="v3-message"]').filter({ hasText: 'is the staging server up?' })
  await q.hover()
  await q.getByTestId('msg-menu').click()
  await page.getByTestId('menu-move').click()
  await page.keyboard.type('Staging health')
  await expect(page.getByTestId('task-new')).toContainText('New task “Staging health”')
  await page.keyboard.press('Enter')
  await expect(taskOn(q)).toHaveAttribute('title', 'Staging health')
  await taskNamed(minbox, 'Staging health')

  // # at the start of the reply box says which task the message being written is about.
  await page.getByTestId('composer-text').click()
  await page.keyboard.type('#')
  await expect(page.getByTestId('task-picker')).toBeVisible()
  await page.keyboard.type('staging')
  // The new task reaches the picker with the Board's next refresh.
  await expect(page.getByTestId('task-option').filter({ hasText: 'Staging health' })).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('composer').getByTestId('task-link')).toHaveAttribute('title', 'Staging health')
  await page.getByTestId('composer-text').fill('the staging check is green now')
  await page.getByTestId('composer-send').click()
  const sent = stream.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'the staging check is green now' })
  await expect(taskOn(sent)).toHaveAttribute('title', 'Staging health')
  await expect(sent).not.toHaveClass(/pending/)

  // The Terminal button opens the terminal beside the stream (the fake agent's screen).
  await page.getByTestId('terminal-toggle').click()
  await expect(page.getByTestId('terminal')).toBeVisible()
  await expect(page.getByTestId('terminal-toggle')).toHaveAttribute('aria-pressed', 'true')
  await shot(page, 'uc6-terminal', 'light')
  await page.getByTestId('terminal-close').click()
  await expect(page.getByTestId('terminal')).toHaveCount(0)
  await expect(page.locator('[data-side-pane]')).toHaveCount(0)

  // A task link opens its task: in the agent's page, selected.
  await stream.locator('[data-testid="task-link"][title="Staging health"] button').first().click()
  await expect(page.getByTestId('task-title')).toHaveText('Staging health')
  await expect(page).toHaveURL(new RegExp(`s=${a.id}.*v=agent.*k=`))
})

test('older threads are segments of the stream, with a divider', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  // An older-style thread (as every thread was before v3; nothing makes one now), with the person's
  // delivered message.
  const th = seedOldThread(minbox, a, 'Old deploy plan', 'ship it friday')
  expect((await api(minbox, 'GET', `/api/threads/${th}`)).messages[0].delivery).toBe('delivered')
  await say(minbox, a, 'is the staging server up?')
  await agentReply(minbox, a, /Sure — noted/)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const stream = page.getByTestId('stream-view')
  await expect(stream.getByTestId('segment-divider')).toHaveText('— Old deploy plan —')
  await expect(stream.getByTestId('v3-message')).toHaveCount(3)
})

test('a message shows its task as a chip beside its name when the task changes (or the agent made a new one)', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  await say(minbox, a, 'is the staging server up?')
  await agentReply(minbox, a, /Sure — noted/)
  await say(minbox, a, 'one more thing: the needle wobbles at zero', [gauge.id])
  await agentReply(minbox, a, /Noted for/)

  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const stream = page.getByTestId('stream-view')
  const msgs = stream.getByTestId('v3-message')
  await expect(msgs).toHaveCount(6)
  // gauge (ask + reply), staging (ask + reply), gauge again (ask + reply): the first of each pair names
  // its task beside the name; the second (same task as the one before) does not, unless the agent made
  // the task then (its "→ new task" goes with the chip). Every row still says its task (data-task).
  const titles = [gauge.title, gauge.title, 'Is the staging server up', 'Is the staging server up', gauge.title, gauge.title]
  for (let i = 0; i < 6; i++) {
    const m = msgs.nth(i)
    const made = (await m.getByTestId('decision').count()) > 0
    if (i % 2) await expect(m).toHaveClass(/\brep\b/)
    else await expect(m).not.toHaveClass(/\brep\b/)
    if (i % 2 && !made) {
      await expect(m.getByTestId('task-badge')).toHaveCount(0)
      await expect(m).toHaveAttribute('data-task', (await msgs.nth(i - 1).getAttribute('data-task'))!)
      continue
    }
    await expect(m.locator('.v-w').getByTestId('task-badge')).toHaveCount(1)
    await expect(taskOn(m)).toHaveAttribute('title', titles[i]!)
    await expect(m.getByTestId('task-badge')).toHaveAttribute('data-task', (await m.getAttribute('data-task'))!)
    await expect(m.getByTestId('task-badge')).toHaveCSS('opacity', '1')
  }
  // The reply about the gauge again (an existing task, same as the message before): no chip.
  await expect(msgs.nth(5).getByTestId('task-badge')).toHaveCount(0)
  await expect(stream.getByTestId('task-topic')).toHaveCount(0)
  // The new task the agent made: a small suffix beside the chip.
  await expect(msgs.nth(1).getByTestId('decision')).toHaveText('→ new task')
  // ⋮ sits in the message's toolbar (shown on hover).
  await msgs.nth(2).hover()
  await msgs.nth(2).getByRole('toolbar').getByTestId('msg-menu').click()
  await expect(page.getByTestId('menu-move')).toHaveText('Move to another task…')
  await msgs.nth(2).getByTestId('msg-menu').click()
  await expect(page.getByTestId('menu-move')).toHaveCount(0)
  // A chip opens its task.
  await taskOn(msgs.nth(2)).locator('button').click()
  await expect(page.getByTestId('task-title')).toHaveText('Is the staging server up')
  // In the task view every message is of that task: no badges, the ⋮ in the row's toolbar.
  const view = page.getByTestId('v3-message')
  await expect(view).toHaveCount(2)
  await expect(view.getByTestId('task-badge')).toHaveCount(0)
  await expect(view.first().getByRole('toolbar').getByTestId('msg-menu')).toHaveCount(1)
})
