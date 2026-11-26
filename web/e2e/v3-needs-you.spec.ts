// A task an agent sets to needs you with update_task (a reason, no question asked): the Inbox's Needs
// you column shows it as a card that says what it needs, the counts match what is shown, and the
// timeline line has a subject ("Status → needs you", never a bare "→ needs you").
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { agentReply, board, say, startAgent, taskNamed } from './v3'

test('a task set to needs you without a question: a card that says what it needs, a timeline line with a subject', async ({ page, minbox }) => {
  const api = await startAgent(minbox, 'api')
  await say(minbox, api, 'please fix the gauge reading on the dashboard')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, api, /created a task/)
  await say(minbox, api, 'NEEDYOU about the gauge')
  await agentReply(minbox, api, /I need you to look at the gauge/)
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === gauge.id)?.status).toBe('needs_you')

  await page.goto(minbox.url)
  const needs = page.getByTestId('inbox-group-needs')
  await expect(needs.getByTestId('question-card')).toHaveCount(0)
  const card = needs.locator(`[data-testid="inbox-card"][data-task="${gauge.id}"]`)
  await expect(card).toHaveCount(1)
  await expect(card).toContainText('Fix the gauge reading')
  await expect(card.getByTestId('inbox-now')).toHaveText('Look at the gauge')
  // The header, the column and the sidebar badge count the one card shown.
  await expect(needs.getByTestId('inbox-card')).toHaveCount(1)
  await expect(page.getByTestId('needs-count')).toHaveText('1 need you')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('1')
  await expect(needs.getByTestId('inbox-group-count')).toHaveText('1')

  // The row selected shows it on the right (the reason in full); Open task opens the task.
  await card.getByTestId('inbox-card-title').click()
  await expect(page.getByTestId('inbox-detail').getByTestId('inbox-reason')).toHaveText('Needs: Look at the gauge')
  await page.getByTestId('inbox-detail').getByTestId('inbox-open-task').click()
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
test('an old unanswered question does not show in Needs you; a task set to needs you does', async ({ page, minbox }) => {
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

  await page.goto(minbox.url)
  const needs = page.getByTestId('inbox-group-needs')
  await expect(page.getByTestId('inbox-group-work').locator(`[data-testid="inbox-card"][data-task="${gauge.id}"]`)).toHaveCount(1)
  await expect(needs.getByTestId('inbox-card')).toHaveCount(0)
  await expect(needs.getByTestId('question-card')).toHaveCount(0)
  await expect(needs.getByTestId('inbox-request-card')).toHaveCount(0)
  await expect(needs).toContainText('Nothing needs you')
  // The question itself (not blocking) is a card in To read.
  await expect(page.getByTestId('inbox-group-read').locator(`[data-testid="inbox-request-card"][data-task="${gauge.id}"]`)).toHaveAttribute('data-blocking', 'false')
  await expect(page.getByTestId('needs-count')).toHaveText('0 need you')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveCount(0)
  await expect(page).toHaveTitle('minbox')
  await expect(page.locator(`[data-testid="agent-row"][data-session="${api.id}"] .v-dot`)).not.toHaveClass(/d-wait/)

  // The agent sets another task to needs you: that one (only) is in Needs you, and counts.
  await say(minbox, api, 'please update the deploy docs')
  const docs = await taskNamed(minbox, /Update the deploy docs/)
  await say(minbox, api, 'NEEDYOU about the deploy docs')
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === docs.id)?.status).toBe('needs_you')
  await expect(needs.getByTestId('inbox-card')).toHaveCount(1)
  await expect(needs.locator(`[data-testid="inbox-card"][data-task="${docs.id}"]`)).toHaveCount(1)
  await expect(page.getByTestId('needs-count')).toHaveText('1 need you')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('1')
  await expect(page).toHaveTitle('(1) minbox')
  await expect(page.locator(`[data-testid="agent-row"][data-session="${api.id}"] .v-dot`)).toHaveClass(/d-wait/)
  if (process.env.NEEDS_YOU_SHOT) await page.screenshot({ path: process.env.NEEDS_YOU_SHOT })
})
