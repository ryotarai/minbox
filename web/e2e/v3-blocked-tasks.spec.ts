// An agent's Tasks list keeps its blocked tasks out of OPEN TASKS: they wait on something outside the
// person, so they sit in their own BLOCKED TASKS section right below (with a count), foldable, the fold
// kept across reloads; with none blocked the section is not there. Same on a phone (the sheet's Tasks tab).
import { expect, test } from './fixtures'
import { api, say, startAgent, taskNamed } from './v3'

test('blocked tasks: their own foldable section below OPEN TASKS, the fold kept across a reload', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const working = await taskNamed(minbox, /Fix the gauge reading/)
  const mk = async (title: string, status: string) => {
    const t = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
    await api(minbox, 'PATCH', `/api/v3/tasks/${t.id}`, { status })
    return t
  }
  const needs = await mk('Pick a color', 'needs_you')
  const b1 = await mk('Wait for CI', 'blocked')
  const b2 = await mk('Wait for the review', 'blocked')

  await page.setViewportSize({ width: 390, height: 844 }) // a phone: the agent's sheet lists its tasks (a desktop and a tablet list them in the sidebar)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&tab=tasks`)
  const list = page.getByTestId('agent-side').getByTestId('agent-tasks')
  const section = list.getByTestId('agent-tasks-blocked')
  const rowOf = (id: string) => list.locator(`[data-testid="agent-task"][data-task="${id}"]`)

  await expect(list.locator('.v-sec').first()).toContainText('OPEN TASKS 2')
  await expect(section.locator('summary')).toContainText('BLOCKED TASKS 2')
  await expect(section.getByTestId('agent-task')).toHaveCount(2)
  for (const t of [b1, b2]) await expect(section.locator(`[data-task="${t.id}"]`)).toBeVisible()
  for (const t of [working, needs]) {
    await expect(rowOf(t.id)).toBeVisible()
    await expect(section.locator(`[data-task="${t.id}"]`)).toHaveCount(0)
  }
  // Right below OPEN TASKS: after every open row.
  const after = await list.evaluate((el) => {
    const sec = el.querySelector('[data-testid="agent-tasks-blocked"]')!
    const open = [...el.querySelectorAll('[data-testid="agent-task"]')].filter((r) => !sec.contains(r))
    return open.length === 2 && open.every((r) => !!(r.compareDocumentPosition(sec) & Node.DOCUMENT_POSITION_FOLLOWING))
  })
  expect(after).toBe(true)
  // A blocked row looks as before: the full card with its status.
  await expect(rowOf(b1.id)).toHaveAttribute('data-status', 'blocked')
  await expect(rowOf(b1.id)).toContainText('Blocked')

  // Folded, it stays folded after a reload; unfolded again, too.
  await section.locator('summary').click()
  await expect(rowOf(b1.id)).toBeHidden()
  await expect(section.locator('summary')).toContainText('BLOCKED TASKS 2')
  await page.reload()
  await expect(section.locator('summary')).toContainText('BLOCKED TASKS 2')
  await expect(rowOf(b1.id)).toBeHidden()
  await section.locator('summary').click()
  await expect(rowOf(b1.id)).toBeVisible()
  await page.reload()
  await expect(rowOf(b2.id)).toBeVisible()

  // On a phone: the sheet's Tasks tab has the same sections.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&tab=tasks`)
  const sheet = page.getByTestId('agent-side')
  await expect(sheet.getByTestId('agent-tasks-blocked').locator('summary')).toContainText('BLOCKED TASKS 2')
  await expect(sheet.getByTestId('agent-tasks').locator('.v-sec').first()).toContainText('OPEN TASKS 2')

  // None blocked: no section.
  await page.setViewportSize({ width: 390, height: 844 }) // a phone: the agent's sheet lists its tasks (a desktop and a tablet list them in the sidebar)
  for (const t of [b1, b2]) await api(minbox, 'PATCH', `/api/v3/tasks/${t.id}`, { status: 'working' })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&tab=tasks`)
  await expect(list.locator('.v-sec').first()).toContainText('OPEN TASKS 4')
  await expect(section).toHaveCount(0)
})
