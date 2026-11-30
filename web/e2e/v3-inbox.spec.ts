// The Inbox (home, replacing the Board), as a mail app: a list of rows grouped by status on the left (a
// row per task, and a row per open request in Needs you; a task there only for its requests has no row of
// its own), the selected item on the right: the task view (its card, conversation, requests answerable in
// place, reply box) under a bar with where it is and why. The selection lives in the URL (#k=<task>, a
// request row &r=<request>). The badge and the tab title count Needs you and To read only; the project
// chips narrow every group; a phone shows the list and an item full screen; old Board links land here.
// INBOX_SHOTS=<dir> also saves screenshots (desktop light and dark, phone).
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { api, asAgent, board, startAgent, type Agent } from './v3'
import type { Minbox } from './fixtures'

const QUESTION = 'Two ways to store it.\n\n:::question\nWhich store should the audit log use?\nStopped: the migration\nHolds up: the retention job\n- [ ] SQLite — nothing new to run\n- [ ] Postgres — easier to query\nRecommended: SQLite\n:::'
const REPORT = '**Changed** Invoice PDFs embed Noto Sans JP.\n\n**Where** commit e71c0d2 on main\n\n**Check** Download INV-1187: the name prints in full.'

async function task(m: Minbox, a: Agent, fields: Record<string, unknown>): Promise<string> {
  return (await asAgent(m, a, 'POST', '/api/agent/tasks', fields)).task_id
}

/** One task per group (two projects: api in proj, web in proj2). */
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
/** A task's request rows (in Needs you). */
const reqCard = (page: any, task: string) => page.locator(`[data-testid="inbox-request-card"][data-task="${task}"]`)
const detail = (page: any) => page.getByTestId('inbox-detail')
const group = (page: any, col: string) => page.getByTestId('inbox-group-' + col)
const shots = process.env.INBOX_SHOTS

