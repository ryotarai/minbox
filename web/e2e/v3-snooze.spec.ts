// Snooze a request (web/src/v3/Snooze.tsx; POST/DELETE /api/v3/requests/{id}/snooze):
//  - from a card's foot in the Actions pane (the times menu, keyboard too): it leaves the pager and every
//    count at once, the server keeps it (later_until), and "N snoozed" / the list's "Snoozed (N)" fold
//    shows it with when it comes back and Unsnooze;
//  - from the sidebar's Actions view: a row's menu (right-click, Shift+F10) has Snooze ▸; the snoozed
//    fold under "Snoozed (N)" at the end;
//  - "Pick a time…" snoozes until the date and time given;
//  - at its time it comes back by itself (the server wakes it and tells the browsers);
//  - the phone: a Now card's Snooze, and Snoozed (N) under the rows.
// SNOOZE_SHOTS=<dir> saves screenshots.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const SHOTS = process.env.SNOOZE_SHOTS
async function shot(page: Page, name: string, themes: ('light' | 'dark')[] = ['dark', 'light']) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of themes) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

async function task(m: Minbox, a: Agent, title: string) {
  return (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string; title: string }
}

/** The agent asks two questions about the task (it needs the person); the open requests, by title. */
async function ask(m: Minbox, a: Agent, taskId: string) {
  await asAgent(m, a, 'POST', '/api/agent/messages', {
    task_id: taskId,
    task_status: 'needs_you',
    body: 'Two things before I go on.',
    requests: [
      { kind: 'question', title: 'Which SameSite policy should the session cookie use?', choices: [{ label: 'Lax', recommended: true }, { label: 'Strict' }] },
      { kind: 'question', title: 'Which cookie lifetime?', choices: [{ label: '1 day' }, { label: '30 days' }] },
    ],
  })
  let reqs: any[] = []
  await expect.poll(async () => (reqs = ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).filter((r) => r.task_id === taskId)).length).toBe(2)
  return { samesite: reqs.find((r) => /SameSite/.test(r.title)), lifetime: reqs.find((r) => /lifetime/.test(r.title)) }
}

async function mockCatchup(page: Page) {
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets: ['**Stopped on 2 questions** about the session cookie.'], status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
}

/** The server's later_until of an open request (null: not snoozed). */
const until = async (m: Minbox, id: string) => (((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).find((r) => r.id === id)?.later_until ?? null) as string | null

const needs = (page: Page) => page.getByTestId('sb-summary').getByTestId('sb-summary-needs')

test('the pane: Snooze from a card hides it from the pager and the counts; Snoozed (N) in the list, Unsnooze brings it back', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await task(minbox, a, 'Fix the Safari login loop')
  const r = await ask(minbox, a, t.id)
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  const acts = page.getByTestId('catchup-pane').getByTestId('cu-actions')
  await expect(acts.getByTestId('cu-actions-count')).toHaveText('2')
  await expect(needs(page)).toHaveAttribute('data-n', '2')
  await expect(acts.getByTestId('cu-pos')).toHaveText('1 of 2')
  const first = acts.locator(`.cu-card[data-request="${r.samesite.id}"]`)
  await expect(first).toBeVisible()
  // The card's foot: Add note and Snooze; the menu offers the times.
  const btn = first.getByTestId('cu-snooze')
  await expect(first.getByTestId('cu-add-note')).toBeVisible()
  await btn.click()
  const menu = page.getByTestId('snooze-menu')
  await expect(menu).toBeVisible()
  for (const k of ['30m', '1h', '3h', 'tomorrow', 'custom']) await expect(menu.getByTestId(`snooze-${k}`)).toBeVisible()
  await expect(menu.getByTestId('snooze-tomorrow')).toHaveText(/Tomorrow 9:00/)
  // Focus is in the menu: the keyboard picks (↓ to "1 hour", Enter).
  await expect(menu.getByTestId('snooze-30m')).toBeFocused()
  await shot(page, 'pane-menu')
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByTestId('snooze-1h')).toBeFocused()
  const before = Date.now()
  await page.keyboard.press('Enter')
  await expect(menu).toHaveCount(0)
  await expect(page.getByText(/Snoozed until/)).toBeVisible()
  // Gone at once: the pager shows the other one, nothing says "Answered elsewhere"; counts drop.
  await expect(first).toHaveCount(0)
  await expect(acts.locator(`.cu-card[data-request="${r.lifetime.id}"]`)).toBeVisible()
  await expect(acts.getByTestId('cu-gone')).toHaveCount(0)
  await expect(acts.getByTestId('cu-actions-count')).toHaveText('1')
  await expect(needs(page)).toHaveAttribute('data-n', '1')
  await expect(page.locator(`[data-testid="sb-agent"][data-session="${a.id}"]`).getByTestId('sb-agent-needs')).toHaveText('? 1')
  // The server has it, about an hour ahead.
  await expect.poll(async () => await until(minbox, r.samesite.id)).not.toBeNull()
  const u = Date.parse((await until(minbox, r.samesite.id))!)
  expect(u - before).toBeGreaterThan(55 * 60_000)
  expect(u - before).toBeLessThan(65 * 60_000)
  // One shown and one snoozed: the bar says so; the list ends with Snoozed (1), folded.
  await expect(acts.getByTestId('cu-pos')).toHaveCount(0)
  await expect(acts.getByTestId('cu-snoozed-count')).toHaveText('1 snoozed')
  await acts.getByTestId('cu-list').click()
  const list = acts.getByTestId('cu-list-menu')
  await expect(list.getByTestId('cu-list-item')).toHaveCount(1)
  await expect(list.getByTestId('cu-snoozed-head')).toHaveText(/Snoozed \(1\)/)
  await expect(list.getByTestId('cu-snoozed-item')).toHaveCount(0)
  await list.getByTestId('cu-snoozed-head').click()
  const item = list.locator(`[data-testid="cu-snoozed-item"][data-request="${r.samesite.id}"]`)
  await expect(item).toContainText('Which SameSite policy')
  await expect(item.getByTestId('cu-snoozed-when')).toHaveText(/^until \d\d:\d\d$|^until Tomorrow \d\d:\d\d$/)
  await shot(page, 'pane-snoozed-list')
  await item.getByTestId('cu-unsnooze').click()
  await expect(acts.getByTestId('cu-actions-count')).toHaveText('2')
  await expect(needs(page)).toHaveAttribute('data-n', '2')
  await expect.poll(async () => await until(minbox, r.samesite.id)).toBeNull()
  await page.keyboard.press('Escape')
  await expect(acts.getByTestId('cu-pos')).toHaveText(/ of 2$/)
  await expect(acts.getByTestId('cu-snoozed-count')).toHaveCount(0)
})

