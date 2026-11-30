// A task an agent sets to needs you with update_task (a reason, no question asked): the sidebar lists it
// as Needs you, the counts (its summary, the tab title) match what is shown, and the
// timeline line has a subject ("Status → needs you", never a bare "→ needs you").
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { agentReply, board, say, startAgent, taskNamed } from './v3'

test('a task set to needs you without a question: a Needs you row, the counts, a timeline line with a subject', async ({ page, minbox }) => {
  const api = await startAgent(minbox, 'api')
  await say(minbox, api, 'please fix the gauge reading on the dashboard')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, api, /created a task/)
  await say(minbox, api, 'NEEDYOU about the gauge')
  await agentReply(minbox, api, /I need you to look at the gauge/)
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === gauge.id)?.status).toBe('needs_you')

  await page.goto(minbox.url + '/#v=agents')
  const sidebar = page.getByTestId('sidebar')
  const card = sidebar.locator(`[data-testid="sb-task"][data-task="${gauge.id}"]`)
  await expect(card).toHaveAttribute('data-state', 'needs')
  await expect(card).toContainText('Fix the gauge reading')
  // The sidebar's summary and the tab title count the one task shown.
  await expect(sidebar.locator('[data-testid="sb-task"][data-state="needs"]')).toHaveCount(1)
  await expect(sidebar.getByTestId('sb-summary')).toHaveAttribute('data-text', /^1 needs you/)
  await expect(page).toHaveTitle('(1) minbox')

  // The row opens the task.
  await card.click()
  await expect(page).toHaveURL(new RegExp(`v=agent.*k=${gauge.id}`))
  await expect(page.getByTestId('task-title')).toBeVisible()

  // The task view no longer shows status lines in the conversation (only hand-offs and auto runs), so none is subjectless.
  const evs = page.getByTestId('event')
  await expect(evs.filter({ hasText: 'needs you' })).toHaveCount(0)
  for (const t of await evs.allTextContents()) expect(t.replace(/^\d\d:\d\d/, '').trim()).not.toMatch(/^→/)
})

// Needs you is the tasks set to needs you, nothing else: a question left unanswered for days on a
// working task never shows there (nor in the counts, the badge, the tab title, the agent's dot); its
// task stays in Working. A task the agent set to needs you does show.
test('an old unanswered question puts no task in Needs you (it counts as one question); a task set to needs you does', async ({ page, minbox }) => {
  const api = await startAgent(minbox, 'api')
  await say(minbox, api, 'please fix the gauge reading on the dashboard')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, api, /created a task/)
  await say(minbox, api, 'ASK about the gauge deploy')
  const q = await agentReply(minbox, api, /One decision first/)
  // Days old (the server stamps "now").
  const db = readdirSync(minbox.dataDir).find((f) => f.endsWith('.db'))!
  const old = Date.now() - 5 * 24 * 3600 * 1000
  execFileSync('sqlite3', [join(minbox.dataDir, db)], { input: `.timeout 5000\nUPDATE messages SET created_at=${old} WHERE id='${q.id}';\n` })
  const before = (await board(minbox)).tasks.find((t: any) => t.id === gauge.id)
  expect(before.status).toBe('working')
  expect(before.open_questions).toBe(1)

  await page.goto(minbox.url + '/#v=agents')
  const sidebar = page.getByTestId('sidebar')
  const needs = sidebar.locator('[data-testid="sb-task"][data-state="needs"]')
  await expect(sidebar.locator(`[data-testid="sb-task"][data-task="${gauge.id}"]`)).toHaveAttribute('data-state', 'work')
  await expect(needs).toHaveCount(0)
  // The open question still waits on the person: it counts (one unit, needsYou.ts), though no task is in Needs you.
  await expect(sidebar.getByTestId('sb-summary')).toHaveAttribute('data-text', /^1 needs you: 1 question$/)
  await expect(page).toHaveTitle('(1) minbox')

  // The agent sets another task to needs you: that one (only) is in Needs you, and counts.
  await say(minbox, api, 'please update the deploy docs')
  const docs = await taskNamed(minbox, /Update the deploy docs/)
  await say(minbox, api, 'NEEDYOU about the deploy docs')
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === docs.id)?.status).toBe('needs_you')
  await expect(needs).toHaveCount(1)
  await expect(sidebar.locator(`[data-testid="sb-task"][data-task="${docs.id}"]`)).toHaveAttribute('data-state', 'needs')
  await expect(sidebar.getByTestId('sb-summary')).toHaveAttribute('data-text', /^2 need you/)
  await expect(page).toHaveTitle('(2) minbox')
  if (process.env.NEEDS_YOU_SHOT) await page.screenshot({ path: process.env.NEEDS_YOU_SHOT })
})
