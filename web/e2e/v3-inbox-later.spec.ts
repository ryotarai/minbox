// The Inbox's Later (as in a mail app): the person sets a task card or a request card aside, from the card
// (its button, ⇧L) or the drawer (Later, ⇧L, or Later until…); it moves to the LATER column (before Done)
// with when it was set aside, and leaves the counts, the badges and the tab title. Move back returns it at
// once; a new agent message on its task brings it back by itself; it is kept on the server (a reload keeps
// it). LATER_SHOTS=<dir> also saves screenshots of the board with a Later column (desktop light and dark,
// phone).
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { api, asAgent, board, startAgent, type Agent } from './v3'
import type { Minbox } from './fixtures'

const QUESTION = 'Two ways to store it.\n\n:::question\nWhich store should the audit log use?\n- [ ] SQLite — nothing new to run\n- [ ] Postgres — easier to query\nRecommended: SQLite\n:::'
const REPORT = '**Changed** Invoice PDFs embed Noto Sans JP.\n\n**Where** commit e71c0d2 on main'

async function task(m: Minbox, a: Agent, fields: Record<string, unknown>): Promise<string> {
  return (await asAgent(m, a, 'POST', '/api/agent/tasks', fields)).task_id
}

async function seed(m: Minbox) {
  const a = await startAgent(m, 'api')
  const needs = await task(m, a, { title: 'Store the audit log' })
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: needs, task_status: 'needs_you', body: QUESTION })
  const hand = await task(m, a, { title: 'Rotate the signing key', status: 'needs_you', reason: 'Approve the new key in the vault' })
  const read = await task(m, a, { title: 'Invoice PDFs print Japanese' })
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: read, task_status: 'done', body: REPORT })
  const work = await task(m, a, { title: 'Webhook signatures v2', summary: 'Comparing the v1 and v2 signature headers' })
  return { a, needs, hand, read, work }
}

const card = (page: any, id: string) => page.locator(`[data-testid="inbox-card"][data-task="${id}"]`)
const reqCard = (page: any, task: string) => page.locator(`[data-testid="inbox-request-card"][data-task="${task}"]`)
const col = (page: any, c: string) => page.getByTestId('inbox-col-' + c)
const count = (page: any, c: string) => col(page, c).getByTestId('inbox-col-count')
const shots = process.env.LATER_SHOTS

