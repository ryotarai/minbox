// The sidebar's All view (web/src/v3/SidebarTree.tsx: AllView): Agent | Status | All, All being every
// agent's tasks in one list with no headings (no agent, status or project rows). Each row names its agent
// (Rich: line 2's "agent · doing"; Compact: a faint tag after the title). The filter and "Sort tasks" are
// the other views' own (Status, the default, puts Needs you first). Kept in this browser; a stored
// "actions" (the Actions view, gone 2026-12-01) reads as All. Chief's tasks are not listed.
// SIDEBAR_ALL_SHOTS=<dir> saves screenshots (dark and light).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, groupBy, sidebarRecentOff, startAgent, type Agent } from './v3'

const shots = process.env.SIDEBAR_ALL_SHOTS

// Recent (on by default) would list the week's blocked Charlie too: off from the first load, so these
// tests see the four states; the Reset step below turns it back on and checks it lists inline in All.
test.beforeEach(({ page }) => sidebarRecentOff(page))

async function shot(page: Page, name: string, target: 'sidebar' | 'page' = 'sidebar') {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
    await page.waitForTimeout(150)
    const path = join(shots, `${name}-${theme}.png`)
    if (target === 'page') await page.screenshot({ path })
    else await page.getByTestId('sidebar').screenshot({ path })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

async function task(m: Minbox, a: Agent, title: string, patch: Record<string, unknown> = {}) {
  const t = (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string; title: string }
  if (Object.keys(patch).length) await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, patch)
  // Apart in time: created_at and the last activity order them.
  await new Promise((r) => setTimeout(r, 30))
  return t
}

/** Two agents, their tasks interleaved in time: build (Bravo working with a checklist, Delta needs you),
 *  docs (alpha working, Charlie blocked: hidden by the default filter, Echo done and unread). */
async function seed(m: Minbox) {
  const docs = await startAgent(m, 'docs')
  const build = await startAgent(m, 'build')
  const alpha = await task(m, docs, 'alpha', { summary: 'Drafting the intro' })
  const bravo = await task(m, build, 'Bravo', { summary: 'Running the suite', steps: [{ text: 'Unit', done: true }, { text: 'E2E', done: false }] })
  const charlie = await task(m, docs, 'Charlie', { status: 'blocked' })
  const delta = await task(m, build, 'Delta', { status: 'needs_you', summary: 'Which runner?' })
  const echo = await task(m, docs, 'Echo')
  await asAgent(m, docs, 'POST', '/api/agent/messages', { task_id: echo.id, task_status: 'done', body: 'Echo is done.' })
  return { docs, build, alpha, bravo, charlie, delta, echo }
}

const sb = (page: Page) => page.getByTestId('sidebar')
const pick = (page: Page, group: string, value: string) => sb(page).getByTestId(group).locator(`button[data-value="${value}"]`)
const rows = (page: Page) => sb(page).getByTestId('sb-all').getByTestId('sb-task')
const titles = (page: Page) => sb(page).locator('[data-testid="sb-all"] [data-testid="sb-task"] .sb-tt').allInnerTexts()
const openFilter = async (page: Page) => {
  if ((await sb(page).getByTestId('sb-filter').getAttribute('aria-expanded')) !== 'true') await sb(page).getByTestId('sb-filter').click()
  await expect(page.getByTestId('sb-filter-menu')).toBeVisible()
}

