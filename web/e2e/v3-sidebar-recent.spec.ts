// The Agent view's "Recent (N)" fold (web/src/v3/SidebarTree.tsx: RecentFold): at the end of each agent's
// tasks, every task of the agent the filter hides, any status (done, Working, Blocked, Needs you, Later with
// its own mark), with something in the last 7 days (done: when it was done; Later: the later of its last
// activity and when it was set aside; else its last activity), newest first, at most 10. Folded by default;
// open or folded is kept per agent in this browser. Not shown when there are none, and never a second copy
// of a row the list already shows. An agent with no task shown gets the fold right under it.
// SIDEBAR_RECENT_SHOTS=<dir> saves it open in light and dark.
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

/** Sets when each task was last touched (and done, for a done one), so many hours ago: the task and the
 *  messages on it. */
function hoursAgo(m: Minbox, hours: Record<string, number>) {
  const db = readdirSync(m.dataDir).find((f) => f.endsWith('.db'))
  if (!db) throw new Error('no database in ' + m.dataDir)
  const sql = Object.entries(hours)
    .map(([id, h]) => {
      const at = Date.now() - h * HOUR
      return (
        `UPDATE tasks SET done_at=CASE WHEN status='done' THEN ${at} ELSE done_at END, updated_at=${at}, status_at=${at} WHERE id='${id}';\n` +
        `UPDATE messages SET created_at=${at} WHERE id IN (SELECT message_id FROM message_tasks WHERE task_id='${id}');`
      )
    })
    .join('\n')
  execFileSync('sqlite3', [join(m.dataDir, db)], { input: `.timeout 5000\n${sql}\n` })
}

/** doer: one working task (shown), one blocked an hour ago and one blocked 9 days ago, one untouched for 9
 *  days but set aside now (Later), 12 done ones of the week (Done 1 the newest … Done 12) and one done 8
 *  days ago; idle: no open task, two done ones; fresh: one working task, nothing else. */
async function seed(m: Minbox) {
  const doer = await startAgent(m, 'doer')
  const idle = await startAgent(m, 'idle', 'idle')
  const fresh = await startAgent(m, 'fresh', 'fresh')
  const open = await task(m, doer, 'Open chore')
  const freshTask = await task(m, fresh, 'Fresh chore')
  const blocked = await task(m, doer, 'Blocked chore', 'blocked')
  const blockedOld = await task(m, doer, 'Blocked long ago', 'blocked')
  const aside = await task(m, doer, 'Set aside chore')
  await api(m, 'POST', '/api/v3/later', { kind: 'task', id: aside })
  const hours: Record<string, number> = { [blocked]: 1, [blockedOld]: 9 * 24, [aside]: 9 * 24 }
  const done: string[] = []
  for (let i = 1; i <= 12; i++) {
    const id = await task(m, doer, `Done ${i}`, 'done')
    done.push(id)
    hours[id] = i * 10 // Done 1: 10 h ago … Done 12: 120 h (5 days) ago
  }
  const doneOld = await task(m, doer, 'Done long ago', 'done')
  hours[doneOld] = 8 * 24
  const i1 = await task(m, idle, 'Idle done A', 'done')
  const i2 = await task(m, idle, 'Idle done B', 'done')
  hours[i1] = 30
  hours[i2] = 2
  hoursAgo(m, hours)
  return { doer, idle, fresh, freshTask, open,blocked, blockedOld, aside, done, doneOld }
}

const sb = (page: Page) => page.getByTestId('sidebar')
const group = (page: Page, a: Agent) => sb(page).locator(`[data-testid="sb-agent-group"][data-session="${a.id}"]`)
const recent = (page: Page, a: Agent) => group(page, a).getByTestId('sb-recent')
const foldRows = (page: Page, a: Agent) => group(page, a).locator('[data-testid="sb-recent-list"] [data-testid="sb-task"]')
const recentTitles = (page: Page, a: Agent) => foldRows(page, a).locator('.sb-tt').allInnerTexts()
const row = (page: Page, id: string) => sb(page).locator(`[data-testid="sb-task"][data-task="${id}"]`)
const doneN = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `Done ${from + i}`)
/** The default filter (Needs you, Working, Unread) hides Blocked, Later and read done tasks: the newest ten. */
const DEFAULT_TEN = ['Set aside chore', 'Blocked chore', ...doneN(1, 8)]
const pick = (page: Page, g: string, value: string) => sb(page).getByTestId(g).locator(`button[data-value="${value}"]`)

async function setFilter(page: Page, state: string, on: boolean) {
  await sb(page).getByTestId('sb-filter').click()
  const box = page.getByTestId('sb-filter-' + state)
  if (on) await box.check()
  else await box.uncheck()
  await page.keyboard.press('Escape')
}