test('Later from a card and from the drawer: the Later column, the counts and badges; Move back; back on a new agent message; kept over a reload', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await expect(col(page, 'later')).toBeVisible()
  // The Later column sits after Waiting on others, before Done.
  const order = await page.getByTestId('inbox-board').locator('.kcol').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(order).toEqual(['inbox-col-needs', 'inbox-col-read', 'inbox-col-work', 'inbox-col-wait', 'inbox-col-later', 'inbox-col-done'])
  await expect(count(page, 'needs')).toHaveText('2')
  await expect(count(page, 'later')).toHaveText('0')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('2')
  await expect(page.getByTestId('inbox-badge-read')).toHaveText('1')
  await expect(page).toHaveTitle('(3) minbox')

  // From the card: its Later button (shown on hover) — the task card moves to Later.
  await card(page, s.hand).hover()
  await card(page, s.hand).getByTestId('inbox-later').click()
  await expect(col(page, 'later').locator(`[data-testid="inbox-card"][data-task="${s.hand}"]`)).toHaveCount(1)
  await expect(card(page, s.hand)).toHaveAttribute('data-col', 'later')
  await expect(card(page, s.hand).getByTestId('inbox-later-since')).toHaveText(/^Later · (just now|\d+s ago)$/)
  await expect(count(page, 'needs')).toHaveText('1')
  await expect(count(page, 'later')).toHaveText('1')
  await expect(page.getByTestId('later-count')).toHaveText('1 later')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('1')
  await expect(page).toHaveTitle('(2) minbox')

  // From a request card's key (⇧L on the focused card): the question goes to Later; its task gets no card
  // in Needs you either.
  await reqCard(page, s.needs).focus()
  await page.keyboard.press('Shift+L')
  await expect(reqCard(page, s.needs)).toHaveAttribute('data-col', 'later')
  await expect(col(page, 'needs').locator(`[data-task="${s.needs}"]`)).toHaveCount(0)
  await expect(page.getByTestId('inbox-empty-needs')).toBeVisible()
  await expect(page.getByTestId('inbox-badge-needs')).toHaveCount(0)
  await expect(count(page, 'later')).toHaveText('2')

  // From the drawer: the report in To read, with the button; then ⇧L moves it back.
  await card(page, s.read).click()
  const d = page.getByTestId('inbox-drawer')
  await expect(d).toHaveAttribute('data-task', s.read)
  await d.getByTestId('inbox-drawer-later').click()
  await expect(card(page, s.read)).toHaveAttribute('data-col', 'later')
  await expect(d.getByTestId('inbox-drawer-later-note')).toContainText('In Later since')
  await expect(d.getByTestId('inbox-drawer-move-back')).toBeVisible()
  await expect(page.getByTestId('inbox-badge-read')).toHaveCount(0)
  await expect(page).toHaveTitle('minbox')
  await page.keyboard.press('Shift+L')
  await expect(card(page, s.read)).toHaveAttribute('data-col', 'read')
  await expect(d.getByTestId('inbox-drawer-later')).toBeVisible()
  await expect(page.getByTestId('inbox-badge-read')).toHaveText('1')
  // ⇧L in the drawer sets it aside again; Later until… names a time (the card says until when).
  await page.keyboard.press('Shift+L')
  await expect(card(page, s.read)).toHaveAttribute('data-col', 'later')
  await d.getByTestId('inbox-drawer-move-back').click()
  await expect(card(page, s.read)).toHaveAttribute('data-col', 'read')
  await d.getByTestId('inbox-drawer-later-menu').click()
  await page.getByTestId('inbox-later-until-tomorrow').click()
  await expect(card(page, s.read)).toHaveAttribute('data-col', 'later')
  await expect(card(page, s.read).getByTestId('inbox-later-since')).toContainText('until')
  await page.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  await expect(count(page, 'later')).toHaveText('3')

  // The server keeps it.
  const b = await board(minbox)
  expect(b.tasks.find((t: any) => t.id === s.hand).later_at).toBeTruthy()
  expect(b.tasks.find((t: any) => t.id === s.read).later_until).toBeTruthy()
  expect(b.requests.find((r: any) => r.task_id === s.needs).later_at).toBeTruthy()
  expect(b.agents[s.a.id].needs_you).toBe(0) // one task in Later, the other needs you only for its request, in Later too

  if (shots) {
    await page.addStyleTag({ content: '[data-testid="notice"] { display: none !important }' })
    await page.waitForTimeout(2000) // the cards' arrival glow
    await page.emulateMedia({ colorScheme: 'light' })
    await page.getByTestId('inbox-board').evaluate((el) => (el.scrollLeft = el.scrollWidth))
    await page.screenshot({ path: join(shots, 'later-desktop-light.png') })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: join(shots, 'later-desktop-dark.png') })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.getByTestId('inbox-board').evaluate((el) => (el.scrollLeft = 0))
  }

  // A reload: still in Later.
  await page.reload()
  await expect(count(page, 'later')).toHaveText('3')
  await expect(card(page, s.hand)).toHaveAttribute('data-col', 'later')
  await expect(reqCard(page, s.needs)).toHaveAttribute('data-col', 'later')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveCount(0)

  // Move back from the card: at once in its column.
  await card(page, s.hand).getByTestId('inbox-move-back').click()
  await expect(card(page, s.hand)).toHaveAttribute('data-col', 'needs')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('1')
  await expect(count(page, 'later')).toHaveText('2')

  // Something new on a task: the agent writes about it (the fake claude's token) — its question comes back.
  await asAgent(minbox, s.a, 'POST', '/api/agent/messages', { task_id: s.needs, task_status: 'needs_you', body: 'The migration waits on this one.' })
  await expect(reqCard(page, s.needs)).toHaveAttribute('data-col', 'needs')
  await expect(page.getByTestId('inbox-badge-needs')).toHaveText('2')
  await expect(count(page, 'later')).toHaveText('1')
  // And a status change brings the report's task back too (the agent reopens it).
  await asAgent(minbox, s.a, 'PATCH', `/api/agent/tasks/${s.read}`, { status: 'working' })
  await expect(card(page, s.read)).toHaveAttribute('data-col', 'work')
  await expect(count(page, 'later')).toHaveText('0')
  expect((await board(minbox)).tasks.find((t: any) => t.id === s.read).later_at).toBeFalsy()
})

test('Later from a card has Undo; the agent API never shows it', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await card(page, s.work).focus()
  await page.keyboard.press('Shift+L')
  await expect(card(page, s.work)).toHaveAttribute('data-col', 'later')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(card(page, s.work)).toHaveAttribute('data-col', 'work')
  await expect.poll(async () => (await board(minbox)).tasks.find((t: any) => t.id === s.work).later_at ?? null).toBe(null)
  // The agent's own view of its tasks never mentions Later (an agent token alone is refused by the API:
  // internal/server/later_test.go).
  await api(minbox, 'POST', '/api/v3/later', { kind: 'task', id: s.work })
  await expect(card(page, s.work)).toHaveAttribute('data-col', 'later')
  expect(JSON.stringify(await asAgent(minbox, s.a, 'GET', '/api/agent/tasks'))).not.toContain('later')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('the Later column snaps like the others; the card button is there without hover', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    await expect(card(page, s.hand).getByTestId('inbox-later')).toBeVisible()
    await card(page, s.hand).getByTestId('inbox-later').tap()
    await expect(card(page, s.hand)).toHaveAttribute('data-col', 'later')
    await col(page, 'later').scrollIntoViewIfNeeded()
    await expect(col(page, 'later')).toBeInViewport()
    if (shots) {
      await page.addStyleTag({ content: '[data-testid="notice"] { display: none !important }' })
      await page.waitForTimeout(2000)
      await page.emulateMedia({ colorScheme: 'light' })
      await page.screenshot({ path: join(shots, 'later-phone-light.png') })
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.screenshot({ path: join(shots, 'later-phone-dark.png') })
    }
  })
})