test('Group by None: one flat list, no headings; each row names its agent (Rich and Compact); kept across a reload', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url)
  // No view switch above the list: Group by is in the filter menu (Agent | Status | None, Agent by
  // default), above Sort tasks.
  await expect(sb(page).getByRole('radiogroup', { name: 'List' })).toHaveCount(0)
  await openFilter(page)
  const groups = page.getByRole('radiogroup', { name: 'Group by' })
  await expect(groups.locator('.sb-fopt')).toHaveText(['Agent', 'Status', 'None'])
  await expect(page.getByTestId('sb-group-agent')).toBeChecked()
  const [gb0, sb0] = [await groups.boundingBox(), await page.getByRole('radiogroup', { name: 'Sort tasks' }).boundingBox()]
  expect(gb0!.y + gb0!.height).toBeLessThanOrEqual(sb0!.y)
  await page.getByTestId('sb-group-all').check()
  await page.keyboard.press('Escape')
  await expect(sb(page).getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'all')
  // The filter button says how the list is grouped.
  await expect(sb(page).getByTestId('sb-filter')).toHaveAttribute('aria-label', /; grouped by None; /)
  await expect(sb(page).getByTestId('sb-tree')).toHaveAttribute('aria-label', 'Tasks')
  // No agent rows, no status heads: the tasks of both agents, interleaved (Status order: Needs you,
  // Done · unread, then Working, most recent first). Blocked is hidden by the default filter.
  await expect(sb(page).getByTestId('sb-agent')).toHaveCount(0)
  await expect(sb(page).getByTestId('sb-status-head')).toHaveCount(0)
  await expect.poll(() => titles(page)).toEqual(['Delta', 'Echo', 'Bravo', 'alpha'])
  // Not indented (no agent above them).
  await expect(rows(page).first()).not.toHaveClass(/\bin\b/)
  // Rich: the agent first on line 2, then what it is doing.
  const row = (id: string) => sb(page).locator(`[data-testid="sb-all"] [data-testid="sb-task"][data-task="${id}"]`)
  await expect(row(s.delta.id).getByTestId('sb-task-agent')).toHaveText('build')
  await expect(row(s.delta.id).getByTestId('sb-task-sub')).toHaveText(/^build · /)
  await expect(row(s.alpha.id).getByTestId('sb-task-agent')).toHaveText('docs')
  await expect(row(s.bravo.id).getByTestId('sb-task-ring')).toBeVisible()
  // Status by mark alone; needs you and unread are semibold.
  await expect(row(s.delta.id).getByTestId('sb-task-icon')).toHaveAttribute('aria-label', 'Needs you')
  await expect(row(s.echo.id).getByTestId('sb-task-icon')).toHaveAttribute('aria-label', 'Done, unread')
  await expect(row(s.delta.id)).toHaveCSS('font-weight', '600')
  await expect(row(s.alpha.id)).toHaveCSS('font-weight', '400')
  // Rows are borderless and unfilled at rest.
  for (const id of [s.alpha.id, s.bravo.id]) {
    await expect(row(id)).toHaveCSS('border-top-width', '0px')
    await expect(row(id)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  }
  await page.mouse.move(0, 0)
  await shot(page, 'all-rich')
  // Compact: one line, the agent a faint tag on it after the title.
  await pick(page, 'sb-density', 'compact').click()
  await expect(row(s.delta.id).locator('.sb-l2')).toHaveCount(0)
  const tag = row(s.delta.id).getByTestId('sb-task-agent')
  await expect(tag).toHaveText('build')
  await expect(tag).toHaveCSS('font-size', '11px')
  const [tb, ab] = [await row(s.delta.id).locator('.sb-tt').boundingBox(), await tag.boundingBox()]
  expect(ab!.x).toBeGreaterThan(tb!.x)
  expect(Math.abs(ab!.y + ab!.height / 2 - (tb!.y + tb!.height / 2))).toBeLessThan(3)
  for (const id of [s.alpha.id, s.bravo.id, s.echo.id]) await expect(row(id).getByTestId('sb-task-agent')).toBeVisible()
  await page.mouse.move(0, 0)
  await shot(page, 'all-compact')
  // A long title gives way: the tag keeps to its third of the row, nothing spills.
  await api(minbox, 'PATCH', `/api/v3/tasks/${s.alpha.id}`, { title: 'A very long task title that cannot possibly fit on one line of the sidebar' })
  await expect(row(s.alpha.id).locator('.sb-tt')).toContainText('A very long')
  const rb = (await row(s.alpha.id).boundingBox())!
  const gb = (await row(s.alpha.id).getByTestId('sb-task-agent').boundingBox())!
  expect(gb.x + gb.width).toBeLessThanOrEqual(rb.x + rb.width + 0.5)
  expect(gb.width).toBeLessThanOrEqual(rb.width * 0.34 + 1)
  // Kept across a reload (grouping and density).
  await page.reload()
  await expect(sb(page).getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'all')
  await openFilter(page)
  await expect(page.getByTestId('sb-group-all')).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(pick(page, 'sb-density', 'compact')).toHaveAttribute('aria-checked', 'true')
  await expect(rows(page)).toHaveCount(4)
  // The selected row: the open task's, the only filled one.
  await row(s.bravo.id).click()
  await expect(page).toHaveURL(new RegExp(`k=${s.bravo.id}`))
  await expect(row(s.bravo.id)).toHaveAttribute('aria-current', 'true')
  await expect(sb(page).locator('[data-testid="sb-all"] [aria-current="true"]')).toHaveCount(1)
})

