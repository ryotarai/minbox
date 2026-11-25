// A task list folds the read working tasks that have been still for 24 hours into QUIET FOR 24H+, right
// below RECENTLY DONE (folded by default, a count, the fold kept). Unread ones, needs-you ones, blocked
// ones and done ones stay where they are however old. New activity or an unread message brings a task
// back. The keyboard (All agents) skips the folded rows. Same on a phone (the Tasks tab).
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

test('quiet for 24h+: old read working tasks fold below RECENTLY DONE; unread, needs-you, blocked and done ones stay; activity brings one back', async ({ page, minbox }) => {
  const { a, unread, quiet1, quiet2, needs, blocked, done, fresh } = await setup(minbox)
  // A recent done one, so RECENTLY DONE shows above the fold.
  const justDone = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Just finished', session_id: a.id })
  await api(minbox, 'PATCH', `/api/v3/tasks/${justDone.id}`, { status: 'done' })

  await page.setViewportSize({ width: 1600, height: 900 })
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

  // Right below RECENTLY DONE, above DONE THIS WEEK.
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

test('quiet for 24h+: the keyboard skips the folded rows (All agents), and a phone has the fold too', async ({ page, minbox }) => {
  const { quiet1, quiet2 } = await setup(minbox)
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto(minbox.url + '/#v=alltasks')
  const list = page.getByTestId('tasks-pane').getByTestId('agent-tasks')
  const fold = list.getByTestId('agent-tasks-quiet')
  await expect(fold.locator('summary')).toContainText('QUIET FOR 24H+')
  const cursorAt = () => list.locator('[data-cursor="true"]').getAttribute('data-task')
  const quietIds = [quiet1.id, quiet2.id]
  const n = await list.getByTestId('agent-task').count()

  // Folded: j to the end never lands on a quiet row.
  for (let i = 0; i < n + 2; i++) {
    await page.keyboard.press('j')
    await expect(list.locator('[data-cursor="true"]')).toHaveCount(1)
    expect(quietIds).not.toContain(await cursorAt())
  }
  // Open: the last row shown is a quiet one (DONE THIS WEEK stays folded).
  await fold.locator('summary').click()
  for (let i = 0; i < n + 2; i++) await page.keyboard.press('j')
  await expect.poll(cursorAt).toBe(await fold.getByTestId('agent-task').last().getAttribute('data-task'))
  // h to the section before, l back to the fold's first row.
  await page.keyboard.press('h')
  expect(quietIds).not.toContain(await cursorAt())
  await page.keyboard.press('l')
  await expect.poll(cursorAt).toBe(await fold.getByTestId('agent-task').first().getAttribute('data-task'))
  // Folded again for the phone part.
  await fold.locator('summary').click()

  // A phone: the Tasks tab (All agents) has the fold, folded, a tap opens it.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/#v=alltasks')
  const plist = page.getByTestId('all-agents-view').getByTestId('all-agents-list').getByTestId('agent-tasks')
  const pfold = plist.getByTestId('agent-tasks-quiet')
  // (2, or 3 once the merged stream has read the gauge's message.)
  await expect(pfold.locator('summary')).toContainText(/QUIET FOR 24H\+ [23]/)
  await expect(plist.locator(`[data-testid="agent-task"][data-task="${quiet1.id}"]`)).toBeHidden()
  await pfold.locator('summary').click()
  for (const id of quietIds) await expect(plist.locator(`[data-testid="agent-task"][data-task="${id}"]`)).toBeVisible()
})
