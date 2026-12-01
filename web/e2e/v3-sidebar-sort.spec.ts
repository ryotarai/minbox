// The sidebar's task order (web/src/v3/SidebarTree.tsx: SbSort), chosen in the filter's menu under
// "Sort tasks": Status (the default: attention first, then the most recent; the order the sidebar always
// had), Recently updated, Newest first, Oldest first, Title A–Z. It orders the tasks within each agent
// (Agent view) and within each heading (Status view); the agents keep the person's order. Kept in this
// browser with the filter; Reset to default resets it, Show all does not. SIDEBAR_SORT_SHOTS=<dir> saves
// the menu open in light and dark.
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, groupBy, startAgent, type Agent } from './v3'

const shots = process.env.SIDEBAR_SORT_SHOTS

async function task(m: Minbox, a: Agent, title: string, patch: Record<string, unknown> = {}) {
  const t = (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string }
  if (Object.keys(patch).length) await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, patch)
  // Apart in time: created_at and updated_at order them.
  await new Promise((r) => setTimeout(r, 30))
  return t.id
}

/** One agent with four tasks, made in this order: Charlie, alpha, Delta (needs you), Bravo; then
 *  Charlie is updated (the most recently updated). Every one is shown by the default filter. */
async function seed(m: Minbox) {
  const a = await startAgent(m, 'sorter')
  const charlie = await task(m, a, 'Charlie')
  const alpha = await task(m, a, 'alpha')
  const delta = await task(m, a, 'Delta', { status: 'needs_you' })
  const bravo = await task(m, a, 'Bravo')
  await api(m, 'PATCH', `/api/v3/tasks/${charlie}`, { summary: 'Touched last' })
  return { a, ids: { charlie, alpha, delta, bravo } }
}

const sb = (page: Page) => page.getByTestId('sidebar')
const pick = (page: Page, group: string, value: string) => sb(page).getByTestId(group).locator(`button[data-value="${value}"]`)
const titles = (page: Page) => sb(page).locator('[data-testid="sb-task"] .sb-tt').allInnerTexts()
const groupTitles = (page: Page, col: string) => sb(page).locator(`[data-testid="sb-status-group"][data-col="${col}"] [data-testid="sb-task"] .sb-tt`).allInnerTexts()
const open = async (page: Page) => {
  if ((await sb(page).getByTestId('sb-filter').getAttribute('aria-expanded')) !== 'true') await sb(page).getByTestId('sb-filter').click()
  await expect(page.getByTestId('sb-sort')).toBeVisible()
}
const choose = async (page: Page, id: string) => {
  await open(page)
  await page.getByTestId('sb-sort-' + id).check()
}

// Agent view: every task of the one agent, in order. Status view: the Working heading (Delta is alone under Needs you).
const AGENT: Record<string, string[]> = {
  status: ['Delta', 'Charlie', 'Bravo', 'alpha'],
  updated: ['Charlie', 'Bravo', 'Delta', 'alpha'],
  newest: ['Bravo', 'Delta', 'alpha', 'Charlie'],
  oldest: ['Charlie', 'alpha', 'Delta', 'Bravo'],
  title: ['alpha', 'Bravo', 'Charlie', 'Delta'],
}
const WORKING: Record<string, string[]> = {
  status: ['Charlie', 'Bravo', 'alpha'],
  updated: ['Charlie', 'Bravo', 'alpha'],
  newest: ['Bravo', 'alpha', 'Charlie'],
  oldest: ['Charlie', 'alpha', 'Bravo'],
  title: ['alpha', 'Bravo', 'Charlie'],
}