test('tasks land in their groups; the badge and the title count Needs you and To read only', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()
  for (const [col, id] of [['read', s.read], ['work', s.work], ['wait', s.wait], ['done', s.done]] as const) {
    await expect(group(page, col).locator(`[data-testid="inbox-card"][data-task="${id}"]`)).toHaveCount(1)
    await expect(group(page, col).getByTestId('inbox-group-count')).toHaveText('1')
  }
  // Needs you: the question is a row of its own; its task, there only for it, has none.
  const needs = group(page, 'needs')
  await expect(needs.getByTestId('inbox-request-card')).toHaveCount(1)
  await expect(needs.getByTestId('inbox-card')).toHaveCount(0)
  await expect(needs.getByTestId('inbox-group-count')).toHaveText('1')
  await expect(page.getByTestId('inbox-requests')).toHaveCount(0)
  await expect(page.getByTestId('inbox-summary')).toHaveText('1 need you · 1 to read · 1 working · 1 waiting · 0 later · 1 done today')
  // The request row: kind, what is asked, agent and task, age; the recommendation one tap away.
  const q = reqCard(page, s.needs)
  await expect(q).toHaveAttribute('data-kind', 'question')
  await expect(q).toHaveAttribute('data-blocking', 'true')
  await expect(q.getByTestId('inbox-request-card-title')).toHaveText('Which store should the audit log use?')
  await expect(q).toContainText('api')
  await expect(q.getByTestId('inbox-request-card-task')).toHaveText('Store the audit log')
  await expect(q.getByTestId('inbox-request-accept')).toHaveText('SQLite')
  await expect(q.getByTestId('inbox-request-card-nb')).toHaveCount(0)
  // Two projects in the list: each row names its own.
  await expect(card(page, s.read)).toContainText('proj2')
  // No details in a row: they are in the detail.
  await expect(page.getByTestId('inbox-list').getByTestId('step')).toHaveCount(0)
  // Compact rows: what is happening now, what a waiting one waits on, the steps.
  const work = card(page, s.work)
  await expect(work.getByTestId('inbox-now')).toHaveText('Comparing the v1 and v2 signature headers')
  await expect(work).toContainText('1/3')
  await expect(card(page, s.wait).getByTestId('inbox-now')).toHaveText('Waiting on CI run #8812')
  // Every row is as tall as the next (one line of title, one of where it stands).
  const h = async (id: string) => (await card(page, id).boundingBox())!.height
  expect(Math.abs((await h(s.work)) - (await h(s.wait)))).toBeLessThan(2)

  // The request selected: the task on the right with the question answerable, Stopped / Holds up above.
  await q.click()
  const d = detail(page)
  await expect(d).toHaveAttribute('data-request', (await q.getAttribute('data-request'))!)
  await expect(d.getByTestId('task-title')).toHaveText('Store the audit log')
  await expect(d.getByTestId('question-card').first()).toHaveAttribute('data-state', 'Open')
  await expect(d.getByTestId('inbox-stopped')).toContainText('the migration')
  await expect(d.getByTestId('inbox-stopped')).toContainText('the retention job')
  await expect(d.getByTestId('task-checklist').getByTestId('step')).toHaveCount(2)
  await expect(d.getByTestId('task-composer')).toBeVisible()
  // The task itself (the URL without the request): its status, the reason.
  await page.goto(`${minbox.url}/#k=${s.needs}`)
  await expect(d.getByTestId('inbox-reason')).toHaveText('Needs: Which store should the audit log use?')
  await expect(d.getByTestId('task-status')).toHaveValue('needs_you')
  await q.click()
  // j: the next row (To read): its report, in the conversation.
  await page.keyboard.press('j')
  await expect(d).toHaveAttribute('data-task', s.read)
  await expect(d.getByTestId('task-column')).toContainText('Invoice PDFs embed Noto Sans JP')
  // Seeing it reads it.
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === s.read)?.report_message ?? null).toBe(null)
  await page.keyboard.press('j')
  await expect(d).toHaveAttribute('data-task', s.work)
  await expect(d.getByTestId('task-checklist').getByTestId('step')).toHaveCount(3)
  await expect(d.getByTestId('column-subtitle')).toHaveText('Comparing the v1 and v2 signature headers')
  await page.keyboard.press('j')
  await expect(d.getByTestId('inbox-waitfor')).toHaveText('Waiting on CI run #8812')
  await page.keyboard.press('k')
  await expect(d).toHaveAttribute('data-task', s.work)
  // Badges: amber 1 (needs you); the report was read by seeing it.
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('1')
  await expect(page.getByTestId('inbox-badge-read')).toHaveCount(0)
  await expect(page).toHaveTitle('(1) minbox')

  // A task set to needs you by hand, with no reason: it still shows, saying so (under the request rows).
  await api(minbox, 'PATCH', `/api/v3/tasks/${s.wait}`, { status: 'needs_you' })
  await expect(group(page, 'needs').locator(`[data-task="${s.wait}"]`)).toHaveCount(1)
  await expect(needs.locator('.ib-row').first()).toHaveAttribute('data-testid', 'inbox-request-card')
  await expect(needs.getByTestId('inbox-group-count')).toHaveText('2')
  await card(page, s.wait).click()
  await expect(detail(page).getByTestId('inbox-reason')).toHaveText('Needs: No reason given')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('2')
  await expect(page).toHaveTitle('(2) minbox')
})