test('Group by None: the filter and Sort tasks apply; Reset to default groups by Agent again; the open task stays listed', async ({ page, minbox }) => {
  const s = await seed(minbox)
  // The Agents screen: no stream open, so no row is kept by the looked-at rule (useLookedAt).
  await page.goto(minbox.url + '/#v=agents')
  await groupBy(page, 'all')
  await expect.poll(() => titles(page)).toEqual(['Delta', 'Echo', 'Bravo', 'alpha'])
  await openFilter(page)
  // Working and Unread off: only what needs the person.
  await page.getByTestId('sb-filter-working').uncheck()
  await page.getByTestId('sb-filter-unread').uncheck()
  await expect.poll(() => titles(page)).toEqual(['Delta'])
  // Show all: Blocked too, under the working ones (Status order).
  await page.getByTestId('sb-filter-all').click()
  await expect.poll(() => titles(page)).toEqual(['Delta', 'Echo', 'Bravo', 'alpha', 'Charlie'])
  await shot(page, 'all-filter-menu', 'page')
  // Title A–Z across agents; Oldest first.
  await page.getByTestId('sb-sort-title').check()
  await expect.poll(() => titles(page)).toEqual(['alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'])
  await page.getByTestId('sb-sort-oldest').check()
  await expect.poll(() => titles(page)).toEqual(['alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'])
  await page.getByTestId('sb-sort-newest').check()
  await expect.poll(() => titles(page)).toEqual(['Echo', 'Delta', 'Charlie', 'Bravo', 'alpha'])
  // Reset to default: the default filter, Status order, and grouped by Agent.
  await page.getByTestId('sb-filter-reset').click()
  await expect(page.getByTestId('sb-group-agent')).toBeChecked()
  await expect(page.getByTestId('sb-sort-status')).toBeChecked()
  await expect(sb(page).getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'agent')
  await expect(sb(page).getByTestId('sb-filter')).not.toHaveClass(/\bon\b/)
  // None again: the default has Recent on, so the week's blocked Charlie is listed inline too (Status order).
  await page.getByTestId('sb-group-all').check()
  await expect.poll(() => titles(page)).toEqual(['Delta', 'Echo', 'Bravo', 'alpha', 'Charlie'])
  // Not the default list: the filter button is lit (its count stays the states').
  await expect(sb(page).getByTestId('sb-filter')).toHaveClass(/\bon\b/)
  await expect(sb(page).getByTestId('sb-filter-count')).toHaveText('4')
  await expect(sb(page).getByTestId('sb-recent')).toHaveCount(0)
  await page.keyboard.press('Escape')
  // The open task stays listed though the filter would hide it now (a blocked one, opened by link).
  await page.goto(minbox.url + `/#v=agent&s=${s.docs.id}&k=${s.charlie.id}`)
  await expect(sb(page).locator(`[data-testid="sb-all"] [data-testid="sb-task"][data-task="${s.charlie.id}"]`)).toHaveAttribute('aria-current', 'true')
})

test('Group by None: Chief\'s tasks are not listed; what it waits on is in the summary', async ({ page, minbox }) => {
  const w = await startAgent(minbox, 'worker')
  await task(minbox, w, 'Worker task')
  await api(minbox, 'POST', '/api/chief/start', {})
  let chief: { id: string; project_id: string } = null!
  await expect
    .poll(async () => {
      const st = await api(minbox, 'GET', '/api/chief')
      if (st.session?.status === 'idle') chief = { id: st.session_id, project_id: st.session.project_id }
      return st.session?.status
    }, { timeout: 15_000 })
    .toBe('idle')
  const t = await api(minbox, 'POST', '/api/v3/tasks', { project_id: chief.project_id, title: 'Chief asks something', session_id: chief.id })
  await api(minbox, 'PATCH', `/api/v3/tasks/${t.id}`, { status: 'needs_you' })
  await page.goto(minbox.url)
  await groupBy(page, 'all')
  await expect.poll(() => titles(page)).toEqual(['Worker task'])
  await expect(sb(page).getByTestId('sb-summary')).toHaveAttribute('title', /1 from Chief\)/)
})

