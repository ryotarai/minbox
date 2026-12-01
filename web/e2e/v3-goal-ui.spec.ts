// The person's goals in the UI: one set with "/goal" in the reply box (v3-goal-command has the box
// itself); the goal's "Done when" list is edited in place (add, edit, delete, tick; all ticked: done);
// a task becomes a goal from its menu (its sidebar row).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { api, startAgent } from './v3'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

/** GOAL_UI_SHOTS=<dir>: screenshots of the flow for review. */
async function snap(page: Page, name: string) {
  const dir = process.env.GOAL_UI_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, name + '.png') })
}

const criteriaTexts = (page: Page) => page.getByTestId('criterion').allInnerTexts()

test('a goal set with /goal: it shows in the sidebar; criteria added and edited inline; all ticked is done', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const box = page.getByTestId('composer').getByTestId('composer-text')
  await box.fill('/goal Checkout is fast')
  await snap(page, 'create-goal')
  await page.keyboard.press(`${MOD}+Enter`)
  await expect(box).toHaveValue('')

  // Its row in the sidebar opens it: a free-text goal, no criteria; they can be added on the goal.
  await page.getByTestId('sidebar').getByTestId('sb-task').filter({ hasText: 'Checkout is fast' }).click()
  await expect(page.getByTestId('task-title')).toHaveText('Checkout is fast')
  await page.getByTestId('task-bar').getByTestId('task-progress').click()
  await expect(page.getByTestId('criteria-empty')).toContainText('Done when the goal is met')
  await expect(page.getByTestId('goal-text')).toHaveCount(0) // the title says it all
  const add = page.getByTestId('criterion-add')
  for (const c of ['p95 under 300 ms', 'No N+1 queries', 'Load test passes']) {
    await add.fill(c)
    await add.press('Enter')
  }
  await expect.poll(() => criteriaTexts(page)).toEqual(['p95 under 300 ms', 'No N+1 queries', 'Load test passes'])
  await expect(page.getByTestId('criteria-empty')).toHaveCount(0)

  // Add (↵ adds and keeps the field), edit by double-click and by the pencil, delete.
  await add.fill('Dashboards updated')
  await add.press('Enter')
  await expect(add).toHaveValue('')
  await expect(add).toBeFocused()
  await expect(page.getByTestId('criterion')).toHaveCount(4)
  await page.getByTestId('criterion').nth(0).dblclick()
  const edit = page.getByTestId('criterion-input')
  await expect(edit).toBeFocused()
  await edit.fill('p95 under 250 ms')
  await edit.press('Enter')
  await page.getByTestId('criterion-row').nth(1).hover()
  await page.getByTestId('criterion-row').nth(1).getByTestId('criterion-edit').click()
  await page.getByTestId('criterion-input').fill('No N+1 queries on checkout')
  await page.getByTestId('criterion-input').press('Enter')
  await page.getByTestId('criterion-row').nth(2).hover()
  await page.getByTestId('criterion-row').nth(2).getByTestId('criterion-delete').click()
  await expect(page.getByTestId('criterion')).toHaveCount(3)
  await expect.poll(() => criteriaTexts(page)).toEqual(['p95 under 250 ms', 'No N+1 queries on checkout', 'Dashboards updated'])
  // Saved: the server has the same list, nothing ticked (a double-click edits, it does not tick).
  const id = (await page.getByTestId('task-column').getAttribute('data-task'))!
  await expect
    .poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${id}`)).task.criteria)
    .toEqual([
      { text: 'p95 under 250 ms', done: false },
      { text: 'No N+1 queries on checkout', done: false },
      { text: 'Dashboards updated', done: false },
    ])
  await page.getByTestId('criterion-row').nth(0).hover()
  await snap(page, 'criteria-editing')

  // In the sidebar: a row in Working.
  await page.goto(minbox.url)
  const row = page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${id}"]`)
  await expect(row).toContainText('Checkout is fast')
  await expect(row).toHaveAttribute('data-state', 'work')

  // Ticking every criterion makes it done.
  await row.click()
  await expect(page.getByTestId('task-title')).toHaveText('Checkout is fast')
  await page.getByTestId('task-bar').getByTestId('task-progress').click()
  for (let i = 0; i < 3; i++) {
    await page.getByTestId('criterion').nth(i).click()
    await expect(page.getByTestId('criterion').nth(i)).toHaveAttribute('aria-pressed', 'true')
  }
  await expect(page.getByTestId('task-status')).toHaveValue('done')
  const d = await api(minbox, 'GET', `/api/v3/tasks/${id}`)
  expect(d.task.status).toBe('done')
})

test('a task becomes a goal from its menu; its criteria are added on the goal', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Speed up CI', session_id: a.id })
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  // Its row in the sidebar (a desktop has no Tasks pane).
  const row = page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await row.click({ button: 'right' })
  await page.getByTestId('menu-make-goal').click()
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)).task.kind).toBe('goal')
  // A goal's menu does not offer it again.
  await row.click({ button: 'right' })
  await expect(page.getByTestId('menu-rename-task')).toBeVisible()
  await expect(page.getByTestId('menu-make-goal')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // On the goal: no criteria yet, and the field to add them (the bar's "Done when" unfolds them).
  await row.click()
  await page.getByTestId('task-bar').getByTestId('task-progress').click()
  await expect(page.getByTestId('criteria-empty')).toBeVisible()
  await page.getByTestId('criterion-add').fill('CI under 10 minutes')
  await page.getByTestId('criterion-add').press('Enter')
  await expect(page.getByTestId('criterion')).toHaveText(['CI under 10 minutes'])
  await expect(page.getByTestId('criteria-empty')).toHaveCount(0)
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)).task.criteria).toEqual([{ text: 'CI under 10 minutes', done: false }])
})
