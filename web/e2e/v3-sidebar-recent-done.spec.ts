// The Agent view's "Recently done (N)" fold (web/src/v3/SidebarTree.tsx: RecentDone): at the end of each
// agent's tasks, its done tasks the filter hides (read ones, by default), done in the last 7 days, newest
// first, at most 10. Folded by default; open or folded is kept per agent in this browser. Not shown when
// there are none, and never a second copy of a row the list already shows (the filter's Done). An agent
// with no task shown but done ones gets the fold right under it. SIDEBAR_RECENT_SHOTS=<dir> saves it open
// in light and dark.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, startAgent, type Agent } from './v3'

const shots = process.env.SIDEBAR_RECENT_SHOTS
const HOUR = 3600 * 1000

async function task(m: Minbox, a: Agent, title: string, status?: string) {
  const t = (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string }
  if (status) await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, { status })
  return t.id
}

/** Sets when each task was done (and last touched), so many hours ago. */
function doneHoursAgo(m: Minbox, hours: Record<string, number>) {
  const db = readdirSync(m.dataDir).find((f) => f.endsWith('.db'))
  if (!db) throw new Error('no database in ' + m.dataDir)
  const sql = Object.entries(hours)
    .map(([id, h]) => {
      const at = Date.now() - h * HOUR
      return `UPDATE tasks SET done_at=${at}, updated_at=${at}, status_at=${at} WHERE id='${id}';`
    })
    .join('\n')
  execFileSync('sqlite3', [join(m.dataDir, db)], { input: `.timeout 5000\n${sql}\n` })
}

/** doer: one open task and 12 done ones of the week (Done 1 the newest … Done 12) plus one done 8 days
 *  ago; idle: no open task, two done ones; fresh: one open task, nothing done. */
async function seed(m: Minbox) {
  const doer = await startAgent(m, 'doer')
  const idle = await startAgent(m, 'idle', 'idle')
  const fresh = await startAgent(m, 'fresh', 'fresh')
  await task(m, doer, 'Open chore')
  await task(m, fresh, 'Fresh chore')
  const hours: Record<string, number> = {}
  const done: string[] = []
  for (let i = 1; i <= 12; i++) {
    const id = await task(m, doer, `Done ${i}`, 'done')
    done.push(id)
    hours[id] = i * 10 // Done 1: 10 h ago … Done 12: 120 h (5 days) ago
  }
  const old = await task(m, doer, 'Done long ago', 'done')
  hours[old] = 8 * 24
  const i1 = await task(m, idle, 'Idle done A', 'done')
  const i2 = await task(m, idle, 'Idle done B', 'done')
  hours[i1] = 30
  hours[i2] = 2
  doneHoursAgo(m, hours)
  return { doer, idle, fresh, done, old }
}

const sb = (page: Page) => page.getByTestId('sidebar')
const group = (page: Page, a: Agent) => sb(page).locator(`[data-testid="sb-agent-group"][data-session="${a.id}"]`)
const recent = (page: Page, a: Agent) => group(page, a).getByTestId('sb-recent')
const recentTitles = (page: Page, a: Agent) => group(page, a).locator('[data-testid="sb-recent-list"] [data-testid="sb-task"] .sb-tt').allInnerTexts()
const NEWEST_TEN = Array.from({ length: 10 }, (_, i) => `Done ${i + 1}`)

test('Recently done: the read done tasks of the week, newest first, at most 10; folded by default, kept across a reload', async ({ page, minbox }) => {
  const { doer, idle, fresh } = await seed(minbox)
  await page.setViewportSize({ width: 1400, height: 1000 })
  await page.goto(minbox.url)
  // The default filter hides read done tasks: none is listed with the tasks.
  await expect(group(page, doer).locator('[data-testid="sb-task"]')).toHaveCount(1)
  await expect(group(page, doer).locator('[data-testid="sb-task"] .sb-tt')).toHaveText(['Open chore'])
  // The fold, last in the agent, folded, with its count (the 10 newest; the one of 8 days ago is out of the window).
  const r = recent(page, doer)
  await expect(r).toHaveText('Recently done (10)')
  await expect(r).toHaveAttribute('aria-expanded', 'false')
  await expect(r).toHaveAttribute('aria-label', 'Recently done (10), doer')
  await expect(group(page, doer).getByTestId('sb-recent-list')).toHaveCount(0)
  // None for an agent with nothing done.
  await expect(recent(page, fresh)).toHaveCount(0)
  // An agent with no task shown: no fold chevron of its own, but its Recently done right under it.
  await expect(group(page, idle).getByTestId('sb-agent-fold')).toHaveCount(0)
  await expect(recent(page, idle)).toHaveText('Recently done (2)')

  await r.click()
  await expect(r).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => recentTitles(page, doer)).toEqual(NEWEST_TEN)
  // The list's own rows: the Done mark alone, by its name.
  const first = group(page, doer).getByTestId('sb-recent-list').getByTestId('sb-task').first()
  await expect(first).toHaveAttribute('data-state', 'done')
  await expect(first.getByTestId('sb-task-icon')).toHaveAttribute('aria-label', 'Done')
  // Rich density: the time it was done on line 1.
  await expect(first.getByTestId('sb-task-time')).toHaveText(/h$/)
  // The idle agent's fold stays folded (each agent its own).
  await expect(recent(page, idle)).toHaveAttribute('aria-expanded', 'false')

  if (shots) {
    await recent(page, idle).click()
    await page.mouse.move(1300, 500) // no hover in the shots
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
      await sb(page).screenshot({ path: join(shots, `recently-done-${theme}.png`) })
    }
    await pick(page, 'sb-density', 'compact').click()
    await page.mouse.move(1300, 500)
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
      await sb(page).screenshot({ path: join(shots, `recently-done-compact-${theme}.png`) })
    }
    await pick(page, 'sb-density', 'rich').click()
    await recent(page, idle).click()
  }

  await page.reload()
  await expect(recent(page, doer)).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => recentTitles(page, doer)).toEqual(NEWEST_TEN)
  await expect(recent(page, idle)).toHaveAttribute('aria-expanded', 'false')
  // Compact density: the same fold.
  await pick(page, 'sb-density', 'compact').click()
  await expect.poll(() => recentTitles(page, doer)).toEqual(NEWEST_TEN)
  // Folded again, kept too.
  await recent(page, doer).click()
  await expect(group(page, doer).getByTestId('sb-recent-list')).toHaveCount(0)
  await page.reload()
  await expect(recent(page, doer)).toHaveAttribute('aria-expanded', 'false')
})

