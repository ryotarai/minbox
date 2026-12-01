// Moving around has no ‹ back button at any size (owner decision, 2026-12-02): the sidebar is the way
// between places — beside the screen on a desktop and a landscape tablet; where it folds away (a portrait
// tablet on an agent, a phone off its home) the ☰ at the start of the header opens the same sidebar as a
// drawer (a scrim; a tap outside, Esc or a pick closes it). A task's header is the location, agent ›
// task, the agent's name a link to its stream. Every move pushes a real history entry, so the browser's
// (or the OS's) back and forward walk them with no rules of the app's own: a link opened directly is
// its own first entry (back from there leaves the app). Esc closes a dialog or the drawer, and on a task
// goes up to its agent's stream. Search is a dialog (no history entry).
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { expect, test } from './fixtures'
import { api, say, startAgent, taskNamed } from './v3'

const SHOTS = process.env.BACK_SHOTS // a folder: screenshots of the headers (light and dark)
async function snap(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.waitForTimeout(250)
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  }
}

const back = (page: Page) => page.getByTestId('v3-app').getByTestId('back')
const view = (page: Page) => page.getByTestId('v3-app')
const sidebar = (page: Page) => page.getByTestId('sidebar')
const noBack = async (page: Page) => {
  await expect(back(page)).toHaveCount(0)
  await expect(page.getByTestId('settings-back')).toHaveCount(0)
}

async function setup(minbox: Parameters<typeof startAgent>[0]) {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  return { a, t }
}

/** Its row in the sidebar opens the task, in its agent's page. */
async function openTask(page: Page, t: { id: string }, tap = false) {
  const row = sidebar(page).locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(row).toBeVisible()
  await (tap ? row.tap() : row.click())
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(page).toHaveURL(new RegExp(`v=agent.*k=${t.id}`))
}

/** The task's header: agent › task, the agent's name a link to its stream (not a back). */
async function agentLink(page: Page, name: string, tap = false) {
  const link = page.getByTestId('agent-open-stream').filter({ hasText: name })
  await expect(link).toBeVisible()
  await (tap ? link.tap() : link.click())
  await expect(page.getByTestId('agent-name')).toContainText(name)
  await expect(page.getByTestId('task-title')).toHaveCount(0)
  expect(new URL(page.url()).hash).not.toContain('k=')
}

/** The ☰ drawer: the desktop's sidebar over the content; a tap on the scrim and Esc close it. */
async function drawer(page: Page, tap = true) {
  await expect(sidebar(page)).toHaveCount(0)
  const btn = page.getByTestId('sidebar-toggle')
  await expect(btn).toBeVisible()
  const b = (await btn.boundingBox())!
  if (tap) expect(b.height).toBeGreaterThanOrEqual(43) // a touch target
  await (tap ? btn.tap() : btn.click())
  await expect(sidebar(page)).toHaveAttribute('data-drawer', 'true')
  for (const id of ['sb-tree', 'sb-filter', 'nav-agents', 'nav-new-message', 'nav-search', 'open-settings']) await expect(sidebar(page).getByTestId(id).first()).toBeVisible()
}

/** A link opened directly is its own first entry: the browser's back from there leaves the app. */
async function deepLink(page: Page, url: string, t: { id: string }) {
  await page.goto('about:blank')
  await page.goto(url + `/#v=task&k=${t.id}`)
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(page).toHaveURL(new RegExp(`v=agent.*k=${t.id}`))
  await noBack(page)
  await page.goBack()
  await expect.poll(() => page.url()).toBe('about:blank')
  await page.goForward()
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
}

