// The Inbox (home, replacing the Board): one summary card per task in five fixed-width columns by status,
// and a card per open request in Needs you (no Requests section; a task there only for its requests has
// no card of its own). The board scrolls sideways; a card opens the task in a drawer from the right
// (#k=<task>) with its details, its requests answerable in place, and Got it for an unread report; a
// request card opens the drawer on that request (#k=<task>&r=<request>), answerable there. The badge and the tab title count Needs you and To read only; the project
// chips narrow every column; a phone snaps the columns and shows the drawer full screen; old Board links
// land here. INBOX_SHOTS=<dir> also saves screenshots (board and drawer, desktop light and dark, phone).
import { join } from 'node:path'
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
/** A task's request cards (in Needs you). */
const reqCard = (page: any, task: string) => page.locator(`[data-testid="inbox-request-card"][data-task="${task}"]`)
const drawer = (page: any) => page.getByTestId('inbox-drawer')
const shots = process.env.INBOX_SHOTS

test('tasks land in their columns; the badge and the title count Needs you and To read only', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()
  for (const [col, id] of [['read', s.read], ['work', s.work], ['wait', s.wait], ['done', s.done]] as const) {
    await expect(page.getByTestId('inbox-col-' + col).locator(`[data-testid="inbox-card"][data-task="${id}"]`)).toHaveCount(1)
    await expect(page.getByTestId('inbox-col-' + col).getByTestId('inbox-col-count')).toHaveText('1')
  }
  // Needs you: the question is a card of its own; its task, there only for it, has none.
  const needs = page.getByTestId('inbox-col-needs')
  await expect(needs.getByTestId('inbox-request-card')).toHaveCount(1)
  await expect(needs.getByTestId('inbox-card')).toHaveCount(0)
  await expect(needs.getByTestId('inbox-col-count')).toHaveText('1')
  await expect(page.getByTestId('inbox-requests')).toHaveCount(0)
  await expect(page.getByTestId('inbox-summary')).toHaveText('1 need you · 1 to read · 1 working · 1 waiting · 0 later · 1 done today')
  // The request card: kind, what is asked, agent and task, age; the recommendation one tap away.
  const q = reqCard(page, s.needs)
  await expect(q).toHaveAttribute('data-kind', 'question')
  await expect(q).toHaveAttribute('data-blocking', 'true')
  await expect(q.getByTestId('inbox-request-card-title')).toHaveText('Which store should the audit log use?')
  await expect(q).toContainText('api')
  await expect(q.getByTestId('inbox-request-card-task')).toHaveText('Store the audit log')
  await expect(q.getByTestId('inbox-request-accept')).toHaveText('SQLite')
  await expect(q.getByTestId('inbox-request-card-nb')).toHaveCount(0)
  // The cards are summaries: title, agent, one line, the steps, the age.
  // Two projects on the board: each card names its own.
  await expect(card(page, s.read)).toContainText('proj2')
  // No details on a card: they are in the drawer.
  await expect(page.getByTestId('inbox-board').getByTestId('inbox-report')).toHaveCount(0)
  await expect(page.getByTestId('inbox-board').getByTestId('step')).toHaveCount(0)
  // Compact cards: what is happening now, what a waiting one waits on.
  const work = card(page, s.work)
  await expect(work.getByTestId('inbox-now')).toHaveText('Comparing the v1 and v2 signature headers')
  await expect(work).toContainText('1/3')
  await expect(card(page, s.wait).getByTestId('inbox-now')).toHaveText('Waiting on CI run #8812')
  // Every card of a column is as tall as the next (one line of title, two of summary).
  const h = async (id: string) => (await card(page, id).boundingBox())!.height
  expect(Math.abs((await h(s.work)) - (await h(s.wait)))).toBeLessThan(2)

  // The drawer on the request: it first (its recommendation picked), Stopped / Holds up, then its task.
  await q.click()
  const d = drawer(page)
  await expect(d).toBeVisible()
  await expect(d).toHaveAttribute('data-request', (await q.getAttribute('data-request'))!)
  await expect(d.getByTestId('inbox-drawer-title')).toHaveText('Store the audit log')
  await expect(d.getByTestId('inbox-drawer-request').getByTestId('question-card')).toHaveAttribute('data-state', 'Draft')
  await expect(d.getByTestId('inbox-drawer-request').getByTestId('requests-send')).toBeVisible()
  await expect(d.getByTestId('inbox-stopped')).toContainText('the migration')
  await expect(d.getByTestId('inbox-stopped')).toContainText('the retention job')
  await expect(d.getByTestId('inbox-drawer-steps').getByTestId('step')).toHaveCount(2)
  await expect(d.getByTestId('inbox-drawer-messages')).toBeVisible()
  // The task's drawer (the URL without the request): the status, the reason, the request too.
  await page.keyboard.press('Escape')
  await page.goto(`${minbox.url}/#k=${s.needs}`)
  await expect(d.getByTestId('inbox-reason')).toHaveText('Needs: Which store should the audit log use?')
  await expect(d.getByTestId('inbox-drawer-requests').getByTestId('request')).toHaveCount(1)
  await expect(d.getByTestId('inbox-drawer-status').locator('[aria-pressed="true"]')).toHaveAttribute('data-status', 'needs_you')
  await page.keyboard.press('Escape')
  await q.click()
  // j: the next card (To read): its report.
  await page.keyboard.press('j')
  await expect(d).toHaveAttribute('data-task', s.read)
  await expect(d.getByTestId('inbox-report')).toContainText('Invoice PDFs embed Noto Sans JP')
  await page.keyboard.press('j')
  await expect(d).toHaveAttribute('data-task', s.work)
  await expect(d.getByTestId('inbox-drawer-steps').getByTestId('step')).toHaveCount(3)
  await expect(d.getByTestId('inbox-drawer-summary')).toHaveText('Comparing the v1 and v2 signature headers')
  await page.keyboard.press('ArrowDown')
  await expect(d.getByTestId('inbox-waitfor')).toHaveText('Waiting on CI run #8812')
  await page.keyboard.press('k')
  await expect(d).toHaveAttribute('data-task', s.work)
  await page.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  // Badges: amber 1 (needs you), blue 1 (to read); working, waiting and done never count.
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('1')
  await expect(page.getByTestId('inbox-badge-read')).toHaveText('1')
  await expect(page).toHaveTitle('(2) minbox')

  // A task set to needs you by hand, with no reason: it still shows, saying so (under the request cards).
  await api(minbox, 'PATCH', `/api/v3/tasks/${s.work}`, { status: 'needs_you' })
  await expect(page.getByTestId('inbox-col-needs').locator(`[data-task="${s.work}"]`)).toHaveCount(1)
  await expect(needs.locator('.kc').first()).toHaveAttribute('data-testid', 'inbox-request-card')
  await expect(needs.getByTestId('inbox-col-count')).toHaveText('2')
  await expect(card(page, s.work).getByTestId('inbox-now')).toHaveText('Comparing the v1 and v2 signature headers')
  await card(page, s.work).click()
  await expect(drawer(page).getByTestId('inbox-reason')).toHaveText('Needs: No reason given')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('2')
  await expect(page).toHaveTitle('(3) minbox')
})

