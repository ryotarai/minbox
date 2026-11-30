// An agent's task list folds the read working tasks that have been still for 24 hours into QUIET FOR
// 24H+, right below DONE TODAY (folded by default, a count, the fold kept). Unread ones, needs-you ones,
// blocked ones and done ones stay where they are however old. New activity or an unread message brings a
// task back. The Inbox folds the same tasks (inboxState isQuiet) inside WORKING: j / k skip them while
// folded; same on a phone.

import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'
import type { Minbox } from './fixtures'
import { agentReply, api, board, say, startAgent, taskNamed } from './v3'

/** Puts the tasks' last activity (their times and their messages') two days back. */
function age(m: Minbox, ids: string[]) {
  const db = readdirSync(m.dataDir).find((f) => f.endsWith('.db'))
  if (!db) throw new Error('no database in ' + m.dataDir)
  const at = Date.now() - 2 * 24 * 3600 * 1000
  const list = ids.map((id) => `'${id}'`).join(',')
  execFileSync('sqlite3', [join(m.dataDir, db)], {
    input: `.timeout 5000
UPDATE tasks SET created_at=${at}, updated_at=${at}, status_at=CASE WHEN status_at IS NULL THEN NULL ELSE ${at} END, done_at=CASE WHEN done_at IS NULL THEN NULL ELSE ${at} END WHERE id IN (${list});
UPDATE messages SET created_at=${at} WHERE id IN (SELECT message_id FROM message_tasks WHERE task_id IN (${list}));
`,
  })
}

async function setup(m: Minbox) {
  const a = await startAgent(m, 'api')
  // Unread: the agent's message about it is not read.
  await say(m, a, 'please fix the gauge reading')
  const unread = await taskNamed(m, /Fix the gauge reading/)
  await agentReply(m, a, /created a task.*gauge/)
  const mk = async (title: string, status?: string) => {
    const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
    if (status) await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, { status })
    return t
  }
  const quiet1 = await mk('Old read chore one')
  const quiet2 = await mk('Old read chore two')
  const needs = await mk('Old pick a color', 'needs_you')
  const blocked = await mk('Old wait for CI', 'blocked')
  const done = await mk('Old finished chore', 'done')
  const fresh = await mk('Fresh read chore')
  age(m, [unread.id, quiet1.id, quiet2.id, needs.id, blocked.id, done.id])
  const b = await board(m)
  const of = (id: string) => b.tasks.find((t: any) => t.id === id)
  expect(of(unread.id).unread).toBeGreaterThan(0)
  for (const t of [quiet1, quiet2, needs, blocked, done]) expect(of(t.id).unread).toBe(0)
  expect(Date.now() - Date.parse(of(quiet1.id).last_activity)).toBeGreaterThan(24 * 3600 * 1000)
  return { a, unread, quiet1, quiet2, needs, blocked, done, fresh }
}

