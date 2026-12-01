// A request card's meta line names its task ("Question · <task> · 6h"): the name is a link to the task
// (CatchupPane.tsx TaskLink), distinct from the card or row around it.
//  - Desktop Actions pane (an agent's stream): click, Enter, and the list menu's rows (the row picks the
//    request, the task's name opens the task). Its href is #v=task&k=… (⌘/Ctrl-click: a new tab).
//  - On the task's own page the name is plain text (a link there would lead nowhere new).
//  - Phone: the answer dock on an agent's stream and an unfolded Now row open the task's screen.
// TASK_LINK_SHOTS=<dir> saves screenshots (dark).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const SHOTS = process.env.TASK_LINK_SHOTS
async function shot(page: Page, name: string, el?: Locator) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(250)
  await (el ?? page).screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function mockCatchup(page: Page) {
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets: ['Two tasks wait on you.'], status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
}

/** A task of the agent asking one question. */
async function asks(m: Minbox, a: Agent, title: string, kind: 'question' | 'action' = 'question') {
  const t = (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string }
  const req = kind === 'question' ? { kind, title: `${title}: which way?`, choices: [{ label: 'This way' }, { label: 'That way' }] } : { kind, title: `Check ${title} by hand`, body: 'Look at it once.' }
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'needs_you', body: 'One thing first.', requests: [req] })
  await expect.poll(async () => ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).some((r) => r.task_id === t.id)).toBe(true)
  return t.id
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1500, height: 760 }, colorScheme: 'dark' })

  test('the Actions pane: the task name opens the task (click, Enter); the list menu row picks, its task name opens', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    const t1 = await asks(minbox, a, 'Webhook retries with a rather long task name that does not fit the pane', 'action')
    const t2 = await asks(minbox, a, 'Login redirect loop')
    await mockCatchup(page)
    await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
    const pane = page.getByTestId('catchup-pane')
    const link = pane.locator('.cu-card').getByTestId('request-task-link')
    await expect(link).toHaveText('Webhook retries with a rather long task name that does not fit the pane')
    await expect(link).toHaveAttribute('href', `#v=task&k=${t1}`)
    await expect(link).toHaveAttribute('title', 'Webhook retries with a rather long task name that does not fit the pane')
    // Cut with an ellipsis, the time still at the line's end.
    expect(await link.evaluate((e) => ({ cut: e.scrollWidth > e.clientWidth, ov: getComputedStyle(e).textOverflow }))).toEqual({ cut: true, ov: 'ellipsis' })
    // Quiet until hovered: then underlined.
    expect(await link.evaluate((e) => getComputedStyle(e).textDecorationLine)).toBe('none')
    await link.hover()
    await expect.poll(() => link.evaluate((e) => getComputedStyle(e).textDecorationLine)).toBe('underline')
    await shot(page, 'desktop-pane-hover', pane)

    await link.click()
    await expect(page.getByTestId('task-title')).toHaveText('Webhook retries with a rather long task name that does not fit the pane')
    await expect(page).toHaveURL(new RegExp(`k=${t1}`))
    // On the task's own page the name is plain text.
    await expect(pane.locator('.cu-card').getByTestId('request-task-link')).toHaveCount(0)
    await expect(pane.locator('.cu-card .cu-task')).toHaveText('Webhook retries with a rather long task name that does not fit the pane')

    // Back on the stream: Enter on the focused link.
    await page.goBack()
    await expect(page.getByTestId('task-title')).toHaveCount(0)
    await expect(link).toBeVisible()
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('task-title')).toHaveText('Webhook retries with a rather long task name that does not fit the pane')

    // The list menu: the row (its title) picks the request; the task's name opens the task.
    await page.goBack()
    await pane.getByTestId('cu-list').click()
    const menu = pane.getByTestId('cu-list-menu')
    await expect(menu.getByTestId('cu-list-item')).toHaveCount(2)
    await expect(menu.getByTestId('cu-list-item').first()).toBeFocused()
    // ↓ walks onto the first row's task link (a menuitem), then the next row.
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByTestId('request-task-link').first()).toBeFocused()
    await shot(page, 'desktop-list-menu-focus', pane)
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByTestId('cu-list-item').nth(1)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(menu).toHaveCount(0)
    await expect(pane.getByTestId('cu-pos')).toHaveText('2 of 2')
    await expect(page.getByTestId('task-title')).toHaveCount(0)
    await pane.getByTestId('cu-list').click()
    await menu.locator(`[data-testid="cu-list-row"][data-request]`).nth(1).getByTestId('request-task-link').hover()
    await shot(page, 'desktop-list-menu-hover', pane)
    await menu.locator(`[data-testid="cu-list-row"][data-request]`).nth(1).getByTestId('request-task-link').click()
    await expect(menu).toHaveCount(0)
    await expect(page.getByTestId('task-title')).toHaveText('Login redirect loop')
    await expect(page).toHaveURL(new RegExp(`k=${t2}`))
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'dark' })

  test('the answer dock and an unfolded Now row: the task name opens the task screen', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    const t1 = await asks(minbox, a, 'Login redirect loop')
    await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
    const dock = page.getByTestId('action-dock')
    const link = dock.getByTestId('request-task-link')
    await expect(link).toHaveText('Login redirect loop')
    await shot(page, 'phone-dock')
    // A taller hit area than its 11.5px line.
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(26)
    await link.tap()
    await expect(page.getByTestId('task-title')).toHaveText('Login redirect loop')
    await expect(page).toHaveURL(new RegExp(`k=${t1}`))
    // The task's own dock: plain text.
    await expect(page.getByTestId('action-dock').getByTestId('request-task-link')).toHaveCount(0)

    // Now: the first row is unfolded; its foot's task link opens the task (the row itself only folds).
    await page.goto(minbox.url)
    const row = page.locator('[data-testid="now-card"][data-for-request]').first()
    if ((await row.getByTestId('now-row').getAttribute('aria-expanded')) !== 'true') await row.getByTestId('now-row').tap()
    const nowLink = row.getByTestId('request-task-link')
    await expect(nowLink).toHaveText('Login redirect loop')
    await expect(nowLink).toHaveAttribute('href', `#v=task&k=${t1}`)
    await shot(page, 'phone-now-row')
    await nowLink.tap()
    await expect(page.getByTestId('task-title')).toHaveText('Login redirect loop')
  })
})
