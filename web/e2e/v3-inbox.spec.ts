// The Inbox (home, replacing the Board): one card per task in five columns by status, under the
// Requests section (the open asks, answered in place). To read cards are read in place; the badge and the tab title count only those two;
// the project chips narrow every column; a phone stacks the columns; old Board links land here.
import { test, expect } from './fixtures'
import { api, asAgent, board, startAgent, type Agent } from './v3'
import type { Minbox } from './fixtures'

const QUESTION = 'Two ways to store it.\n\n:::question\nWhich store should the audit log use?\nStopped: the migration\nHolds up: the retention job\n- [ ] SQLite — nothing new to run\n- [ ] Postgres — easier to query\nRecommended: SQLite\n:::'
const REPORT = '**Changed** Invoice PDFs embed Noto Sans JP.\n\n**Where** commit e71c0d2 on main\n\n**Check** Download INV-1187: the name prints in full.'

async function task(m: Minbox, a: Agent, fields: Record<string, unknown>): Promise<string> {
  return (await asAgent(m, a, 'POST', '/api/agent/tasks', fields)).task_id
}

/** One task per column (two projects: api in proj, web in proj2). */
async function seed(m: Minbox) {
  const a = await startAgent(m, 'api')
  const w = await startAgent(m, 'web', 'proj2')
  const needs = await task(m, a, { title: 'Store the audit log', steps: [{ text: 'Writer', done: true }, { text: 'Pick the store' }] })
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: needs, task_status: 'needs_you', body: QUESTION })
  const read = await task(m, w, { title: 'Invoice PDFs print Japanese' })
  await asAgent(m, w, 'POST', '/api/agent/messages', { task_id: read, task_status: 'done', body: REPORT })
  const work = await task(m, a, { title: 'Webhook signatures v2', summary: 'Comparing the v1 and v2 signature headers', steps: [{ text: 'Read the code', done: true }, { text: 'Switch the header' }, { text: 'Replay webhooks' }] })
  const wait = await task(m, w, { title: 'Fix the flaky invoice test', status: 'blocked', reason: 'CI run #8812' })
  const done = await task(m, a, { title: 'Draft autosave', status: 'done' })
  return { a, w, needs, read, work, wait, done }
}

const card = (page: any, id: string) => page.locator(`[data-testid="inbox-card"][data-task="${id}"]`)

test('tasks land in their columns; the badge and the title count Needs you and To read only', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()
  for (const [col, id] of [['needs', s.needs], ['read', s.read], ['work', s.work], ['wait', s.wait], ['done', s.done]] as const) {
    await expect(page.getByTestId('inbox-col-' + col).locator(`[data-testid="inbox-card"][data-task="${id}"]`)).toHaveCount(1)
    await expect(page.getByTestId('inbox-col-' + col).getByTestId('inbox-col-count')).toHaveText('1')
  }
  await expect(page.getByTestId('inbox-summary')).toHaveText('1 need you · 1 to read · 1 working · 1 waiting · 1 done today')
  // The rich Needs you card: where, Stopped / Holds up, the reason, the question with its recommendation picked.
  const q = card(page, s.needs)
  await expect(q).toContainText('api')
  await expect(q.getByTestId('inbox-stopped')).toContainText('the migration')
  await expect(q.getByTestId('inbox-stopped')).toContainText('the retention job')
  await expect(q.getByTestId('inbox-reason')).toHaveText('Needs: Which store should the audit log use?')
  // Its question is in the Requests section above the columns, its recommendation picked; the card counts it.
  const reqs = page.getByTestId('inbox-requests')
  await expect(reqs.getByTestId('question-card')).toHaveAttribute('data-state', 'Draft')
  await expect(reqs.getByTestId('requests-send')).toBeVisible()
  await expect(q.getByTestId('inbox-card-requests')).toHaveText('1 request ↑')
  // The report card shows the report.
  await expect(card(page, s.read).getByTestId('inbox-report')).toContainText('Invoice PDFs embed Noto Sans JP')
  // Compact cards: what is happening now, what a waiting one waits on; a click unfolds the steps.
  const work = card(page, s.work)
  await expect(work.getByTestId('inbox-now')).toHaveText('Comparing the v1 and v2 signature headers')
  await expect(work).toContainText('1/3')
  await expect(card(page, s.wait).getByTestId('inbox-waitfor')).toHaveText('Waiting on CI run #8812')
  await work.click()
  await expect(work.getByTestId('inbox-card-more').getByTestId('step')).toHaveCount(3)
  // Badges: amber 1 (needs you), blue 1 (to read); working, waiting and done never count.
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('1')
  await expect(page.getByTestId('inbox-badge-read')).toHaveText('1')
  await expect(page).toHaveTitle('(2) minbox')

  // A task set to needs you by hand, with no reason: it still shows, saying so.
  await api(minbox, 'PATCH', `/api/v3/tasks/${s.work}`, { status: 'needs_you' })
  await expect(page.getByTestId('inbox-col-needs').locator(`[data-task="${s.work}"]`)).toHaveCount(1)
  await expect(card(page, s.work).getByTestId('inbox-reason')).toHaveText('Needs: No reason given')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('2')
  await expect(page).toHaveTitle('(3) minbox')
})

