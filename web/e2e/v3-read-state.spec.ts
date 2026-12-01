// UC12 (read state that just works): messages are read when shown, in the stream or in the task view;
// the agent's count of unread goes down with them.
import { test, expect } from './fixtures'
import { agentReply, board, say, startAgent, taskNamed, openAgent } from './v3'

test('reading a task marks its messages read; the stream marks the rest', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  await say(minbox, a, 'is the staging server up?')
  await agentReply(minbox, a, /Sure — noted/)

  // The Agents screen (the home address would open the agent's stream, which reads it all).
  await page.goto(minbox.url + '/#v=agents')
  const card = page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(card).toBeVisible()
  await expect.poll(async () => (await board(minbox)).agents[a.id].unread).toBe(2)

  // The task view reads its tagged message; the untagged one stays unread.
  await card.click()
  await expect(page.getByTestId('agent-task-detail')).toBeVisible()
  await expect.poll(async () => (await board(minbox)).agents[a.id].unread).toBe(1)
  await page.goBack()
  await expect(page.getByTestId("agents-view")).toBeVisible()

  // The stream reads the rest.
  await openAgent(page, 'api')
  await expect.poll(async () => (await board(minbox)).agents[a.id].unread).toBe(0)
})

// A task with an unread agent message about it is marked unread in the sidebar (the agent's tasks on a
// desktop and a tablet); seeing it (the task opened in the agent's page) reads it, a new agent reply
// about it marks it again, and a reload keeps it read. The phone's sheet bolds its unread rows.
test('a task with unread agent messages is marked in the sidebar until opened; the phone sheet bolds it', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task.*gauge/)
  await say(minbox, a, 'please update the billing export')
  const billing = await taskNamed(minbox, /Update the billing export/)
  await agentReply(minbox, a, /created a task.*billing/)

  // The phone's sheet over the agent's page (no task shown, so none is read yet): unread rows are bold.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&tab=tasks`)
  const sheet = page.getByTestId('agent-side')
  const title = (id: string) => sheet.locator(`[data-testid="agent-task"][data-task="${id}"] .v-a`)
  await expect(title(billing.id)).toHaveAttribute('data-unread', 'true')
  expect(await title(billing.id).evaluate((e) => getComputedStyle(e).fontWeight)).toBe('600')

  // A desktop: the agent's page with the gauge task open (not the stream): gauge read, billing marked.
  await page.setViewportSize({ width: 1500, height: 900 })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${gauge.id}`)
  const sb = (id: string) => page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${id}"]`)
  await expect(sb(gauge.id)).not.toHaveAttribute('data-unread', /.*/)
  await expect(sb(billing.id)).toHaveAttribute('data-unread', 'true')

  // Opening it reads it.
  await sb(billing.id).click()
  await expect(page).toHaveURL(new RegExp(`[#&]k=${billing.id}`))
  await expect(sb(billing.id)).not.toHaveAttribute('data-unread', /.*/)

  // Back on the gauge task, a new agent reply about billing marks it again live (the person's own
  // message about it does not count).
  await sb(gauge.id).click()
  await expect(page).toHaveURL(new RegExp(`[#&]k=${gauge.id}`))
  await say(minbox, a, 'the billing export needs a header row')
  await agentReply(minbox, a, /adding this to “Update the billing export”/)
  await expect(sb(billing.id)).toHaveAttribute('data-unread', 'true')
  await expect(sb(gauge.id)).not.toHaveAttribute('data-unread', /.*/)
  await sb(billing.id).click()
  await expect(sb(billing.id)).not.toHaveAttribute('data-unread', /.*/)
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === billing.id).unread).toBe(0)

  // A reload keeps it read.
  await page.reload()
  await expect(sb(gauge.id)).toBeVisible()
  await expect(sb(billing.id)).not.toHaveAttribute('data-unread', /.*/)
  await expect(sb(gauge.id)).not.toHaveAttribute('data-unread', /.*/)
})
