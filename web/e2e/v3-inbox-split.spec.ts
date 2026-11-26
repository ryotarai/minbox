// The Inbox as a mail app: the list on the left (rows grouped by status), the selected item on the right
// (the task view: its conversation, its requests answerable in place, the reply box). The selection is
// in the URL (#k=<task>, a request row &r=<request>), so a reload and a ref link keep it; j / k step
// through the rows across groups (folded ones skipped), not while typing; o puts the keys in the reply
// box and Esc there gives them back to the list. A phone shows the list, then the item full screen with
// a back button.
// INBOX_SPLIT_SHOTS=<dir> saves inbox-split.png (desktop, dark, a question selected) and inbox-split-phone.png.
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { asAgent, board, startAgent, type Agent } from './v3'
import type { Minbox } from './fixtures'

const QUESTION = 'Two ways to store it.\n\n:::question\nWhich store should the audit log use?\nStopped: the migration\n- [ ] SQLite — nothing new to run\n- [ ] Postgres — easier to query\nRecommended: SQLite\n:::'

async function task(m: Minbox, a: Agent, fields: Record<string, unknown>): Promise<string> {
  return (await asAgent(m, a, 'POST', '/api/agent/tasks', fields)).task_id
}

/** A question (Needs you), a report (To read), a working, a waiting and a done task. */
async function seed(m: Minbox) {
  const a = await startAgent(m, 'api')
  const needs = await task(m, a, { title: 'Store the audit log' })
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: needs, task_status: 'needs_you', body: QUESTION })
  const read = await task(m, a, { title: 'Invoice PDFs print Japanese' })
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: read, task_status: 'done', body: '**Changed** Invoice PDFs embed Noto Sans JP.' })
  const work = await task(m, a, { title: 'Webhook signatures v2', summary: 'Comparing the v1 and v2 signature headers' })
  const wait = await task(m, a, { title: 'Fix the flaky invoice test', status: 'blocked', reason: 'CI run #8812' })
  const done = await task(m, a, { title: 'Draft autosave', status: 'done' })
  let req = ''
  await expect.poll(async () => (req = (await board(m)).requests?.find((r: any) => r.task_id === needs && r.status === 'open')?.id ?? '')).not.toBe('')
  return { a, needs, read, work, wait, done, req }
}

const row = (page: any, id: string) => page.locator(`[data-testid="inbox-card"][data-task="${id}"]`)
const detail = (page: any) => page.getByTestId('inbox-detail')
const shots = process.env.INBOX_SPLIT_SHOTS