test('Recent: every hidden task of the week, any status, newest first, at most 10; folded by default, kept across a reload', async ({ page, minbox }) => {
  const { doer, idle, fresh, blockedOld, doneOld } = await seed(minbox)
  await page.setViewportSize({ width: 1400, height: 1000 })
  await page.goto(minbox.url)
  // The default filter shows the working task only.
  await expect(group(page, doer).locator('[data-testid="sb-task"] .sb-tt')).toHaveText(['Open chore'])
  // The fold, last in the agent, folded, with its count (the 14 of the week capped at 10).
  const r = recent(page, doer)
  await expect(r).toHaveText('Recent (10)')
  await expect(r).toHaveAttribute('aria-expanded', 'false')
  await expect(r).toHaveAttribute('aria-label', 'Recent (10), doer')
  await expect(group(page, doer).getByTestId('sb-recent-list')).toHaveCount(0)
  // None for an agent with nothing hidden.
  await expect(recent(page, fresh)).toHaveCount(0)
  // An agent with no task shown: no fold chevron of its own, but its Recent right under it.
  await expect(group(page, idle).getByTestId('sb-agent-fold')).toHaveCount(0)
  await expect(recent(page, idle)).toHaveText('Recent (2)')

  await r.click()
  await expect(r).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => recentTitles(page, doer)).toEqual(DEFAULT_TEN)
  // The list's own rows, each with its own mark: Later, Blocked, Done.
  const rows = foldRows(page, doer)
  await expect(rows.nth(0)).toHaveAttribute('data-state', 'later')
  await expect(rows.nth(0).getByTestId('sb-task-icon')).toHaveAttribute('aria-label', /^Later, /)
  await expect(rows.nth(1)).toHaveAttribute('data-state', 'wait')
  await expect(rows.nth(1).getByTestId('sb-task-icon')).toHaveAttribute('aria-label', 'Blocked')
  await expect(rows.nth(2)).toHaveAttribute('data-state', 'done')
  await expect(rows.nth(2).getByTestId('sb-task-icon')).toHaveAttribute('aria-label', 'Done')
  // Rich density: the time on line 1.
  await expect(rows.nth(2).getByTestId('sb-task-time')).toHaveText(/h$/)
  // Out of the 7 days: not in it (nor anywhere in the list).
  await expect(row(page, blockedOld)).toHaveCount(0)
  await expect(row(page, doneOld)).toHaveCount(0)
  // The idle agent's fold stays folded (each agent its own).
  await expect(recent(page, idle)).toHaveAttribute('aria-expanded', 'false')

  if (shots) {
    await recent(page, idle).click()
    await page.mouse.move(1300, 500) // no hover in the shots
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
      await sb(page).screenshot({ path: join(shots, `recent-all-${theme}.png`) })
    }
    await pick(page, 'sb-density', 'compact').click()
    await page.mouse.move(1300, 500)
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
      await sb(page).screenshot({ path: join(shots, `recent-all-compact-${theme}.png`) })
    }
    await pick(page, 'sb-density', 'rich').click()
    await recent(page, idle).click()
  }

  await page.reload()
  await expect(recent(page, doer)).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => recentTitles(page, doer)).toEqual(DEFAULT_TEN)
  await expect(recent(page, idle)).toHaveAttribute('aria-expanded', 'false')
  // Compact density: the same fold.
  await pick(page, 'sb-density', 'compact').click()
  await expect.poll(() => recentTitles(page, doer)).toEqual(DEFAULT_TEN)
  // Folded again, kept too.
  await recent(page, doer).click()
  await expect(group(page, doer).getByTestId('sb-recent-list')).toHaveCount(0)
  await page.reload()
  await expect(recent(page, doer)).toHaveAttribute('aria-expanded', 'false')
})