test.describe('desktop', () => {
  test('home (the agent) → task → agent: no back button; the browser walks the entries; Esc on a task goes up to its agent', async ({ page, minbox }) => {
    const { a, t } = await setup(minbox)
    await page.goto(minbox.url)
    await expect(view(page)).toHaveAttribute('data-view', 'agent')
    await expect(page.getByTestId('sidebar-toggle')).toHaveCount(0) // the sidebar is beside it
    await openTask(page, t)
    await noBack(page)
    await snap(page, 'desktop-task')
    await agentLink(page, a.name)
    await noBack(page)
    await snap(page, 'desktop-agent')
    // The browser's back: the task, then the agent's stream the home address landed on; forward again.
    await page.goBack()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await page.goBack()
    await expect(page.getByTestId('task-title')).toHaveCount(0)
    await expect(view(page)).toHaveAttribute('data-view', 'agent')
    await page.goForward()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    // Esc on the task: its agent's stream (a new entry, like the agent link); Esc there does nothing more.
    await page.getByTestId('task-title').click()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('task-title')).toHaveCount(0)
    await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
    const at = page.url()
    await page.getByTestId('stream-view').locator('.v-scroll').click()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)
    expect(page.url()).toBe(at)
    await page.goBack()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await deepLink(page, minbox.url, t)
  })

  test('Search is a dialog (no history entry); Settings has no back: the sidebar beside it leaves it, the browser goes back', async ({ page, minbox }) => {
    const { t } = await setup(minbox)
    await page.goto(minbox.url + `/#v=task&k=${t.id}`)
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    const url = page.url()
    const len = await page.evaluate(() => history.length)
    await page.getByTestId('nav-search').click()
    await expect(page.getByTestId('search-dialog')).toBeVisible()
    await page.getByTestId('search-input').press('Escape')
    await expect(page.getByTestId('search-dialog')).toHaveCount(0)
    expect(page.url()).toBe(url)
    expect(await page.evaluate(() => history.length)).toBe(len)

    // Settings from the sidebar's foot: the sidebar stays beside it; no back of its own.
    await sidebar(page).getByTestId('open-settings').click()
    await expect(page.getByTestId('settings')).toBeVisible()
    await expect(sidebar(page)).toBeVisible()
    await noBack(page)
    await page.getByTestId('settings-nav-hosts').click()
    await snap(page, 'desktop-settings')
    // The browser's back walks its sections, then the task.
    await page.goBack()
    await expect(page.getByTestId('settings')).toBeVisible()
    await page.goBack()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    // A link straight to Settings: the sidebar leads anywhere (Agents).
    await page.goto(minbox.url + '/#v=settings&ss=hosts')
    await expect(page.getByTestId('settings')).toBeVisible()
    await sidebar(page).getByTestId('nav-agents').click()
    await expect(view(page)).toHaveAttribute('data-view', 'agents')
  })
})