test('a stored view keeps its grouping: "actions" (the Actions view, gone) and "all" open as None', async ({ page, minbox }) => {
  await seed(minbox)
  await page.goto(minbox.url)
  const wrap = sb(page).getByTestId('sb-tree-wrap')
  await expect(wrap).toHaveAttribute('data-group', 'agent')
  await page.evaluate(() => {
    const l = JSON.parse(localStorage.getItem('minbox:layout') ?? '{}')
    localStorage.setItem('minbox:layout', JSON.stringify({ ...l, v3SbGroup: 'actions' }))
  })
  await page.reload()
  await expect(wrap).toHaveAttribute('data-group', 'all')
  await openFilter(page)
  await expect(page.getByTestId('sb-group-all')).toBeChecked()
  await expect(page.getByTestId('sb-group').getByRole('radio', { checked: true })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(rows(page)).toHaveCount(4)
  // The All view's value, stored before Group by existed, is None.
  await page.evaluate(() => {
    const l = JSON.parse(localStorage.getItem('minbox:layout') ?? '{}')
    localStorage.setItem('minbox:layout', JSON.stringify({ ...l, v3SbGroup: 'all' }))
  })
  await page.reload()
  await expect(wrap).toHaveAttribute('data-group', 'all')
  // So is Status's.
  await page.evaluate(() => {
    const l = JSON.parse(localStorage.getItem('minbox:layout') ?? '{}')
    localStorage.setItem('minbox:layout', JSON.stringify({ ...l, v3SbGroup: 'status' }))
  })
  await page.reload()
  await expect(wrap).toHaveAttribute('data-group', 'status')
  // An unknown value reads as Agent.
  await page.evaluate(() => {
    const l = JSON.parse(localStorage.getItem('minbox:layout') ?? '{}')
    localStorage.setItem('minbox:layout', JSON.stringify({ ...l, v3SbGroup: 'nonsense' }))
  })
  await page.reload()
  await expect(wrap).toHaveAttribute('data-group', 'agent')
  // Picking None stores it on the same key, as the All view did.
  await groupBy(page, 'all')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('minbox:layout')!).v3SbGroup)).toBe('all')
})

test('Group by from the keyboard: the arrow keys pick None, then Tab through the rows, Enter opens one; Shift+F10 its menu', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await sb(page).getByTestId('sb-filter').focus()
  await page.keyboard.press('Enter')
  await page.getByTestId('sb-group-agent').focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('sb-group-status')).toBeChecked()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('sb-group-all')).toBeChecked()
  await expect(page.getByTestId('sb-group-all')).toBeFocused()
  await expect(sb(page).getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'all')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('sb-filter-menu')).toBeHidden()
  // Into the list: the rows are the tab stops, in list order.
  const first = rows(page).first()
  await first.focus()
  await expect(first).toHaveAttribute('data-task', s.delta.id)
  await page.keyboard.press('Tab')
  await expect(rows(page).nth(1)).toBeFocused()
  // A visible focus ring.
  const outline = await rows(page).nth(1).evaluate((e) => getComputedStyle(e).outlineStyle + ' ' + getComputedStyle(e).boxShadow)
  expect(outline).not.toBe('none none')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`k=${s.echo.id}`))
  await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'true')
  // The task menu from the keyboard.
  await rows(page).nth(2).focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('the Agents tab: Group by None lists every task with its agent, nothing sideways; kept', async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    await page.getByTestId('tab-agents').tap()
    const tree = page.getByTestId('phone-agents-tree')
    await groupBy(page, 'all', tree)
    const list = tree.getByTestId('sb-all').getByTestId('sb-task')
    await expect(list).toHaveCount(4)
    await expect(tree.getByTestId('sb-agent')).toHaveCount(0)
    await expect(list.first().getByTestId('sb-task-agent')).toHaveText('build')
    const sw = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }))
    expect(sw.s).toBeLessThanOrEqual(sw.c)
    for (const r of await list.all()) {
      const b = (await r.boundingBox())!
      expect(b.x + b.width).toBeLessThanOrEqual(390)
      expect(b.height).toBeGreaterThanOrEqual(44)
    }
    await shot(page, 'phone-all-rich', 'page')
    await tree.locator('[data-testid="sb-density"] [data-value="compact"]').tap()
    await expect(list.first().getByTestId('sb-task-agent')).toBeVisible()
    for (const r of await list.all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await shot(page, 'phone-all-compact', 'page')
    // A tap opens the task.
    await tree.locator(`[data-testid="sb-task"][data-task="${s.bravo.id}"]`).tap()
    await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', s.bravo.id)
    // Kept.
    await page.reload()
    await page.getByTestId('tab-agents').tap()
    await expect(tree.getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'all')
  })
})
