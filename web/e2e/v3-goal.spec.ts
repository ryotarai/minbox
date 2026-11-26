// UC13 (set a goal and let an agent run toward it): the person just writes; the agent makes it a goal
// with criteria and an autonomous run. The Inbox shows it as a card (Working, then Done); its task view has its run; minbox continues
// the agent until the criteria are met; the person can pause, resume and stop it.
import { test, expect } from './fixtures'
import { agentReply, api, say, shot, startAgent, taskNamed } from './v3'

test('a goal runs by itself until its criteria are met; pause and stop from its task view', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await page.goto(minbox.url)
  await say(minbox, a, 'GOAL: CI green on main\n- unit tests pass\n- e2e pass')
  const row = page.getByTestId('inbox-group-work').getByTestId('inbox-card').filter({ hasText: 'CI green on main' })
  await expect(row).toContainText('CI green on main', { timeout: 20_000 })
  // minbox continues the agent on its own; the second continuation meets the criteria (fake agent).
  await agentReply(minbox, a, /Goal progress: step 1 done/)
  await agentReply(minbox, a, /All criteria are met/)
  // A met goal is done: its card leaves Working for To read (its final report is unread).
  await expect(row).toHaveCount(0)
  await expect(page.getByTestId('inbox-group-read').getByTestId('inbox-card').filter({ hasText: 'CI green on main' })).toHaveCount(1)
  const s = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
  expect(s.messages.filter((m: any) => m.kind === 'continue')).toHaveLength(2)

  // A second goal without a run (the person did not ask for one): Start, Pause, Stop from its task view.
  await say(minbox, a, 'GOAL: Docs published (manual)\n- site deployed')
  const g2 = await taskNamed(minbox, 'Docs published')
  await page.goto(`${minbox.url}/#v=task&k=${g2.id}`)
  const run = page.getByTestId('goal-run')
  await expect(run).toHaveAttribute('data-state', 'off')
  await run.getByTestId('goal-start').click()
  await expect(run).toHaveAttribute('data-state', 'running')
  await run.getByTestId('goal-pause').click()
  await expect(run).toHaveAttribute('data-state', 'paused')
  await shot(page, 'uc13-goal', 'dark')
  await run.getByTestId('goal-start').click()
  await expect(run).toHaveAttribute('data-state', 'running')
  await run.getByTestId('goal-stop').click()
  await expect(run).toHaveAttribute('data-state', 'stopped')
  await expect(run.getByTestId('goal-start')).toHaveText('Start run')
})

// A goal whose turns end at once with nothing done: minbox's guard pauses the run by itself (too_fast:
// three turns in a row ended within 10 seconds), its task view says why next to Resume, the timeline has
// the event, and Resume starts it again.
test('a run whose turns end at once pauses by itself and says why; Resume goes on', async ({ page, minbox }) => {
  test.setTimeout(90_000)
  const a = await startAgent(minbox, 'api')
  await page.goto(minbox.url)
  await say(minbox, a, 'GOAL: Release notes drafted (stuck)\n- notes merged')
  const g = await taskNamed(minbox, 'Release notes drafted')
  await page.goto(`${minbox.url}/#v=task&k=${g.id}`)
  const run = page.getByTestId('goal-run')
  await expect(run).toHaveAttribute('data-state', 'paused', { timeout: 40_000 })
  const reason = run.getByTestId('goal-reason')
  await expect(reason).toHaveAttribute('data-reason', 'too_fast')
  await expect(reason).toHaveText('Paused: 3 turns in a row ended within 10 seconds')
  await expect(run.getByTestId('goal-start')).toHaveText('Resume')
  const id = g.id
  const s = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
  const sent = s.messages.filter((m: any) => m.kind === 'continue').length
  expect(sent).toBe(3)
  const d = await api(minbox, 'GET', `/api/v3/tasks/${id}`)
  expect(d.task.auto.reason_text).toBe('3 turns in a row ended within 10 seconds')
  expect(d.events.map((e: any) => e.text)).toContain('Autonomous run paused: 3 turns in a row ended within 10 seconds')
  if (process.env.GOAL_GUARD_SHOT) await page.screenshot({ path: process.env.GOAL_GUARD_SHOT })

  await run.getByTestId('goal-start').click()
  await expect(run).toHaveAttribute('data-state', 'running')
  await expect(run.getByTestId('goal-reason')).toHaveCount(0)
  // It goes on (a new continuation), and the guard pauses it again.
  await expect
    .poll(async () => (await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)).messages.filter((m: any) => m.kind === 'continue').length, { timeout: 20_000 })
    .toBeGreaterThan(sent)
  await expect(run).toHaveAttribute('data-state', 'paused', { timeout: 40_000 })
})
