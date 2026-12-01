// The ‹ back control in the headers of a phone and a tablet with the sidebar folded (a desktop has none
// in the Task view and Agent stream: Esc goes back there; Search is a dialog, Esc closes it): it goes
// to where the person came from in the app — the browser's own back, so button, Esc, browser back
// and swipe-back walk the same entries — and on a view opened directly (a link, a reload) it replaces
// that entry with the Agents screen, so a browser back from there leaves the app instead of bouncing.
// (There is no Inbox: the home address opens an agent on a desktop or tablet, the Home tab on a phone.)
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { expect, test } from './fixtures'
import { api, say, startAgent, taskNamed, type Agent } from './v3'

const SHOTS = process.env.BACK_SHOTS // a folder: screenshots of the headers (light and dark)
async function snap(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  }
}

const back = (page: Page) => page.getByTestId('v3-app').getByTestId('back')
const view = (page: Page) => page.getByTestId('v3-app')
const historyLength = (page: Page) => page.evaluate(() => history.length)

async function setup(minbox: Parameters<typeof startAgent>[0]) {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  return { a, t }
}

/** Its row in the sidebar's list (a phone: the Home tab) opens the task, in its agent's page. */
async function openTask(page: Page, t: { id: string }, tap = false) {
  const row = page.locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(row).toBeVisible()
  await (tap ? row.tap() : row.click())
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(page).toHaveURL(new RegExp(`v=agent.*k=${t.id}`))
}

/** Phone: Home → the task (its row) → the agent (its name in the header). */
async function homeTaskAgent(page: Page, url: string, a: Agent, t: { id: string }, prefix: string) {
  await page.goto(url)
  await expect(view(page)).toHaveAttribute('data-view', 'home')
  await expect(back(page)).toHaveCount(0) // home: no back
  await openTask(page, t, true)
  await expect(back(page)).toHaveAccessibleName('Back to Home')
  await snap(page, prefix + '-task')
  const chip = page.getByTestId('agent-open-stream').filter({ hasText: a.name })
  await expect(page.getByTestId('task-agent')).toHaveCount(0)
  await chip.tap()
  await expect(page.getByTestId('agent-name')).toContainText('api')
  await expect(back(page)).toHaveAccessibleName('Back to Fix the gauge reading')
  await snap(page, prefix + '-agent')
}

async function backTwiceThenBrowser(page: Page, press: () => Promise<void>) {
  const len = await historyLength(page)
  await press()
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(back(page)).toHaveAccessibleName('Back to Home')
  await press()
  await expect(view(page)).toHaveAttribute('data-view', 'home')
  // The browser's own history went back too (no new entries): forward is the task, then the agent.
  expect(await historyLength(page)).toBe(len)
  await page.goForward()
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await page.goForward()
  await expect(page.getByTestId('agent-name')).toContainText('api')
  // And the browser's back matches the button.
  await page.goBack()
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(back(page)).toHaveAccessibleName('Back to Home')
}

/** A link straight to the task (an old #v=task link: it becomes the agent's page, replaced): ‹ replaces
 *  it with the agent's stream, then with the Agents screen (which has no ‹); the browser's back then
 *  leaves the app (no loop). */