test('each order sorts the tasks within the agent (Agent view) and within each heading (Status view)', async ({ page, minbox }) => {
  await seed(minbox)
  await page.goto(minbox.url)
  // Status by default: the order the sidebar had before there was a choice.
  await expect.poll(() => titles(page)).toEqual(AGENT.status)
  await open(page)
  await expect(page.getByTestId('sb-sort-status')).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: 'Sort tasks' }).getByRole('radio')).toHaveCount(5)
  await expect(page.getByRole('radiogroup', { name: 'Sort tasks' }).getByRole('radio', { name: 'Title A–Z' })).toHaveCount(1)
  for (const id of Object.keys(AGENT)) {
    await choose(page, id)
    await expect.poll(() => titles(page), { message: id }).toEqual(AGENT[id])
  }
  await page.keyboard.press('Escape')
  await groupBy(page, 'status')
  await expect(sb(page).locator('[data-testid="sb-status-group"][data-col="needs"] [data-testid="sb-task"]')).toHaveCount(1)
  for (const id of Object.keys(WORKING)) {
    await choose(page, id)
    await expect.poll(() => groupTitles(page, 'work'), { message: id }).toEqual(WORKING[id])
  }
})

test('the order is kept across a reload; Show all keeps it, Reset to default resets it with the filter; not counted in the badge', async ({ page, minbox }) => {
  await seed(minbox)
  await page.goto(minbox.url)
  const count = sb(page).getByTestId('sb-filter-count')
  await expect(count).toHaveText('4')
  await choose(page, 'title')
  await expect.poll(() => titles(page)).toEqual(AGENT.title)
  // The badge counts the states shown, not the order; the button says both.
  await expect(count).toHaveText('4')
  await expect(sb(page).getByTestId('sb-filter')).not.toHaveClass(/\bon\b/)
  await expect(sb(page).getByTestId('sb-filter')).toHaveAttribute('aria-label', 'Filter, group and sort tasks: Needs you, Working, Unread, any status, Recent, any status; grouped by Agent; sorted by Title A–Z')
  await page.reload()
  await expect.poll(() => titles(page)).toEqual(AGENT.title)
  await open(page)
  await expect(page.getByTestId('sb-sort-title')).toBeChecked()
  await page.getByTestId('sb-filter-all').click()
  await expect(count).toHaveText('7')
  await expect(page.getByTestId('sb-sort-title')).toBeChecked()
  await expect.poll(() => titles(page)).toEqual(AGENT.title)
  await page.getByTestId('sb-filter-reset').click()
  await expect(count).toHaveText('4')
  await expect(page.getByTestId('sb-sort-status')).toBeChecked()
  await expect.poll(() => titles(page)).toEqual(AGENT.status)
  await page.reload()
  await open(page)
  await expect(page.getByTestId('sb-sort-status')).toBeChecked()
})

test('the order from the keyboard: one Tab stop, the arrow keys move the choice', async ({ page, minbox }) => {
  await seed(minbox)
  await page.goto(minbox.url)
  await expect.poll(() => titles(page)).toEqual(AGENT.status)
  await sb(page).getByTestId('sb-filter').focus()
  await page.keyboard.press('Enter')
  const group = page.getByRole('radiogroup', { name: 'Sort tasks' })
  await expect(group).toBeVisible()
  // Tab from the last checkbox lands on Group by's checked radio, the next Tab on Sort tasks' (one stop
  // for each group).
  await page.getByTestId('sb-filter-later').focus()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('sb-group-agent')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('sb-sort-status')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('sb-sort-updated')).toBeFocused()
  await expect(page.getByTestId('sb-sort-updated')).toBeChecked()
  await expect.poll(() => titles(page)).toEqual(AGENT.updated)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('sb-sort-oldest')).toBeChecked()
  await expect.poll(() => titles(page)).toEqual(AGENT.oldest)
  await page.keyboard.press('ArrowUp')
  await expect(page.getByTestId('sb-sort-newest')).toBeChecked()
  await expect.poll(() => titles(page)).toEqual(AGENT.newest)
  // Tab leaves the group for the footer.
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('sb-filter-reset')).toBeFocused()
  if (shots) {
    await page.getByTestId('sb-sort-status').check()
    await page.mouse.move(0, 0)
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
      await page.waitForTimeout(150)
      const s = (await sb(page).boundingBox())!
      const m = (await page.getByTestId('sb-filter-menu').boundingBox())!
      const x = Math.min(s.x, m.x)
      const y = Math.min(s.y, m.y)
      await page.screenshot({ path: join(shots, `sort-menu-${theme}.png`), clip: { x, y, width: Math.max(s.x + s.width, m.x + m.width) - x, height: Math.max(m.y + m.height + 40, 420) - y } })
    }
  }
})