test('the list and the selected item side by side; a click selects (in the URL); j / k step across groups, skip folded ones, not while typing', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  const list = page.getByTestId('inbox-list')
  await expect(list).toBeVisible()
  // Nothing selected yet: the pane says so, beside the list.
  await expect(page.getByTestId('inbox-detail-empty')).toBeVisible()
  const lb = (await list.boundingBox())!
  const eb = (await page.getByTestId('inbox-detail-empty').boundingBox())!
  expect(eb.x).toBeGreaterThanOrEqual(lb.x + lb.width - 1)
  expect(lb.width).toBeGreaterThanOrEqual(380)
  expect(lb.width).toBeLessThanOrEqual(420)
  // The groups in order, each with its count.
  const groups = await page.locator('[data-testid^="inbox-group-"][aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(groups).toEqual(['inbox-group-needs', 'inbox-group-read', 'inbox-group-work', 'inbox-group-wait', 'inbox-group-later', 'inbox-group-done'])
  await expect(page.getByTestId('inbox-group-needs').getByTestId('inbox-group-count')).toHaveText('1')
  await expect(page.getByTestId('inbox-summary')).toHaveText('1 need you · 1 to read · 1 working · 1 waiting · 0 later · 1 done today')
  // A row: the unread report is bold; the working one says where it stands.
  await expect(row(page, s.read)).toHaveClass(/unread/)
  await expect(row(page, s.work).getByTestId('inbox-now')).toHaveText('Comparing the v1 and v2 signature headers')

  // A click: the task on the right (its conversation and reply box), the URL names it.
  await row(page, s.work).click()
  await expect(detail(page)).toHaveAttribute('data-task', s.work)
  await expect(detail(page).getByTestId('task-column')).toBeVisible()
  await expect(detail(page).getByTestId('task-composer')).toBeVisible()
  await expect(row(page, s.work)).toHaveAttribute('aria-current', 'true')
  await expect.poll(() => page.evaluate(() => location.hash)).toContain(`k=${s.work}`)
  const db = (await detail(page).boundingBox())!
  expect(db.x).toBeGreaterThanOrEqual(lb.x + lb.width - 1)

  // k: back across the group boundary to the report (To read), then the question (Needs you).
  await page.keyboard.press('k')
  await expect(detail(page)).toHaveAttribute('data-task', s.read)
  await page.keyboard.press('k')
  await expect(detail(page)).toHaveAttribute('data-request', s.req)
  await expect.poll(() => page.evaluate(() => location.hash)).toContain(`r=${s.req}`)
  // The question is answerable right there, Chief's and the agent's context above it.
  await expect(detail(page).getByTestId('question-card').first()).toBeVisible()
  await expect(detail(page).getByTestId('inbox-stopped')).toContainText('the migration')
  // j, j: down to Working, then Waiting.
  await page.keyboard.press('j')
  await page.keyboard.press('j')
  await expect(detail(page)).toHaveAttribute('data-task', s.work)
  await page.keyboard.press('j')
  await expect(detail(page)).toHaveAttribute('data-task', s.wait)
  await expect(detail(page).getByTestId('inbox-waitfor')).toHaveText('Waiting on CI run #8812')
  // A folded group is skipped: fold Working, then k from Waiting lands in To read or above.
  await page.getByTestId('inbox-group-work').getByTestId('inbox-group-toggle').click()
  await expect(row(page, s.work)).toHaveCount(0)
  await page.keyboard.press('k')
  await expect(detail(page)).not.toHaveAttribute('data-task', s.work)
  await expect(detail(page)).not.toHaveAttribute('data-task', s.wait)
  await page.getByTestId('inbox-group-work').getByTestId('inbox-group-toggle').click()
  await row(page, s.wait).click()

  // Typing in the reply box: j is a letter, nothing moves; Esc gives the keys back to the list.
  await page.keyboard.press('o')
  const box = detail(page).locator('textarea[data-composer]')
  await expect(box).toBeFocused()
  await page.keyboard.type('jk')
  await expect(box).toHaveValue('jk')
  await expect(detail(page)).toHaveAttribute('data-task', s.wait)
  await page.keyboard.press('Escape')
  await expect(box).not.toBeFocused()
  await expect(row(page, s.wait)).toBeFocused()
  await page.keyboard.press('j')
  await expect(detail(page)).toHaveAttribute('data-task', s.done)
  await expect(row(page, s.done)).toBeInViewport()

  // A reload keeps the selection.
  await page.reload()
  await expect(detail(page)).toHaveAttribute('data-task', s.done)
  await expect(row(page, s.done)).toHaveAttribute('aria-current', 'true')
  // Back: the selection before.
  await row(page, s.wait).click()
  await expect(detail(page)).toHaveAttribute('data-task', s.wait)
  await page.goBack()
  await expect(detail(page)).toHaveAttribute('data-task', s.done)
})

test('a request link opens its item in the split; the help lists the keys', async ({ page, minbox }) => {
  const s = await seed(minbox)
  // A request's link (#r=…, as a message's ref link): its row selected, the request on the right.
  await page.goto(`${minbox.url}/#r=${s.req}`)
  await expect(detail(page)).toHaveAttribute('data-request', s.req)
  await expect(detail(page)).toHaveAttribute('data-task', s.needs)
  await expect(page.locator(`[data-testid="inbox-request-card"][data-request="${s.req}"]`)).toHaveAttribute('aria-current', 'true')
  await expect(page.getByTestId('inbox-list')).toBeVisible()
  if (shots) {
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shots, 'inbox-split.png') })
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
  }
  // Answered there: the request row goes, the selection stays on its task.
  await detail(page).getByTestId('question-card').first().getByText('Postgres').click()
  await detail(page).getByTestId('requests-send').first().click()
  await expect(page.locator(`[data-testid="inbox-request-card"][data-request="${s.req}"]`)).toHaveCount(0)
  await expect(detail(page)).toHaveAttribute('data-task', s.needs)
  await expect(detail(page)).not.toHaveAttribute('data-request', /.+/)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('the list, a tap opens the item full screen, back returns to the list', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    await expect(page.getByTestId('inbox-list')).toBeVisible()
    await expect(page.getByTestId('inbox-detail')).toHaveCount(0)
    await expect(page.getByTestId('phone-tabs')).toBeVisible()
    if (shots) {
      await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
      await page.waitForTimeout(300)
      await page.screenshot({ path: join(shots, 'inbox-split-phone.png') })
      await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
    }
    await row(page, s.work).tap()
    await expect(detail(page)).toHaveAttribute('data-task', s.work)
    const b = (await detail(page).boundingBox())!
    expect(b.width).toBeGreaterThanOrEqual(389)
    await expect(detail(page).getByTestId('task-composer')).toBeVisible()
    await detail(page).getByTestId('inbox-detail-back').tap()
    await expect(page.getByTestId('inbox-detail')).toHaveCount(0)
    await expect(page.getByTestId('inbox-list')).toBeVisible()
    await expect(page.getByTestId('phone-tabs')).toBeVisible()
    await expect.poll(() => page.evaluate(() => location.hash)).not.toContain('k=')
  })
})