test('quiet for 24h+: old read working tasks fold below DONE TODAY; unread, needs-you, blocked and done ones stay; activity brings one back', async ({ page, minbox }) => {
  const { a, unread, quiet1, quiet2, needs, blocked, done, fresh } = await setup(minbox)
  // A recent done one, so DONE TODAY shows above the fold.
  const justDone = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Just finished', session_id: a.id })
  await api(minbox, 'PATCH', `/api/v3/tasks/${justDone.id}`, { status: 'done' })

  await page.setViewportSize({ width: 1050, height: 900 }) // a tablet: the agent's Tasks pane (a desktop lists them in the sidebar)
  // The fresh task open beside the list (not the stream, which would read the unread message).
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${fresh.id}`)
  const list = page.getByTestId('tasks-pane').getByTestId('agent-tasks')
  const fold = list.getByTestId('agent-tasks-quiet')
  const rowOf = (id: string) => list.locator(`[data-testid="agent-task"][data-task="${id}"]`)

  // Folded, with its count; its rows hidden.
  await expect(fold.locator('summary')).toContainText('QUIET FOR 24H+ 2')
  await expect(fold).not.toHaveAttribute('open', '')
  for (const t of [quiet1, quiet2]) {
    await expect(fold.locator(`[data-task="${t.id}"]`)).toHaveCount(1)
    await expect(rowOf(t.id)).toBeHidden()
  }
  // The rest stay in place, however old.
  await expect(list.locator('.v-sec').first()).toContainText('OPEN TASKS 3')
  for (const t of [unread, needs, fresh]) {
    await expect(rowOf(t.id)).toBeVisible()
    await expect(fold.locator(`[data-task="${t.id}"]`)).toHaveCount(0)
  }
  await expect(list.getByTestId('agent-tasks-blocked').locator(`[data-task="${blocked.id}"]`)).toBeVisible()
  await expect(list.locator('details.v-donelist').locator(`[data-task="${done.id}"]`)).toHaveCount(1)
  await expect(fold.locator(`[data-task="${done.id}"]`)).toHaveCount(0)

  // Right below DONE TODAY, above EARLIER THIS WEEK.
  const order = await list.evaluate((el) => {
    const rec = el.querySelector('[data-testid="agent-tasks-recent"]')!
    const q = el.querySelector('[data-testid="agent-tasks-quiet"]')!
    const det = el.querySelector('details.v-donelist')!
    return rec.nextElementSibling === q && q.nextElementSibling === det
  })
  expect(order).toBe(true)

  // A click opens it (kept across a reload), again folds it.
  await fold.locator('summary').click()
  await expect(rowOf(quiet1.id)).toBeVisible()
  await expect(rowOf(quiet2.id)).toBeVisible()
  await page.reload()
  await expect(rowOf(quiet1.id)).toBeVisible()
  await fold.locator('summary').click()
  await expect(rowOf(quiet1.id)).toBeHidden()
  await expect(fold.locator('summary')).toContainText('QUIET FOR 24H+ 2')

  // New activity: back to OPEN TASKS.
  await api(minbox, 'PATCH', `/api/v3/tasks/${quiet1.id}`, { summary: 'Picked up again' })
  await expect(rowOf(quiet1.id)).toBeVisible()
  await expect(fold.locator(`[data-task="${quiet1.id}"]`)).toHaveCount(0)
  await expect(fold.locator('summary')).toContainText('QUIET FOR 24H+ 1')
  await expect(list.locator('.v-sec').first()).toContainText('OPEN TASKS 4')

  // A fresh task folds once 24 hours have passed (the minute timer), with no new data.
  await page.clock.install()
  await page.reload()
  await expect(fold.locator('summary')).toContainText('QUIET FOR 24H+ 1')
  await page.clock.fastForward('24:01:00')
  // fresh is selected (open beside the list): it does not fold under the person; quiet1 does.
  await expect(fold.locator('summary')).toContainText('QUIET FOR 24H+ 2')
  await expect(fold.locator(`[data-task="${quiet1.id}"]`)).toHaveCount(1)
  await expect(rowOf(fresh.id)).toBeVisible()
})

test('quiet for 24h+ in the Inbox: the same tasks fold inside WORKING; j / k skip them folded; a phone has the fold too', async ({ page, minbox }) => {
  const { unread, quiet1, quiet2, needs, blocked, fresh } = await setup(minbox)
  await page.setViewportSize({ width: 1050, height: 900 }) // a tablet: the agent's Tasks pane (a desktop lists them in the sidebar)
  await page.goto(minbox.url + '/')
  const work = page.getByTestId('inbox-group-work')
  const toggle = work.getByTestId('inbox-quiet-toggle')
  const row = (id: string) => page.locator(`[data-testid="inbox-card"][data-task="${id}"]`)
  const quietIds = [quiet1.id, quiet2.id]

  // Folded, with its count; the rest stay in their groups however old.
  await expect(toggle).toContainText('Quiet for 24h+ · 2')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  for (const id of quietIds) await expect(row(id)).toHaveCount(0)
  await expect(work.locator(`[data-testid="inbox-card"][data-task="${unread.id}"]`)).toBeVisible()
  await expect(work.locator(`[data-testid="inbox-card"][data-task="${fresh.id}"]`)).toBeVisible()
  await expect(page.getByTestId('inbox-group-needs').locator(`[data-task="${needs.id}"]`)).toBeVisible()
  await expect(page.getByTestId('inbox-group-wait').locator(`[data-task="${blocked.id}"]`)).toBeVisible()

  // Folded: j to the end never selects a quiet one.
  const sel = () => page.getByTestId('inbox-detail').getAttribute('data-task')
  const n = await page.locator('[data-testid="inbox-card"], [data-testid="inbox-request-card"]').count()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  for (let i = 0; i < n + 2; i++) {
    await page.keyboard.press('j')
    await expect(page.getByTestId('inbox-detail')).toBeVisible()
    expect(quietIds).not.toContain(await sel())
  }
  // Open: j reaches them; k comes back up out of the fold.
  await toggle.click()
  for (const id of quietIds) await expect(row(id)).toBeVisible()
  await row(fresh.id).click()
  const seen: (string | null)[] = []
  for (let i = 0; i < n + 2; i++) {
    await page.keyboard.press('j')
    seen.push(await sel())
  }
  expect(seen.filter((id) => id && quietIds.includes(id))).toHaveLength(2)
  // New activity: out of the fold.
  await toggle.click()
  await api(minbox, 'PATCH', `/api/v3/tasks/${quiet1.id}`, { summary: 'Picked up again' })
  await expect(row(quiet1.id)).toBeVisible()
  // (1, or 2 once walking the rows has read the gauge's message: read and old, it is quiet too.)
  await expect(toggle).toContainText(/Quiet for 24h\+ · [12]$/)

  // A phone: the fold, folded, a tap opens it.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/')
  const ptoggle = page.getByTestId('inbox-quiet-toggle')
  await expect(ptoggle).toContainText(/Quiet for 24h\+ · [12]$/)
  await expect(row(quiet2.id)).toHaveCount(0)
  await ptoggle.click()
  await expect(row(quiet2.id)).toBeVisible()
})