test('the sidebar Actions view: a row menu Snooze ▸ (mouse and keyboard); Snoozed (N) at the end with Unsnooze', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await task(minbox, a, 'Fix the Safari login loop')
  const r = await ask(minbox, a, t.id)
  await mockCatchup(page)
  await page.goto(minbox.url)
  await page.getByTestId('sb-group').locator('[data-value="actions"]').click()
  const sb = page.getByTestId('sidebar')
  const row = (id: string) => sb.locator(`[data-testid="sb-action"][data-request="${id}"]`)
  await expect(sb.getByTestId('sb-actions-questions').getByTestId('sb-action')).toHaveCount(2)
  await expect(needs(page)).toHaveAttribute('data-n', '2')
  // Right-click: Open, Snooze ▸; the submenu's times.
  await row(r.samesite.id).getByTestId('sb-action-open').click({ button: 'right' })
  const rm = page.getByTestId('request-row-menu')
  await expect(rm.getByTestId('menu-open-request')).toBeVisible()
  await rm.getByTestId('menu-snooze').click()
  const sub = page.getByTestId('snooze-menu')
  await expect(sub.getByTestId('snooze-3h')).toBeVisible()
  await shot(page, 'sidebar-menu')
  await sub.getByTestId('snooze-3h').click()
  await expect(row(r.samesite.id)).toHaveCount(0)
  await expect(needs(page)).toHaveAttribute('data-n', '1')
  await expect.poll(async () => await until(minbox, r.samesite.id)).not.toBeNull()
  // The keyboard: Shift+F10 on the row, ↓ to Snooze, → opens the times, Enter takes the first.
  await row(r.lifetime.id).getByTestId('sb-action-open').focus()
  await page.keyboard.press('Shift+F10')
  await expect(rm.getByTestId('menu-open-request')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(rm.getByTestId('menu-snooze')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(sub.getByTestId('snooze-30m')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(row(r.lifetime.id)).toHaveCount(0)
  await expect(sb.getByTestId('sb-actions-empty')).toBeVisible()
  await expect(needs(page)).toHaveCount(0) // its task is set aside with its requests (needsYou.ts)
  // Snoozed (2), folded; soonest back first.
  const group = sb.getByTestId('sb-snoozed')
  await expect(group.getByTestId('sb-snoozed-head')).toHaveText(/Snoozed \(2\)/)
  await expect(group.getByTestId('sb-snoozed-head')).toHaveAttribute('aria-expanded', 'false')
  await group.getByTestId('sb-snoozed-head').click()
  await expect(group.getByTestId('sb-snoozed-row')).toHaveCount(2)
  await expect(group.getByTestId('sb-snoozed-row').first()).toHaveAttribute('data-request', r.lifetime.id)
  await expect(group.getByTestId('sb-snoozed-row').first().getByTestId('sb-snoozed-when')).toHaveText(/^until \d\d:\d\d · api-server · Fix the Safari login loop$|^until Tomorrow \d\d:\d\d · api-server · Fix the Safari login loop$/)
  await shot(page, 'sidebar-snoozed')
  await group.locator(`[data-request="${r.samesite.id}"]`).getByTestId('sb-snoozed-unsnooze').click()
  await expect(row(r.samesite.id)).toBeVisible()
  await expect(group.getByTestId('sb-snoozed-head')).toHaveText(/Snoozed \(1\)/)
  await expect(needs(page)).toHaveAttribute('data-n', '1')
  await expect.poll(async () => await until(minbox, r.samesite.id)).toBeNull()
})

test('Pick a time… snoozes until the date and time given', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await task(minbox, a, 'Fix the Safari login loop')
  const r = await ask(minbox, a, t.id)
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  const acts = page.getByTestId('catchup-pane').getByTestId('cu-actions')
  await acts.locator(`.cu-card[data-request="${r.samesite.id}"]`).getByTestId('cu-snooze').click()
  const menu = page.getByTestId('snooze-menu')
  await menu.getByTestId('snooze-custom').click()
  const input = menu.getByTestId('snooze-custom-input')
  await expect(input).toBeFocused()
  const d = new Date(Date.now() + 2 * 86_400_000)
  const p = (x: number) => String(x).padStart(2, '0')
  const value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T10:30`
  await input.fill(value)
  await shot(page, 'pane-custom', ['dark'])
  await menu.getByTestId('snooze-custom-go').click()
  await expect.poll(async () => await until(minbox, r.samesite.id)).not.toBeNull()
  const got = new Date((await until(minbox, r.samesite.id))!)
  expect(got.getTime()).toBe(new Date(value).getTime())
  await expect(acts.getByTestId('cu-actions-count')).toHaveText('1')
})

test('at its time a snoozed request comes back by itself: in the pager and the counts again', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await task(minbox, a, 'Fix the Safari login loop')
  const r = await ask(minbox, a, t.id)
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  const acts = page.getByTestId('catchup-pane').getByTestId('cu-actions')
  await expect(acts.getByTestId('cu-actions-count')).toHaveText('2')
  // A few seconds (the API takes any time ahead; the menu's shortest is 30 minutes).
  await api(minbox, 'POST', `/api/v3/requests/${r.samesite.id}/snooze`, { until: new Date(Date.now() + 3000).toISOString() })
  await expect(acts.getByTestId('cu-actions-count')).toHaveText('1')
  await expect(needs(page)).toHaveAttribute('data-n', '1')
  await expect(acts.getByTestId('cu-snoozed-count')).toHaveText('1 snoozed')
  // Back: the server's watch wakes it (every 5 s) and tells the browsers.
  await expect(acts.getByTestId('cu-actions-count')).toHaveText('2', { timeout: 15_000 })
  await expect(needs(page)).toHaveAttribute('data-n', '2')
  await expect(acts.getByTestId('cu-pos')).toHaveText(/ of 2$/)
  await expect.poll(async () => await until(minbox, r.samesite.id), { timeout: 15_000 }).toBeNull()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('Now: a card snoozes from its foot; Snoozed (N) under the rows, Unsnooze', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api-server')
    const t = await task(minbox, a, 'Fix the Safari login loop')
    const r = await ask(minbox, a, t.id)
    await mockCatchup(page)
    await page.goto(minbox.url)
    const now = page.getByTestId('phone-home')
    await expect(now.getByTestId('now-summary')).toHaveAttribute('data-n', '2')
    const item = (id: string) => now.getByTestId('now-cards').locator(`[data-for-request="${id}"]`)
    // The first row is unfolded (its answers under it), its foot has Snooze.
    let open = item(r.samesite.id)
    if ((await open.getByTestId('now-row').getAttribute('aria-expanded')) !== 'true') open = item(r.lifetime.id)
    const id = (await open.getAttribute('data-for-request'))!
    await expect(open.getByTestId('cu-snooze')).toBeVisible()
    const box = (await open.getByTestId('cu-snooze').boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(40)
    await shot(page, 'phone-now', ['dark'])
    await open.getByTestId('cu-snooze').tap()
    await page.getByTestId('snooze-menu').getByTestId('snooze-tomorrow').tap()
    await expect(item(id)).toHaveCount(0)
    await expect(now.getByTestId('now-summary')).toHaveAttribute('data-n', '1')
    const sz = now.getByTestId('now-snoozed')
    await expect(sz.getByTestId('now-snoozed-head')).toHaveText(/Snoozed \(1\)/)
    await sz.getByTestId('now-snoozed-head').tap()
    await expect(sz.getByTestId('now-snoozed-when')).toContainText('until Tomorrow 09:00')
    await shot(page, 'phone-now-snoozed', ['dark'])
    await sz.getByTestId('now-snoozed-unsnooze').tap()
    await expect(item(id)).toBeVisible()
    await expect(now.getByTestId('now-summary')).toHaveAttribute('data-n', '2')
    await expect(now.getByTestId('now-snoozed')).toHaveCount(0)
  })
})