async function deepLink(page: Page, url: string, t: { id: string }, tap = false, phone = false) {
  const root = phone ? 'home' : 'agents'
  await page.goto('about:blank')
  await page.goto(url + `/#v=task&k=${t.id}`)
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(page).toHaveURL(new RegExp(`v=agent.*k=${t.id}`))
  await expect(back(page)).toHaveAccessibleName('Back to api')
  await expect(back(page)).toHaveAttribute('data-to', 'agent')
  const len = await historyLength(page)
  await (tap ? back(page).tap() : back(page).click())
  await expect(page.getByTestId('stream-view')).not.toHaveAttribute('data-detail', /.+/)
  expect(new URL(page.url()).hash).not.toContain('k=')
  await expect(back(page)).toHaveAccessibleName(phone ? 'Back to Home' : 'Back to Agents')
  await (tap ? back(page).tap() : back(page).click())
  await expect(view(page)).toHaveAttribute('data-view', root)
  expect(new URL(page.url()).hash).toMatch(phone ? /^#?$|^#v=main|^#tab=inbox$/ : /^#v=agents$/)
  expect(await historyLength(page)).toBe(len)
  await expect(back(page)).toHaveCount(0)
  await page.goBack()
  await expect.poll(() => page.url()).toBe('about:blank')
  await page.goForward()
  await expect(view(page)).toHaveAttribute('data-view', root)
  await expect(back(page)).toHaveCount(0)
}

test.describe('desktop', () => {
  // No ‹ in the Task view, Agent stream and Search headers (the sidebar is always there); Esc still
  // goes back the way the browser does.
  test('home (the agent) → task → agent: no ‹; Esc goes back the same way as the browser', async ({ page, minbox }) => {
    const { a, t } = await setup(minbox)
    await page.goto(minbox.url)
    await expect(view(page)).toHaveAttribute('data-view', 'agent')
    await openTask(page, t)
    await expect(back(page)).toHaveCount(0)
    await snap(page, 'desktop-task')
    await page.getByTestId('agent-open-stream').filter({ hasText: a.name }).click()
    await expect(page.getByTestId('agent-name')).toContainText('api')
    await expect(back(page)).toHaveCount(0)
    await snap(page, 'desktop-agent')
    const len = await historyLength(page)
    await page.getByTestId('stream-view').locator('.v-scroll').click()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await page.getByTestId('task-title').click()
    await page.keyboard.press('Escape')
    // Back where it started: the agent's stream (the home address landed there).
    await expect(page.getByTestId('task-title')).toHaveCount(0)
    await expect(view(page)).toHaveAttribute('data-view', 'agent')
    expect(new URL(page.url()).hash).not.toContain('k=')
    // The browser's own history went back too (no new entries): forward is the task, then the agent.
    expect(await historyLength(page)).toBe(len)
    await page.goForward()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await page.goForward()
    await expect(page.getByTestId('agent-name')).toContainText('api')
    await page.goBack()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  })

  test('a deep link: Esc replaces it with the stream, then the Agents screen', async ({ page, minbox }) => {
    const { t } = await setup(minbox)
    await page.goto(minbox.url + `/#v=task&k=${t.id}`)
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await expect(page).toHaveURL(new RegExp(`v=agent.*k=${t.id}`))
    await expect(back(page)).toHaveCount(0)
    await page.getByTestId('task-title').click()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('task-title')).toHaveCount(0)
    await expect(page.getByTestId('stream-view').getByTestId('conv-bar')).toBeVisible()
    expect(new URL(page.url()).hash).not.toContain('k=')
    await page.getByTestId('stream-view').locator('.v-scroll').click()
    await page.keyboard.press('Escape')
    await expect(view(page)).toHaveAttribute('data-view', 'agents')
  })

  test('Search and Settings: Search is a dialog over the task (Esc closes it, no history entry); Settings\' own back', async ({ page, minbox }) => {
    const { t } = await setup(minbox)
    await page.goto(minbox.url + `/#v=task&k=${t.id}`)
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    const url = page.url()
    const len = await historyLength(page)
    await page.getByTestId('nav-search').click()
    await expect(page.getByTestId('search-dialog')).toBeVisible()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await snap(page, 'desktop-search')
    // Esc in the search box: closed, the task as it was, the same address.
    await page.getByTestId('search-input').press('Escape')
    await expect(page.getByTestId('search-dialog')).toHaveCount(0)
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    expect(page.url()).toBe(url)
    expect(await historyLength(page)).toBe(len)

    // Settings from the sidebar's foot; a section or two; ‹ leaves Settings (all its sections) in one step.
    await page.getByTestId('open-settings').click()
    await expect(page.getByTestId('settings')).toBeVisible()
    await expect(page.getByTestId('settings-back')).toHaveAccessibleName(/^Back to /)
    await page.getByTestId('settings-nav-hosts').click()
    await page.getByTestId('settings-nav-about').click()
    await snap(page, 'desktop-settings')
    await page.getByTestId('settings-back').click()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    // A link straight to Settings: Esc → the Agents screen.
    await page.goto(minbox.url + '/#v=settings&ss=hosts')
    await expect(page.getByTestId('settings')).toBeVisible()
    await expect(page.getByTestId('settings-back')).toHaveAccessibleName('Back to Agents')
    await page.keyboard.press('Escape')
    await expect(view(page)).toHaveAttribute('data-view', 'agents')
  })
})