test('a request row accepts its recommendation in one tap: it goes, its task moves to Working; seeing a report reads it (it keeps its place until the next visit)', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await reqCard(page, s.needs).getByTestId('inbox-request-accept').click()
  await expect(reqCard(page, s.needs)).toHaveCount(0)
  await expect(group(page, 'work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
  await expect(page.getByTestId('inbox-empty-needs')).toBeVisible()
  await expect(page.getByTestId('inbox-badge-needs')).toHaveCount(0)
  // The agent got the recommended answer.
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/sessions/${s.a.id}/stream`)).messages.some((m: any) => m.author === 'user' && (m.answers ?? []).some((x: any) => x.selected?.includes('SQLite')))).toBe(true)
  // It stays in Working after a reload (the fake agent carried on; the server also knows the person answered last).
  await page.reload()
  await expect(group(page, 'work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)

  // The report selected: read (not bold, the counts drop); it keeps its place in To read while the Inbox
  // is open (as a mail app's list), so k finds it again; next time it is in Done.
  await card(page, s.read).click()
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === s.read)?.report_message ?? null).toBe(null)
  await expect(page.getByTestId('inbox-badge-read')).toHaveCount(0)
  await expect(group(page, 'read').getByTestId('inbox-group-count')).toHaveText('0')
  await card(page, s.work).click()
  await expect(group(page, 'read').locator(`[data-task="${s.read}"]`)).toHaveCount(1)
  await expect(card(page, s.read)).not.toHaveClass(/unread/)
  // (the answered task heads Working, just under To read)
  await card(page, s.needs).click()
  await page.keyboard.press('k')
  await expect(detail(page)).toHaveAttribute('data-task', s.read)
  await page.reload()
  await expect(group(page, 'done').locator(`[data-task="${s.read}"]`)).toHaveCount(1)

  // The agent supersedes on its own: a needs-you row leaves when the task is finished; the footer says why.
  const other = await task(minbox, s.a, { title: 'Pick a color' })
  await asAgent(minbox, s.a, 'POST', '/api/agent/messages', { task_id: other, task_status: 'needs_you', body: ':::question\nWhich color?\n- [ ] Red\n- [ ] Blue\n:::' })
  await expect(group(page, 'needs').locator(`[data-task="${other}"]`)).toHaveCount(1)
  await asAgent(minbox, s.a, 'PATCH', `/api/agent/tasks/${other}`, { status: 'done' })
  await expect(group(page, 'needs').locator(`[data-task="${other}"]`)).toHaveCount(0)
  await page.getByTestId('inbox-cleared-toggle').click()
  await expect(page.getByTestId('inbox-cleared-item').first()).toContainText('Task finished without your answer')
  await expect(page.getByTestId('inbox-cleared-item').first()).toContainText('Which color?')
})

test('the project chips narrow every group', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await expect(reqCard(page, s.needs)).toHaveCount(1)
  const chips = page.getByTestId('inbox-project-chips')
  await chips.locator(`[data-project="${s.w.project_id}"]`).click()
  await expect(page.getByTestId('inbox-card')).toHaveCount(2)
  await expect(page.getByTestId('inbox-request-card')).toHaveCount(0)
  await expect(card(page, s.read)).toHaveCount(1)
  await expect(card(page, s.wait)).toHaveCount(1)
  await expect(page.getByTestId('inbox-summary')).toHaveText('0 need you · 1 to read · 0 working · 1 waiting · 0 later · 0 done today')
  await expect(page.getByTestId('inbox-empty-needs')).toContainText('Nothing needs you in')
  // The badge still counts every project.
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('1')
  await chips.locator('[data-project=""]').click()
  await expect(page.getByTestId('inbox-card')).toHaveCount(4)
  await expect(page.getByTestId('inbox-request-card')).toHaveCount(1)
})

test('old Board links open the Inbox', async ({ page, minbox }) => {
  await page.goto(minbox.url + '/#v=board')
  await expect(page.getByTestId('inbox')).toBeVisible()
  await expect(page).not.toHaveURL(/v=board/)
  await expect(page.getByTestId('nav-inbox')).toHaveClass(/sel/)
  await expect(page.getByTestId('nav-board')).toHaveCount(0)
})

test('a narrow window: the list keeps its width beside the detail; the selection lives in the URL; the list is resizable', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.setViewportSize({ width: 900, height: 800 })
  await page.goto(minbox.url)
  const list = page.getByTestId('inbox-list')
  await expect(card(page, s.done)).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  // A click selects: the URL names the task; the detail is beside the list.
  await card(page, s.work).click()
  const d = detail(page)
  await expect(page).toHaveURL(new RegExp(`k=${s.work}`))
  const lb = (await list.boundingBox())!
  const db = (await d.boundingBox())!
  expect(db.x).toBeGreaterThanOrEqual(lb.x + lb.width - 1)
  expect(Math.round(db.x + db.width)).toBe(900)
  // ↵ on a row selects it and puts the keys in its reply box.
  await card(page, s.read).focus()
  await page.keyboard.press('Enter')
  await expect(d).toHaveAttribute('data-task', s.read)
  await expect(d.locator('textarea[data-composer]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(card(page, s.read)).toBeFocused()
  // A request row: the URL names the task and the request; a reload selects it again.
  const rid = (await reqCard(page, s.needs).getAttribute('data-request'))!
  await reqCard(page, s.needs).click()
  await expect(d).toHaveAttribute('data-request', rid)
  await expect(page).toHaveURL(new RegExp(`r=${rid}.*k=${s.needs}|k=${s.needs}.*r=${rid}`))
  await page.reload()
  await expect(detail(page)).toHaveAttribute('data-request', rid)
  await expect(detail(page).getByTestId('question-card').first()).toBeVisible()
  // The browser's back: the selection before; forward again.
  await card(page, s.wait).click()
  await expect(d).toHaveAttribute('data-task', s.wait)
  await page.goBack()
  await expect(d).toHaveAttribute('data-request', rid)
  await page.goForward()
  await expect(d).toHaveAttribute('data-task', s.wait)
  await expect(detail(page).getByTestId('inbox-waitfor')).toHaveText('Waiting on CI run #8812')
  // The edge between the list and the detail drags (kept for next time).
  const rz = page.getByTestId('inbox-resizer')
  const rb = (await rz.boundingBox())!
  const w0 = (await list.boundingBox())!.width
  await page.mouse.move(rb.x + rb.width / 2, rb.y + 200)
  await page.mouse.down()
  await page.mouse.move(rb.x + rb.width / 2 + 60, rb.y + 200, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await list.boundingBox())!.width - w0)).toBeGreaterThan(40)
  // Open task: the task in its agent's page.
  await card(page, s.work).click()
  await detail(page).getByTestId('inbox-open-task').click()
  await expect(page.getByTestId('task-title')).toHaveText('Webhook signatures v2')
  await expect(page).toHaveURL(new RegExp(`v=agent.*k=${s.work}`))
  await expect(detail(page)).toHaveCount(0)
})

test('the detail answers a request in place, renames the task and changes its status', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  if (shots) {
    await expect(card(page, s.done)).toBeVisible()
    await page.emulateMedia({ colorScheme: 'light' })
    await page.screenshot({ path: join(shots, 'inbox-desktop-light.png') })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: join(shots, 'inbox-desktop-dark.png') })
    await page.emulateMedia({ colorScheme: 'light' })
  }
  await reqCard(page, s.needs).click()
  const d = detail(page)
  const qc = d.getByTestId('question-card').first()
  // Nothing is picked for the person: the recommended choice is only marked.
  await expect(qc).toHaveAttribute('data-state', 'Open')
  await expect(qc.locator('[data-testid="choice"][aria-checked="true"]')).toHaveCount(0)
  await expect(d.getByTestId('requests-send')).toHaveCount(0)
  await qc.getByText('Postgres', { exact: false }).first().click()
  await d.getByTestId('requests-send').first().click()
  // Answered: the request row goes, the task's row shows in Working, the detail stays on the task.
  await expect(reqCard(page, s.needs)).toHaveCount(0)
  await expect(group(page, 'work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
  await expect(d).toHaveAttribute('data-task', s.needs)
  await expect(d).not.toHaveAttribute('data-request', /.+/)
  await expect
    .poll(async () => (await api(minbox, 'GET', `/api/v3/sessions/${s.a.id}/stream`)).messages.some((m: any) => m.author === 'user' && (m.answers ?? []).some((x: any) => x.selected?.some((v: string) => v.startsWith('Postgres')))))
    .toBe(true)

  // Rename in place (F2 too).
  await page.locator('body').click({ position: { x: 700, y: 5 } })
  await page.keyboard.press('F2')
  await d.getByTestId('task-title-input').fill('Store the audit log in Postgres')
  await page.keyboard.press('Enter')
  await expect(d.getByTestId('task-title')).toHaveText('Store the audit log in Postgres')
  await expect(card(page, s.needs).getByTestId('inbox-card-title')).toHaveText('Store the audit log in Postgres')
  // The status control: Blocked moves the row to Waiting on others; it stays selected there.
  await d.getByTestId('task-status').selectOption('blocked')
  await expect(group(page, 'wait').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
  await expect(card(page, s.needs)).toHaveAttribute('aria-current', 'true')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('one column: the list, a tap opens the item full screen with Back; tabs Inbox · Tasks · Agents (Search in the header)', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    await expect(page.getByTestId('inbox')).toBeVisible()
    for (const [col, id] of [['needs', s.needs], ['read', s.read], ['work', s.work], ['wait', s.wait], ['done', s.done]] as const) {
      await expect(group(page, col).locator(`[data-testid="${col === 'needs' ? 'inbox-request-card' : 'inbox-card'}"][data-task="${id}"]`)).toHaveCount(1)
      await expect(group(page, col).getByTestId('inbox-group-count')).toHaveText('1')
    }
    // Rows span the screen; nothing scrolls sideways.
    expect(Math.round((await reqCard(page, s.needs).boundingBox())!.width)).toBe(390)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    if (shots) {
      await page.emulateMedia({ colorScheme: 'light' })
      await page.screenshot({ path: join(shots, 'inbox-phone-light.png') })
    }
    // The tabs: Inbox (with Needs you + To read), Agents, Chief; no Board, no Tasks, no Search (the header's button).
    await expect(page.getByTestId('tab-inbox')).toHaveClass(/on/)
    await expect(page.getByTestId('tab-inbox').locator('.v-badge')).toHaveText('2')
    await expect(page.getByTestId('tab-board')).toHaveCount(0)
    await expect(page.getByTestId('tab-agents')).toBeVisible()
    await expect(page.getByTestId('tab-tasks')).toHaveCount(0)
    await expect(page.getByTestId('tab-search')).toHaveCount(0)
    await expect(page.getByTestId('phone-search')).toBeVisible()
    // A tap opens the item full screen; answer there: the row moves to Working.
    await reqCard(page, s.needs).tap()
    const d = detail(page)
    await expect(d).toBeVisible()
    await expect.poll(async () => Math.round((await d.boundingBox())!.x)).toBe(0)
    expect(Math.round((await d.boundingBox())!.width)).toBe(390)
    if (shots) {
      await page.screenshot({ path: join(shots, 'detail-phone-light.png') })
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.screenshot({ path: join(shots, 'detail-phone-dark.png') })
      await page.emulateMedia({ colorScheme: 'light' })
    }
    await d.getByTestId('question-card').first().getByTestId('choice').filter({ hasText: 'SQLite' }).tap()
    await d.getByTestId('requests-send').first().tap()
    await expect(reqCard(page, s.needs)).toHaveCount(0)
    await expect(group(page, 'work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
    await d.getByTestId('inbox-detail-back').tap()
    await expect(d).toHaveCount(0)
    // The report: in its conversation.
    await card(page, s.read).tap()
    await expect(d.getByTestId('task-column')).toContainText('Invoice PDFs embed Noto Sans JP')
  })
})