test('Working off in the filter: the working tasks go into Recent; what the filter shows is never in it too', async ({ page, minbox }) => {
  const { doer, fresh, freshTask, open, blocked, aside, done } = await seed(minbox)
  await page.setViewportSize({ width: 1400, height: 1000 })
  await page.goto(minbox.url)
  await recent(page, doer).click()
  await setFilter(page, 'working', false)
  // The working task, by its last activity (its creation, just before the one set aside now), with its Working mark; the
  // agent shows no task, the fold right under it.
  await expect(group(page, doer).locator('[data-testid="sb-task"]:not([data-testid="sb-recent-list"] *)')).toHaveCount(0)
  await expect.poll(() => recentTitles(page, doer)).toEqual(['Set aside chore', 'Open chore', 'Blocked chore', ...doneN(1, 7)])
  await expect(foldRows(page, doer).nth(1)).toHaveAttribute('data-state', 'work')
  await expect(foldRows(page, doer).nth(1).getByTestId('sb-task-icon')).toHaveAttribute('aria-label', 'Working')
  // The page opens on fresh's stream: its working task stays listed though the filter hides it now (what
  // the person looks at stays), once, so no fold for it.
  await expect(row(page, freshTask)).toHaveCount(1)
  await expect(recent(page, fresh)).toHaveCount(0)
  // Blocked on: listed with the tasks, out of the fold.
  await setFilter(page, 'waiting', true)
  await expect(group(page, doer).getByTestId('sb-recent-list').locator(`[data-task="${blocked}"]`)).toHaveCount(0)
  await expect(row(page, blocked)).toHaveCount(1)
  // Everything on: no fold at all, each task once.
  for (const s of ['working', 'later', 'done']) await setFilter(page, s, true)
  await expect(recent(page, doer)).toHaveCount(0)
  await expect(recent(page, fresh)).toHaveCount(0)
  for (const id of [open, blocked, aside, ...done]) await expect(row(page, id)).toHaveCount(1)
  // Back to the default: the fold back as it was left (open).
  await sb(page).getByTestId('sb-filter').click()
  await page.getByTestId('sb-filter-reset').click()
  await page.keyboard.press('Escape')
  await expect(recent(page, doer)).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => recentTitles(page, doer)).toEqual(DEFAULT_TEN)
  for (const id of [open, blocked, aside, ...done.slice(0, 8)]) await expect(row(page, id)).toHaveCount(1)
})

test('a row opened from the fold stays in it, once, selected; the fold folded keeps the open task listed', async ({ page, minbox }) => {
  const { doer, done } = await seed(minbox)
  await page.setViewportSize({ width: 1400, height: 1000 })
  await page.goto(minbox.url)
  await recent(page, doer).click()
  await group(page, doer).getByTestId('sb-recent-list').locator(`[data-task="${done[2]}"]`).click()
  await expect(page).toHaveURL(new RegExp(`k=${done[2]}`))
  await expect(row(page, done[2])).toHaveCount(1)
  await expect(group(page, doer).getByTestId('sb-recent-list').locator(`[data-task="${done[2]}"]`)).toHaveAttribute('aria-current', 'true')
  await expect(recent(page, doer)).toHaveText('Recent (10)')
  // Folded: the open task stays listed with the tasks (what the person looks at stays), once.
  await recent(page, doer).click()
  await expect(row(page, done[2])).toHaveCount(1)
  await expect(row(page, done[2])).toHaveAttribute('aria-current', 'true')
  await expect(recent(page, doer)).toHaveText('Recent (9)')
})

test('from the keyboard: the fold is a button that says its count and whether it is open', async ({ page, minbox }) => {
  const { doer } = await seed(minbox)
  await page.setViewportSize({ width: 1400, height: 1000 })
  await page.goto(minbox.url)
  const r = recent(page, doer)
  await expect(page.getByRole('button', { name: 'Recent (10), doer' })).toHaveCount(1)
  // Tab from the agent's last task lands on it.
  await group(page, doer).locator('[data-testid="sb-task"]').last().focus()
  await page.keyboard.press('Tab')
  await expect(r).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(r).toHaveAttribute('aria-expanded', 'true')
  await expect(r).toHaveAttribute('aria-controls', `sb-recent-${doer.id}`)
  await expect(page.getByRole('group', { name: 'Recent, doer' }).getByTestId('sb-task')).toHaveCount(10)
  // Tab goes into its rows; Space opens one.
  await page.keyboard.press('Tab')
  await expect(foldRows(page, doer).first()).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page).toHaveURL(/k=tsk_/)
  await r.focus()
  await page.keyboard.press('Space')
  await expect(r).toHaveAttribute('aria-expanded', 'false')
})

test('phone Agents list: the same fold, any status', async ({ page, minbox }) => {
  const { doer } = await seed(minbox)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/#v=agents')
  const home = page.getByTestId('phone-agents-tree')
  const g = home.locator(`[data-testid="sb-agent-group"][data-session="${doer.id}"]`)
  const r = g.getByTestId('sb-recent')
  await expect(r).toHaveText('Recent (10)')
  const box = await r.boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(40)
  await r.click()
  await expect.poll(() => g.locator('[data-testid="sb-recent-list"] [data-testid="sb-task"] .sb-tt').allInnerTexts()).toEqual(DEFAULT_TEN)
})