test.describe('tablet', () => {
  test.use({ viewport: { width: 900, height: 1200 }, hasTouch: true })

  test('sidebar folded: ‹ in the header goes task ← agent ← home (the agent); deep link → Agents', async ({ page, minbox }) => {
    const { a, t } = await setup(minbox)
    await page.goto(minbox.url)
    await expect(view(page)).toHaveAttribute('data-layout', 'tablet')
    // Home lands on the agent: the sidebar folded away, ☰ brings it back.
    await expect(view(page)).toHaveAttribute('data-view', 'agent')
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    await page.getByTestId('sidebar-toggle').tap()
    await openTask(page, t, true)
    // The sidebar folded away again; ☰ in the header; ‹ api (where it came from) at the start of the header.
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    await expect(page.getByTestId('sidebar-toggle')).toBeVisible()
    await expect(back(page)).toBeVisible()
    await expect(back(page)).toHaveText('api')
    // ‹ in the task's one-line header, before "agent › task".
    const b = (await back(page).boundingBox())!
    const title = (await page.getByTestId('task-title').boundingBox())!
    expect(b.x + b.width).toBeLessThanOrEqual(title.x + 1)
    expect(Math.abs(b.y + b.height / 2 - (title.y + title.height / 2))).toBeLessThanOrEqual(4)
    expect(b.height).toBeGreaterThanOrEqual(38) // a touch target
    await snap(page, 'tablet-task')
    await page.getByTestId('agent-open-stream').filter({ hasText: a.name }).tap()
    await expect(page.getByTestId('agent-name')).toContainText('api')
    await expect(back(page)).toHaveText('Fix the gauge reading')
    await snap(page, 'tablet-agent')
    await back(page).tap()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await back(page).tap()
    await expect(page.getByTestId('task-title')).toHaveCount(0)
    await expect(view(page)).toHaveAttribute('data-view', 'agent')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await deepLink(page, minbox.url, t, true)
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('‹ on a task, an agent, Agents and Settings, none on the home (Search is a sheet); deep link → Home', async ({ page, minbox }) => {
    const { a, t } = await setup(minbox)
    await homeTaskAgent(page, minbox.url, a, t, 'phone')
    const b = (await back(page).boundingBox())!
    expect(b.width).toBeGreaterThanOrEqual(43)
    expect(b.x).toBeGreaterThanOrEqual(0)
    await backTwiceThenBrowser(page, () => back(page).tap())
    await page.goBack()
    await expect(view(page)).toHaveAttribute('data-view', 'home')

    // The home (the sidebar) has no ‹; Agents, opened from it, has ‹ Home. Search (the sidebar's row) is a
    // full-height sheet over the home, with Cancel.
    await expect(back(page)).toHaveCount(0)
    await page.getByTestId('sidebar').getByTestId('nav-search').tap()
    await expect(page.getByTestId('search-dialog')).toBeVisible()
    const sheet = (await page.getByTestId('search-dialog').boundingBox())!
    expect(sheet.height).toBeGreaterThanOrEqual(page.viewportSize()!.height - 1)
    await page.getByTestId('search-close').tap()
    await expect(page.getByTestId('search-dialog')).toHaveCount(0)
    await expect(view(page)).toHaveAttribute('data-view', 'home')
    // Home → Settings (the sidebar's foot) → a section → ‹ (leaves Settings) → Home.
    await page.getByTestId('sidebar').getByTestId('open-settings').tap()
    await expect(page.getByTestId('settings')).toBeVisible()
    await page.getByTestId('settings-nav-about').tap()
    await expect(page.getByTestId('settings-back')).toHaveAccessibleName('Back to Home')
    await snap(page, 'phone-settings')
    await page.getByTestId('settings-back').tap()
    await expect(view(page)).toHaveAttribute('data-view', 'home')
    await expect(back(page)).toHaveCount(0)

    // Home → Agents → an agent: ‹ back to Agents, then ‹ Home.
    await page.getByTestId('sidebar').getByTestId('nav-agents').tap()
    await expect(page.getByTestId('agents-view')).toBeVisible()
    await expect(back(page)).toHaveAccessibleName('Back to Home')
    await page.getByTestId('agents-view').getByTestId('agent-row').first().tap()
    await expect(page.getByTestId('stream-view')).toBeVisible()
    await expect(back(page)).toHaveAccessibleName('Back to Agents')
    await back(page).tap()
    await expect(page.getByTestId('agents-view')).toBeVisible()
    await back(page).tap()
    await expect(view(page)).toHaveAttribute('data-view', 'home')
    // An agent opened directly (a link, a reload): ‹ leads to the home.
    await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
    await expect(page.getByTestId('stream-view')).toBeVisible()
    await expect(back(page)).toHaveAccessibleName('Back to Home')
    await back(page).tap()
    await expect(view(page)).toHaveAttribute('data-view', 'home')
    await expect(back(page)).toHaveCount(0)

    await deepLink(page, minbox.url, t, true, true)
  })

  test("an agent's sheet: its tasks (just-done ones muted), a task and back, the terminal and files; the task's details", async ({ page, minbox }) => {
    const { a, t } = await setup(minbox)
    await say(minbox, a, 'please add the dark mode toggle')
    const done = await taskNamed(minbox, /dark mode/i)
    await api(minbox, 'PATCH', `/api/v3/tasks/${done.id}`, { status: 'done' })
    await page.goto(minbox.url)
    await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
    await expect(page.getByTestId('composer-text')).toBeVisible()
    await expect(page.getByTestId('agent-side')).toHaveCount(0)
    const open = page.getByTestId('agent-sheet-open')
    await expect(open).toContainText('Tasks 1')
    await open.tap()
    // The sheet takes the screen: Tasks first, the stream and its reply box hidden.
    await expect(page.getByTestId('agent-side')).toHaveAttribute('data-sheet', 'true')
    await expect(page.getByTestId('composer-text')).toBeHidden()
    await expect(page.getByTestId('pane-tasks')).toHaveClass(/on/)
    const tasksList = page.getByTestId('agent-tasks')
    await expect(tasksList.locator(`[data-testid="agent-task"][data-task="${t.id}"]`)).toBeVisible()
    // Just done: listed (muted) under DONE TODAY, not folded (see v3-recent-done).
    await expect(tasksList.getByTestId('agent-tasks-recent').locator(`[data-testid="agent-task"][data-task="${done.id}"]`)).toBeVisible()
    await expect(tasksList.getByText('EARLIER THIS WEEK')).toHaveCount(0)
    // Only tasks: the agent's kind / folder / start live in its ⋯ menu.
    await expect(tasksList).not.toContainText('Folder')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await snap(page, 'phone-agent-sheet')

    // A task from the sheet; ‹ comes back to the agent with its sheet.
    await tasksList.locator(`[data-testid="agent-task"][data-task="${t.id}"]`).tap()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await expect(back(page)).toHaveAccessibleName('Back to api')
    // The task's checklist under its bar (the desktop's: status, progress, now), below the title.
    await page.getByTestId('task-progress').tap()
    await expect(page.getByTestId('task-checklist').getByTestId('step')).toHaveCount(4)
    const card = (await page.getByTestId('task-title').boundingBox())!
    const list = (await page.getByTestId('task-checklist').boundingBox())!
    expect(list.y).toBeGreaterThan(card.y + card.height - 1)
    await back(page).tap()
    await expect(page.getByTestId('agent-side')).toHaveAttribute('data-sheet', 'true')
    await expect(page.getByTestId('agent-tasks')).toBeVisible()

    // Terminal and Files as tabs of the sheet.
    await page.getByTestId('pane-terminal').tap()
    await expect(page.getByTestId('terminal')).toBeVisible()
    await page.getByTestId('pane-files').tap()
    await expect(page.getByTestId('files-pane')).toBeVisible()
    await page.getByTestId('pane-tasks').tap()
    await expect(page.getByTestId('agent-tasks')).toBeVisible()
    // ‹ (or the browser's back) closes the sheet: the stream again.
    await page.getByTestId('agent-sheet-close').tap()
    await expect(page.getByTestId('agent-side')).toHaveCount(0)
    await expect(page.getByTestId('composer-text')).toBeVisible()
    await open.tap()
    await expect(page.getByTestId('agent-tasks')).toBeVisible()
    await page.goBack()
    await expect(page.getByTestId('agent-side')).toHaveCount(0)
    await expect(page.getByTestId('composer-text')).toBeVisible()

    // A link straight to the sheet: closing it replaces the entry with the stream.
    await page.goto(minbox.url + `/#v=agent&s=${a.id}&tab=tasks`)
    await expect(page.getByTestId('agent-tasks')).toBeVisible()
    await page.getByTestId('agent-sheet-close').tap()
    await expect(page.getByTestId('composer-text')).toBeVisible()
    expect(new URL(page.url()).hash).not.toContain('tab=tasks')
  })
})