const pick = (page: Page, g: string, value: string) => sb(page).getByTestId(g).locator(`button[data-value="${value}"]`)

test('with Done in the filter the done tasks are listed with the others, once: no Recently done', async ({ page, minbox }) => {
  const { doer, idle, done } = await seed(minbox)
  await page.setViewportSize({ width: 1400, height: 1000 })
  await page.goto(minbox.url)
  await expect(recent(page, doer)).toHaveText('Recently done (10)')
  await recent(page, doer).click()
  await sb(page).getByTestId('sb-filter').click()
  await page.getByTestId('sb-filter-done').check()
  await page.keyboard.press('Escape')
  await expect(recent(page, doer)).toHaveCount(0)
  await expect(recent(page, idle)).toHaveCount(0)
  for (const id of done) await expect(sb(page).locator(`[data-testid="sb-task"][data-task="${id}"]`)).toHaveCount(1)
  // Done off again: back in the fold (still open, as it was left).
  await sb(page).getByTestId('sb-filter').click()
  await page.getByTestId('sb-filter-done').uncheck()
  await page.keyboard.press('Escape')
  await expect(recent(page, doer)).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => recentTitles(page, doer)).toEqual(NEWEST_TEN)
})

test('a row opened from the fold stays in it, once, selected; the fold folded keeps the open task listed', async ({ page, minbox }) => {
  const { doer, done } = await seed(minbox)
  await page.setViewportSize({ width: 1400, height: 1000 })
  await page.goto(minbox.url)
  await recent(page, doer).click()
  const row = (id: string) => sb(page).locator(`[data-testid="sb-task"][data-task="${id}"]`)
  await group(page, doer).getByTestId('sb-recent-list').locator(`[data-task="${done[2]}"]`).click()
  await expect(page).toHaveURL(new RegExp(`k=${done[2]}`))
  await expect(row(done[2])).toHaveCount(1)
  await expect(group(page, doer).getByTestId('sb-recent-list').locator(`[data-task="${done[2]}"]`)).toHaveAttribute('aria-current', 'true')
  await expect(recent(page, doer)).toHaveText('Recently done (10)')
  // Folded: the open task stays listed with the tasks (what the person looks at stays), once.
  await recent(page, doer).click()
  await expect(row(done[2])).toHaveCount(1)
  await expect(row(done[2])).toHaveAttribute('aria-current', 'true')
  await expect(recent(page, doer)).toHaveText('Recently done (9)')
})

test('from the keyboard: the fold is a button that says its count and whether it is open', async ({ page, minbox }) => {
  const { doer } = await seed(minbox)
  await page.setViewportSize({ width: 1400, height: 1000 })
  await page.goto(minbox.url)
  const r = recent(page, doer)
  await expect(page.getByRole('button', { name: 'Recently done (10), doer' })).toHaveCount(1)
  // Tab from the agent's last task lands on it.
  await group(page, doer).locator('[data-testid="sb-task"]').last().focus()
  await page.keyboard.press('Tab')
  await expect(r).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(r).toHaveAttribute('aria-expanded', 'true')
  await expect(r).toHaveAttribute('aria-controls', `sb-recent-${doer.id}`)
  await expect(page.getByRole('group', { name: 'Recently done, doer' }).getByTestId('sb-task')).toHaveCount(10)
  // Tab goes into its rows; Enter opens one.
  await page.keyboard.press('Tab')
  await expect(group(page, doer).getByTestId('sb-recent-list').getByTestId('sb-task').first()).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page).toHaveURL(/k=tsk_/)
  await r.focus()
  await page.keyboard.press('Space')
  await expect(r).toHaveAttribute('aria-expanded', 'false')
})

test('phone Agents list: the same fold', async ({ page, minbox }) => {
  const { doer } = await seed(minbox)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/#v=agents')
  const home = page.getByTestId('phone-agents-tree')
  const r = home.locator(`[data-testid="sb-agent-group"][data-session="${doer.id}"]`).getByTestId('sb-recent')
  await expect(r).toHaveText('Recently done (10)')
  const box = await r.boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(40)
  await r.click()
  await expect(home.locator(`[data-testid="sb-agent-group"][data-session="${doer.id}"] [data-testid="sb-recent-list"] [data-testid="sb-task"]`)).toHaveCount(10)
})
