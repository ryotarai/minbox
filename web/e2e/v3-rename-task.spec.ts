// Renaming a task by hand: in the task view's header (double-click the title, the pencil, E / F2; ↵ saves,
// Esc cancels) and on a phone (the task view's header); the sidebar follows a
// rename made elsewhere. The timeline says "Renamed: old → new", and the task is the person's to
// name from then on.
import { expect, test } from './fixtures'
import { api, board, startAgent } from './v3'

async function newTask(minbox: any, projectId: string, title: string) {
  return api(minbox, 'POST', '/api/v3/tasks', { project_id: projectId, title })
}

test('task view: double-click the title to rename, Esc cancels, F2 starts it again; the timeline records it', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'alpha')
  const t = await newTask(minbox, a.project_id, 'Look into login')
  await page.goto(minbox.url + `/#v=task&k=${t.id}`)
  await expect(page.getByTestId('task-title')).toHaveText('Look into login')

  // Esc leaves the title as it was (and stays on the task).
  await page.getByTestId('task-title').dblclick()
  const input = page.getByTestId('task-title-input')
  await expect(input).toBeFocused()
  await input.fill('Never mind')
  await input.press('Escape')
  await expect(page.getByTestId('task-title')).toHaveText('Look into login')
  await expect(page.getByTestId('agent-task-detail')).toBeVisible()

  // ↵ saves.
  await page.getByTestId('task-title').dblclick()
  await input.fill('Fix login redirect loop')
  await input.press('Enter')
  await expect(page.getByTestId('task-title')).toHaveText('Fix login redirect loop')
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)).task.title).toBe('Fix login redirect loop')
  await expect(page.getByTestId('event').filter({ hasText: 'Renamed: Look into login → Fix login redirect loop (you)' })).toBeVisible()
  const d = await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)
  expect(d.task.title_by).toBe('person')

  // F2 starts editing from the keyboard (a bare E does not); the pencil does the same.
  await page.locator('body').click({ position: { x: 5, y: 300 } })
  await page.keyboard.press('e')
  await page.waitForTimeout(200)
  await expect(input).toHaveCount(0)
  await page.keyboard.press('F2')
  await expect(input).toBeFocused()
  await input.fill('Fix the login loop on Safari')
  await input.press('Enter')
  await expect(page.getByTestId('task-title')).toHaveText('Fix the login loop on Safari')
  await page.getByTestId('task-rename').click()
  await expect(input).toHaveValue('Fix the login loop on Safari')
  await input.press('Escape')
})

test('the sidebar follows a rename made elsewhere without a reload', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'alpha')
  const t = await newTask(minbox, a.project_id, 'Gauge thing')
  await page.goto(minbox.url + '/#v=agents')
  const card = page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(card).toContainText('Gauge thing')
  // A rename made elsewhere (the API, as another browser would) shows up without a reload.
  await api(minbox, 'PATCH', `/api/v3/tasks/${t.id}`, { title: 'Renamed elsewhere' })
  await expect(card).toContainText('Renamed elsewhere')
  await expect.poll(async () => (await board(minbox)).tasks.find((x: any) => x.id === t.id)?.title).toBe('Renamed elsewhere')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the task view header renames the task', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'alpha')
    const t = await newTask(minbox, a.project_id, 'Phone task')
    await page.goto(minbox.url + `/#v=task&k=${t.id}`)
    await expect(page.getByTestId('task-title')).toHaveText('Phone task')
    // The header's line ("agent › task", as on a desktop): Rename in its ⋯ (the pencil leaves the line on a phone).
    await expect(page.getByTestId('task-rename')).toBeHidden()
    await page.getByTestId('task-menu').tap()
    await page.getByTestId('menu-rename-task').tap()
    const input = page.getByTestId('task-title-input')
    await expect(input).toBeFocused()
    await input.fill('Phone task, renamed')
    await input.press('Enter')
    await expect(page.getByTestId('task-title')).toHaveText('Phone task, renamed')
    await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)).task.title).toBe('Phone task, renamed')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  })
})