test.describe('tablet', () => {
  test.use({ viewport: { width: 900, height: 1200 }, hasTouch: true, isMobile: true })

  test('sidebar folded: ☰ opens it as a drawer; agent › task in the header; the browser walks the entries; a deep link leaves the app', async ({ page, minbox }) => {
    const { a, t } = await setup(minbox)
    await page.goto(minbox.url)
    await expect(view(page)).toHaveAttribute('data-layout', 'tablet')
    await expect(view(page)).toHaveAttribute('data-view', 'agent')
    await drawer(page)
    await snap(page, 'tablet-drawer')
    // A tap outside closes it; ☰ again, Esc closes it.
    await page.getByTestId('sidebar-scrim').tap({ position: { x: 880, y: 600 } })
    await expect(sidebar(page)).toHaveCount(0)
    await drawer(page)
    await page.keyboard.press('Escape')
    await expect(sidebar(page)).toHaveCount(0)
    // A pick opens it and folds the drawer.
    await drawer(page)
    await openTask(page, t, true)
    await expect(sidebar(page)).toHaveCount(0)
    await noBack(page)
    // ☰ leads the task's one-line header, then agent › task.
    const sb = (await page.getByTestId('sidebar-toggle').boundingBox())!
    const name = (await page.getByTestId('agent-open-stream').boundingBox())!
    expect(sb.x + sb.width).toBeLessThanOrEqual(name.x + 1)
    await snap(page, 'tablet-task')
    await agentLink(page, a.name, true)
    await noBack(page)
    await snap(page, 'tablet-agent')
    await page.goBack()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await page.goBack()
    await expect(page.getByTestId('task-title')).toHaveCount(0)
    await expect(view(page)).toHaveAttribute('data-view', 'agent')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await deepLink(page, minbox.url, t)
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the home is the sidebar; every other screen has ☰ (the same sidebar as a drawer), no back button; the browser walks the entries', async ({ page, minbox }) => {
    const { a, t } = await setup(minbox)
    await page.goto(minbox.url)
    await expect(view(page)).toHaveAttribute('data-view', 'home')
    await expect(sidebar(page)).toBeVisible()
    await expect(page.getByTestId('sidebar-toggle')).toHaveCount(0) // the home is the sidebar
    await noBack(page)
    await openTask(page, t, true)
    await noBack(page)
    await snap(page, 'phone-task')
    await agentLink(page, a.name, true)
    await noBack(page)
    await snap(page, 'phone-agent')
    // The browser's back (an iOS edge swipe): the task, then the home; forward again.
    await page.goBack()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await page.goBack()
    await expect(view(page)).toHaveAttribute('data-view', 'home')
    await page.goForward()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')

    // ☰ on the task: the sidebar as a drawer (the home's rows); a tap outside closes it.
    await drawer(page)
    const d = (await sidebar(page).boundingBox())!
    expect(d.x).toBeLessThanOrEqual(1)
    expect(d.width).toBeLessThan(390)
    await snap(page, 'phone-drawer')
    await page.getByTestId('sidebar-scrim').tap({ position: { x: 380, y: 400 } })
    await expect(sidebar(page)).toHaveCount(0)

    // Agents from the drawer: ☰ there too.
    await drawer(page)
    await sidebar(page).getByTestId('nav-agents').tap()
    await expect(page.getByTestId('agents-view')).toBeVisible()
    await expect(sidebar(page)).toHaveCount(0)
    await noBack(page)
    await page.getByTestId('agents-view').getByTestId('agent-row').first().tap()
    await expect(page.getByTestId('stream-view')).toBeVisible()
    await page.goBack()
    await expect(page.getByTestId('agents-view')).toBeVisible()

    // Settings from the drawer: ☰ at the start of its sections, no back; Search a full-height sheet.
    await drawer(page)
    await sidebar(page).getByTestId('open-settings').tap()
    await expect(page.getByTestId('settings')).toBeVisible()
    await noBack(page)
    await snap(page, 'phone-settings')
    await drawer(page)
    await sidebar(page).getByTestId('nav-search').tap()
    await expect(page.getByTestId('search-dialog')).toBeVisible()
    const sheet = (await page.getByTestId('search-dialog').boundingBox())!
    expect(sheet.height).toBeGreaterThanOrEqual(page.viewportSize()!.height - 1)
    await page.getByTestId('search-close').tap()
    await expect(page.getByTestId('settings')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

    await deepLink(page, minbox.url, t)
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

    // A task from the sheet; the browser's back comes back to the agent with its sheet.
    await tasksList.locator(`[data-testid="agent-task"][data-task="${t.id}"]`).tap()
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
    await expect(back(page)).toHaveCount(0)
    // The task's checklist under its bar (the desktop's: status, progress, now), below the title.
    await page.getByTestId('task-progress').tap()
    await expect(page.getByTestId('task-checklist').getByTestId('step')).toHaveCount(4)
    const card = (await page.getByTestId('task-title').boundingBox())!
    const list = (await page.getByTestId('task-checklist').boundingBox())!
    expect(list.y).toBeGreaterThan(card.y + card.height - 1)
    await page.goBack()
    await expect(page.getByTestId('agent-side')).toHaveAttribute('data-sheet', 'true')
    await expect(page.getByTestId('agent-tasks')).toBeVisible()

    // Terminal and Files as tabs of the sheet.
    await page.getByTestId('pane-terminal').tap()
    await expect(page.getByTestId('terminal')).toBeVisible()
    await page.getByTestId('pane-files').tap()
    await expect(page.getByTestId('files-pane')).toBeVisible()
    await page.getByTestId('pane-tasks').tap()
    await expect(page.getByTestId('agent-tasks')).toBeVisible()
    // Its × (or the browser's back) closes the sheet: the stream again.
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