test('a request card accepts its recommendation in one tap: it goes, its task moves to Working; Got it moves a report to Done (with Undo)', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await reqCard(page, s.needs).getByTestId('inbox-request-accept').click()
  await expect(reqCard(page, s.needs)).toHaveCount(0)
  await expect(page.getByTestId('inbox-col-work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
  await expect(page.getByTestId('inbox-empty-needs')).toBeVisible()
  await expect(page.getByTestId('inbox-badge-needs')).toHaveCount(0)
  // The agent got the recommended answer.
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/sessions/${s.a.id}/stream`)).messages.some((m: any) => m.author === 'user' && (m.answers ?? []).some((x: any) => x.selected?.includes('SQLite')))).toBe(true)
  // It stays in Working after a reload (the fake agent carried on; the server also knows the person answered last).
  await page.reload()
  await expect(page.getByTestId('inbox-col-work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)

  // Got it (in the drawer): the report is read, the card goes to Done; Undo brings it back.
  await card(page, s.read).click()
  await drawer(page).getByTestId('inbox-got-it').click()
  await expect(page.getByTestId('inbox-col-done').locator(`[data-task="${s.read}"]`)).toHaveCount(1)
  await expect(page.getByTestId('inbox-badge-read')).toHaveCount(0)
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === s.read)?.report_message ?? null).toBe(null)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByTestId('inbox-col-read').locator(`[data-task="${s.read}"]`)).toHaveCount(1)
  await expect(page.getByTestId('inbox-badge-read')).toHaveText('1')
  await drawer(page).getByTestId('inbox-got-it').click()
  await expect(page.getByTestId('inbox-col-done').locator(`[data-task="${s.read}"]`)).toHaveCount(1)
  await drawer(page).getByTestId('inbox-drawer-close').click()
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

test('the columns keep their width and the board scrolls sideways; the drawer opens, closes and lives in the URL', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.setViewportSize({ width: 900, height: 800 })
  await page.goto(minbox.url)
  const kb = page.getByTestId('inbox-board')
  await expect(card(page, s.done)).toHaveCount(1)
  // Five columns of 300px do not fit in 900px: the board scrolls sideways, the columns keep their width.
  for (const c of ['needs', 'read', 'work', 'wait', 'done']) expect(Math.round((await page.getByTestId('inbox-col-' + c).boundingBox())!.width)).toBe(300)
  const sw = await kb.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }))
  expect(sw.sw).toBeGreaterThan(sw.cw)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  await expect(card(page, s.done)).not.toBeInViewport()
  await kb.evaluate((el) => (el.scrollLeft = el.scrollWidth))
  await expect(card(page, s.done)).toBeInViewport()
  await kb.evaluate((el) => (el.scrollLeft = 0))

  // A click opens the drawer; the URL names the task; × closes it (and the URL forgets it).
  await card(page, s.work).click()
  const d = drawer(page)
  await expect(d).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`k=${s.work}`))
  // It slides in from the right edge, 420-480px wide.
  await expect.poll(async () => Math.round(((b) => b.x + b.width)((await d.boundingBox())!))).toBe(900)
  const box = (await d.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(420)
  expect(box.width).toBeLessThanOrEqual(480)
  await d.getByTestId('inbox-drawer-close').click()
  await expect(d).toHaveCount(0)
  await expect(page).not.toHaveURL(/k=/)
  // The card has the focus again: ↵ opens the drawer; Esc closes it.
  await expect(card(page, s.work)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(d).toHaveAttribute('data-task', s.work)
  await page.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  // A click beside it closes it too.
  await card(page, s.read).click()
  await expect(d).toHaveAttribute('data-task', s.read)
  await page.mouse.click(40, 400)
  await expect(d).toHaveCount(0)
  // A request card: the URL names the task and the request; a reload opens it there again; Esc gives the
  // focus back to the card.
  const rid = (await reqCard(page, s.needs).getAttribute('data-request'))!
  await reqCard(page, s.needs).click()
  await expect(d).toHaveAttribute('data-request', rid)
  await expect(page).toHaveURL(new RegExp(`r=${rid}.*k=${s.needs}|k=${s.needs}.*r=${rid}`))
  await page.reload()
  await expect(drawer(page)).toHaveAttribute('data-request', rid)
  await expect(drawer(page).getByTestId('inbox-drawer-request').getByTestId('request')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/[#&](k|r)=/)
  await reqCard(page, s.needs).click()
  await expect(d).toHaveAttribute('data-request', rid)
  await page.keyboard.press('Escape')
  await expect(reqCard(page, s.needs)).toBeFocused()
  // The browser's back closes it; forward and a reload open it again.
  await card(page, s.wait).click()
  await expect(d).toHaveAttribute('data-task', s.wait)
  await page.goBack()
  await expect(d).toHaveCount(0)
  await expect(page.getByTestId('inbox')).toBeVisible()
  await page.goForward()
  await expect(d).toHaveAttribute('data-task', s.wait)
  await page.reload()
  await expect(drawer(page)).toHaveAttribute('data-task', s.wait)
  await expect(drawer(page).getByTestId('inbox-waitfor')).toHaveText('Waiting on CI run #8812')
  // Closed after a reload (no board entry behind it): the URL forgets the task, the Inbox stays.
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/k=/)
  await expect(page.getByTestId('inbox')).toBeVisible()
  // Open task: the task view; the drawer is gone.
  await card(page, s.work).click()
  await drawer(page).getByTestId('inbox-open-task').click()
  await expect(page.getByTestId('task-title')).toHaveText('Webhook signatures v2')
  await expect(page).toHaveURL(new RegExp(`v=agent.*k=${s.work}`))
  await expect(drawer(page)).toHaveCount(0)
})

test('the drawer answers a request in place, renames the task and changes its status', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  if (shots) {
    await expect(card(page, s.done)).toBeVisible()
    await page.emulateMedia({ colorScheme: 'light' })
    await page.screenshot({ path: join(shots, 'board-desktop-light.png') })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: join(shots, 'board-desktop-dark.png') })
    await page.emulateMedia({ colorScheme: 'light' })
  }
  await reqCard(page, s.needs).click()
  const d = drawer(page)
  const rq = d.getByTestId('inbox-drawer-request')
  await expect(rq.getByTestId('question-card')).toHaveAttribute('data-state', 'Draft')
  await expect(d.getByTestId('inbox-drawer-messages')).toBeVisible()
  if (shots) {
    await page.waitForTimeout(400) // the drawer has slid in
    await page.screenshot({ path: join(shots, 'drawer-desktop-light.png') })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: join(shots, 'drawer-desktop-dark.png') })
    await page.emulateMedia({ colorScheme: 'light' })
  }
  await rq.getByText('Postgres', { exact: false }).first().click()
  await rq.getByTestId('requests-send').click()
  // Answered: the request card goes, the task's card shows in Working, the drawer stays on the task with
  // nothing left to answer.
  await expect(reqCard(page, s.needs)).toHaveCount(0)
  await expect(page.getByTestId('inbox-col-work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
  await expect(d).toHaveAttribute('data-task', s.needs)
  await expect(d.getByTestId('inbox-drawer-request')).toHaveCount(0)
  await expect(d.getByTestId('inbox-drawer-requests')).toHaveCount(0)
  await expect(d.getByTestId('inbox-drawer-status')).toBeVisible()
  await expect
    .poll(async () => (await api(minbox, 'GET', `/api/v3/sessions/${s.a.id}/stream`)).messages.some((m: any) => m.author === 'user' && (m.answers ?? []).some((x: any) => x.selected?.some((v: string) => v.startsWith('Postgres')))))
    .toBe(true)

  // Rename in place.
  await d.getByTestId('inbox-drawer-rename').click()
  await d.getByTestId('inbox-drawer-title-input').fill('Store the audit log in Postgres')
  await page.keyboard.press('Enter')
  await expect(d.getByTestId('inbox-drawer-title')).toHaveText('Store the audit log in Postgres')
  await expect(card(page, s.needs).getByTestId('inbox-card-title')).toHaveText('Store the audit log in Postgres')
  // The status control: Blocked moves the card to Waiting on others.
  await d.getByTestId('inbox-drawer-status').locator('[data-status="blocked"]').click()
  await expect(page.getByTestId('inbox-col-wait').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
  await expect(d.getByTestId('inbox-drawer-status').locator('[aria-pressed="true"]')).toHaveAttribute('data-status', 'blocked')
  // The task's menu is there too.
  await d.getByTestId('inbox-drawer-menu').click()
  await expect(page.getByTestId('inbox-drawer-task-menu').getByTestId('menu-done-task')).toHaveText('Mark done')
  await page.getByTestId('inbox-drawer-task-menu').getByTestId('menu-done-task').click()
  await expect(page.getByTestId('inbox-col-done').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('fixed-width columns snapping sideways; a tap opens the task full screen; tabs Inbox · Tasks · Agents (Search in the header)', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    await expect(page.getByTestId('inbox')).toBeVisible()
    const kb = page.getByTestId('inbox-board')
    // Every column is there, side by side, each narrower than the screen; the board scrolls and snaps.
    for (const [col, id] of [['needs', s.needs], ['read', s.read], ['work', s.work], ['wait', s.wait], ['done', s.done]] as const) {
      await expect(page.getByTestId('inbox-col-' + col).locator(`[data-testid="${col === 'needs' ? 'inbox-request-card' : 'inbox-card'}"][data-task="${id}"]`)).toHaveCount(1)
      await expect(page.getByTestId('inbox-col-' + col).getByTestId('inbox-col-count')).toHaveText('1')
    }
    const w = (await page.getByTestId('inbox-col-needs').boundingBox())!.width
    expect(w).toBeGreaterThan(280)
    expect(w).toBeLessThan(390)
    expect(await kb.evaluate((el) => getComputedStyle(el).scrollSnapType)).toContain('x')
    expect(await kb.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await expect(reqCard(page, s.needs)).toBeInViewport()
    await expect(card(page, s.done)).not.toBeInViewport()
    if (shots) {
      await page.emulateMedia({ colorScheme: 'light' })
      await page.screenshot({ path: join(shots, 'board-phone-light.png') })
    }
    // The tabs: Inbox (with Needs you + To read), Tasks, Agents; no Board, no Search (the header's button).
    await expect(page.getByTestId('tab-inbox')).toHaveClass(/on/)
    await expect(page.getByTestId('tab-inbox').locator('.v-badge')).toHaveText('2')
    await expect(page.getByTestId('tab-board')).toHaveCount(0)
    await expect(page.getByTestId('tab-agents')).toBeVisible()
    await expect(page.getByTestId('tab-tasks')).toBeVisible()
    await expect(page.getByTestId('tab-search')).toHaveCount(0)
    await expect(page.getByTestId('phone-search')).toBeVisible()
    // A tap opens the task full screen; answer there: the card moves to Working.
    await reqCard(page, s.needs).tap()
    const d = drawer(page)
    await expect(d).toBeVisible()
    await expect.poll(async () => Math.round((await d.boundingBox())!.x)).toBe(0)
    expect(Math.round((await d.boundingBox())!.width)).toBe(390)
    if (shots) {
      await page.waitForTimeout(400)
      await page.screenshot({ path: join(shots, 'drawer-phone-light.png') })
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.screenshot({ path: join(shots, 'drawer-phone-dark.png') })
      await page.emulateMedia({ colorScheme: 'light' })
    }
    await d.getByTestId('inbox-drawer-request').getByTestId('requests-send').tap()
    await expect(reqCard(page, s.needs)).toHaveCount(0)
    await expect(page.getByTestId('inbox-col-work').locator(`[data-task="${s.needs}"]`)).toHaveCount(1)
    await d.getByTestId('inbox-drawer-close').tap()
    await expect(d).toHaveCount(0)
    // The report: in its drawer.
    await card(page, s.read).tap()
    await expect(d.getByTestId('inbox-report')).toContainText('Invoice PDFs embed Noto Sans JP')
  })
})
