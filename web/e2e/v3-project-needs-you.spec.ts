// A project heading's yellow badge (the agent list: the phone's Agents tab, here in a narrow window) is the project's tasks whose status is needs_you: an
// unanswered question on a working task never counts, and the badge follows a task's status live.
// Folded, the heading also sums its agents' unread.
import { test, expect } from './fixtures'
import { agentReply, api, board, say, startAgent, taskNamed } from './v3'

async function setStatus(m: Parameters<typeof board>[0], id: string, status: string) {
  await api(m, 'PATCH', `/api/v3/tasks/${id}`, { status })
}

test('the heading badge counts needs_you tasks, not unanswered questions, and updates live', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api', 'alpha')
  await say(minbox, a, 'please fix the gauge reading on the dashboard')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  await say(minbox, a, 'ASK about the gauge deploy')
  await agentReply(minbox, a, /One decision first/)
  const before = (await board(minbox)).tasks.find((t: any) => t.id === gauge.id)
  expect(before.status).toBe('working')
  expect(before.open_questions).toBe(1)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/#v=agents')
  const head = page.locator(`[data-testid="agent-group-head"][data-project="${a.project_id}"]`)
  await expect(head).toHaveCount(1)
  // An unanswered question alone: no yellow badge.
  await expect(head.getByTestId('project-waiting')).toHaveCount(0)

  // The task is set to needs you: the badge shows 1, live (no reload).
  await setStatus(minbox, gauge.id, 'needs_you')
  await expect(head.getByTestId('project-waiting')).toHaveText('1')
  await expect(head.getByTestId('project-waiting')).toHaveAttribute('aria-label', '1 task needs you')

  // A second task set to needs you: 2.
  await say(minbox, a, 'please update the deploy docs')
  const docs = await taskNamed(minbox, /Update the deploy docs/)
  await setStatus(minbox, docs.id, 'needs_you')
  await expect(head.getByTestId('project-waiting')).toHaveText('2')
  await expect(head.getByTestId('project-waiting')).toHaveAttribute('aria-label', '2 tasks need you')

  // Folded: the agents' unread is summed on the heading too.
  const unread = (await api(minbox, 'GET', '/api/sessions')).find((s: any) => s.id === a.id).unread
  await head.getByTestId('project-fold').click()
  if (unread > 0) await expect(head.getByTestId('project-unread')).toHaveText(String(unread))
  await expect(head.getByTestId('project-waiting')).toHaveText('2')
  await head.getByTestId('project-fold').click()
  await expect(head.getByTestId('project-unread')).toHaveCount(0)

  // Back to working and done: the badge goes, the question still open.
  await setStatus(minbox, gauge.id, 'working')
  await expect(head.getByTestId('project-waiting')).toHaveText('1')
  await setStatus(minbox, docs.id, 'done')
  await expect(head.getByTestId('project-waiting')).toHaveCount(0)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the Agents screen heading shows the same needs_you count', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api', 'alpha')
    await say(minbox, a, 'please fix the gauge reading on the dashboard')
    const gauge = await taskNamed(minbox, /Fix the gauge reading/)
    await agentReply(minbox, a, /created a task/)

    await page.goto(minbox.url)
    await page.getByTestId('nav-agents').tap()
    const head = page.locator(`[data-testid="agent-group-head"][data-project="${a.project_id}"]`)
    await expect(head).toBeVisible()
    await expect(head.getByTestId('project-waiting')).toHaveCount(0)
    await setStatus(minbox, gauge.id, 'needs_you')
    await expect(head.getByTestId('project-waiting')).toHaveText('1')
    await setStatus(minbox, gauge.id, 'done')
    await expect(head.getByTestId('project-waiting')).toHaveCount(0)
  })
})