test('answering inline moves the card to Working; Got it moves a report to Done (with Undo)', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  const reqs = page.getByTestId('inbox-requests')
  await expect(reqs.getByTestId('question-card')).toHaveAttribute('data-state', 'Draft')
  await reqs.getByTestId('requests-send').click()
  await expect(page.getByTestId('inbox-col-work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
  await expect(page.getByTestId('inbox-badge-needs')).toHaveCount(0)
  // The agent got the recommended answer.
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/sessions/${s.a.id}/stream`)).messages.some((m: any) => m.author === 'user' && (m.answers ?? []).some((x: any) => x.selected?.includes('SQLite')))).toBe(true)
  // It stays in Working after a reload (the fake agent carried on; the server also knows the person answered last).
  await page.reload()
  await expect(page.getByTestId('inbox-col-work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)

  // Got it: the report is read, the card goes to Done; Undo brings it back.
  await card(page, s.read).getByTestId('inbox-got-it').click()
  await expect(page.getByTestId('inbox-col-done').locator(`[data-task="${s.read}"]`)).toHaveCount(1)
  await expect(page.getByTestId('inbox-badge-read')).toHaveCount(0)
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === s.read)?.report_message ?? null).toBe(null)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByTestId('inbox-col-read').locator(`[data-task="${s.read}"]`)).toHaveCount(1)
  await expect(page.getByTestId('inbox-badge-read')).toHaveText('1')
  await card(page, s.read).getByTestId('inbox-got-it').click()
  await expect(page.getByTestId('inbox-col-done').locator(`[data-task="${s.read}"]`)).toHaveCount(1)

  // The agent supersedes on its own: a needs-you card leaves when the task is finished; the footer says why.
  const other = await task(minbox, s.a, { title: 'Pick a color' })
  await asAgent(minbox, s.a, 'POST', '/api/agent/messages', { task_id: other, task_status: 'needs_you', body: ':::question\nWhich color?\n- [ ] Red\n- [ ] Blue\n:::' })
  await expect(page.getByTestId('inbox-col-needs').locator(`[data-task="${other}"]`)).toHaveCount(1)
  await asAgent(minbox, s.a, 'PATCH', `/api/agent/tasks/${other}`, { status: 'done' })
  await expect(page.getByTestId('inbox-col-needs').locator(`[data-task="${other}"]`)).toHaveCount(0)
  await page.getByTestId('inbox-cleared-toggle').click()
  await expect(page.getByTestId('inbox-cleared-item').first()).toContainText('Task finished without your answer')
  await expect(page.getByTestId('inbox-cleared-item').first()).toContainText('Which color?')
})

test('the project chips narrow every column', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await expect(card(page, s.needs)).toHaveCount(1)
  const chips = page.getByTestId('inbox-project-chips')
  await chips.locator(`[data-project="${s.w.project_id}"]`).click()
  await expect(page.getByTestId('inbox-card')).toHaveCount(2)
  await expect(card(page, s.read)).toHaveCount(1)
  await expect(card(page, s.wait)).toHaveCount(1)
  await expect(page.getByTestId('inbox-summary')).toHaveText('0 need you · 1 to read · 0 working · 1 waiting · 0 done today')
  await expect(page.getByTestId('inbox-empty-needs')).toContainText('Nothing needs you in')
  // The badge still counts every project.
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('1')
  await chips.locator('[data-project=""]').click()
  await expect(page.getByTestId('inbox-card')).toHaveCount(5)
})

test('old Board links open the Inbox', async ({ page, minbox }) => {
  await page.goto(minbox.url + '/#v=board')
  await expect(page.getByTestId('inbox')).toBeVisible()
  await expect(page).not.toHaveURL(/v=board/)
  await expect(page.getByTestId('nav-inbox')).toHaveClass(/sel/)
  await expect(page.getByTestId('nav-board')).toHaveCount(0)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('stacked sections: Needs you and To read open, the rest folded with their agents; tabs Inbox · Agents · Search', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    await expect(page.getByTestId('inbox')).toBeVisible()
    const sec = (c: string) => page.getByTestId('inbox-col-' + c)
    await expect(sec('needs')).toHaveAttribute('data-open', 'true')
    await expect(sec('read')).toHaveAttribute('data-open', 'true')
    await expect(sec('needs').locator(`[data-task="${s.needs}"]`)).toBeVisible()
    await expect(sec('read').getByTestId('inbox-report')).toBeVisible()
    for (const c of ['work', 'wait', 'done']) {
      await expect(sec(c)).toHaveAttribute('data-open', 'false')
      await expect(sec(c).getByTestId('inbox-card')).toHaveCount(0)
      await expect(sec(c).getByTestId('inbox-col-count')).toHaveText('1')
    }
    await expect(sec('work').getByTestId('inbox-sec-roll')).toHaveText('api')
    await expect(sec('wait').getByTestId('inbox-sec-roll')).toHaveText('web')
    await sec('work').getByTestId('inbox-sec-toggle').click()
    await expect(sec('work').locator(`[data-task="${s.work}"]`)).toBeVisible()
    // The tabs: Inbox (with Needs you + To read), Agents, Search; no Board.
    await expect(page.getByTestId('tab-inbox')).toHaveClass(/on/)
    await expect(page.getByTestId('tab-inbox').locator('.v-badge')).toHaveText('2')
    await expect(page.getByTestId('tab-board')).toHaveCount(0)
    await expect(page.getByTestId('tab-agents')).toBeVisible()
    await expect(page.getByTestId('tab-search')).toBeVisible()
    // Answer on the phone: the card moves to Working.
    await page.getByTestId('inbox-requests').getByTestId('requests-send').click()
    await expect(sec('needs').locator(`[data-task="${s.needs}"]`)).toHaveCount(0)
    await expect(sec('work').locator(`[data-task="${s.needs}"]`)).toBeVisible()
  })
})
