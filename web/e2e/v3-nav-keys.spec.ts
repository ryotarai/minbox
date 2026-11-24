// The keys to All agents and the Inbox (⌥A, ⌥I by default; Settings › Keyboard), and the keyboard in
// All agents' task list: opened by its key, the first task is selected; j / k move down / up, h / l to
// the first task of the previous / next section (OPEN TASKS, RECENTLY DONE…), Enter opens the task (as
// a click), Esc drops the selection. None of it while typing in the reply box. Both are in ⌘K with
// their keys, and in the keyboard help.
import { expect, test } from './fixtures'
import { api, startAgent, type Agent } from './v3'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

async function setup(minbox: Parameters<typeof startAgent>[0]) {
  const a = await startAgent(minbox, 'api')
  const b = await startAgent(minbox, 'web')
  const task = (ag: Agent, title: string) => api(minbox, 'POST', '/api/v3/tasks', { project_id: ag.project_id, title, session_id: ag.id })
  const one = await task(a, 'Fix the gauge reading')
  const two = await task(b, 'Restyle the login page')
  const three = await task(a, 'Tune the cache')
  const done = await task(b, 'Ship the footer')
  await api(minbox, 'PATCH', `/api/v3/tasks/${done.id}`, { status: 'done' })
  return { one, two, three, done }
}

test('⌥A opens All agents on its first task; j / k, h / l move; Enter opens; Esc clears; ⌥I opens the Inbox', async ({ page, minbox }) => {
  const { done } = await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/')
  await expect(page.getByTestId('inbox')).toBeVisible()

  // ⌥A: All agents, the first task selected (with the keyboard's ring).
  await page.keyboard.press('Alt+KeyA')
  await expect(page).toHaveURL(/#v=alltasks$/)
  const list = page.getByTestId('tasks-pane').getByTestId('agent-tasks')
  const rows = list.locator('[data-testid="agent-task"]')
  await expect(rows).toHaveCount(4)
  const ids = await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.task!))
  expect(ids[3]).toBe(done.id)
  const cur = list.locator('[data-cursor="true"]')
  await expect(cur).toHaveCount(1)
  await expect(cur).toHaveAttribute('data-task', ids[0])
  await expect(cur).toHaveClass(/\bsel\b/)
  await expect(cur).toHaveClass(/\bkb\b/)

  // j / k: down and up, stopping at the ends.
  await page.keyboard.press('j')
  await expect(cur).toHaveAttribute('data-task', ids[1])
  await page.keyboard.press('j')
  await expect(cur).toHaveAttribute('data-task', ids[2])
  await page.keyboard.press('k')
  await expect(cur).toHaveAttribute('data-task', ids[1])
  await page.keyboard.press('k')
  await page.keyboard.press('k')
  await expect(cur).toHaveAttribute('data-task', ids[0])
  // l / h: the next / previous section (OPEN TASKS ↔ RECENTLY DONE), its first task.
  await page.keyboard.press('j')
  await page.keyboard.press('l')
  await expect(cur).toHaveAttribute('data-task', done.id)
  await page.keyboard.press('l')
  await expect(cur).toHaveAttribute('data-task', done.id)
  await page.keyboard.press('h')
  await expect(cur).toHaveAttribute('data-task', ids[0])
  // Nothing opened by moving.
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(page.getByTestId('all-agents-empty')).toBeVisible()

  // Esc: the selection goes, All agents stays (a second Esc is the page's: back).
  await page.keyboard.press('Escape')
  await expect(cur).toHaveCount(0)
  await expect(page).toHaveURL(/#v=alltasks$/)

  // Enter: the task opens, as a click on its row.
  await page.keyboard.press('j')
  await expect(cur).toHaveAttribute('data-task', ids[0])
  await page.keyboard.press('j')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${ids[1]}$`))
  const view = page.locator('.v-main').getByTestId('all-agents-view')
  await expect(view).toHaveAttribute('data-detail', ids[1])
  await expect(list.locator(`[data-task="${ids[1]}"]`)).toHaveAttribute('aria-current', 'true')

  // Typing in the reply box: the letters are text, nothing moves or opens.
  const box = view.getByTestId('task-composer').getByTestId('composer-text')
  await box.click()
  await box.pressSequentially('hjkl gai')
  await expect(box).toHaveValue('hjkl gai')
  await page.keyboard.press('Enter')
  await expect(cur).toHaveAttribute('data-task', ids[1])
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${ids[1]}$`))
  // ⌥I and ⌥A while typing: not the shortcuts.
  await page.keyboard.press('Alt+KeyI')
  await page.keyboard.press('Alt+KeyA')
  await page.waitForTimeout(200)
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${ids[1]}$`))
  await box.fill('')
  await box.blur()

  // ⌥I: the Inbox.
  await page.keyboard.press('Alt+KeyI')
  await expect(page.getByTestId('inbox')).toBeVisible()
  await expect(page).not.toHaveURL(/v=alltasks/)
  // Bare h j k l on the Inbox do nothing.
  const url = page.url()
  for (const k of ['h', 'j', 'k', 'l']) await page.keyboard.press(k)
  await page.waitForTimeout(200)
  expect(page.url()).toBe(url)

  // ⌥A from there again: All agents, the first task selected again.
  await page.keyboard.press('Alt+KeyA')
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(cur).toHaveAttribute('data-task', ids[0])
})

test('⌘K lists Open All agents and Open Inbox with their keys; the help shows them', async ({ page, minbox }) => {
  await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/')
  await expect(page.getByTestId('inbox')).toBeVisible()
  const alt = process.platform === 'darwin' ? '⌥' : 'Alt+'

  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('palette-input').fill('>all agents')
  const item = page.locator('[data-testid="palette-item"][data-id="all-agents"]')
  await expect(item).toContainText('Open All agents')
  await expect(item).toContainText(alt + 'A')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#v=alltasks$/)
  const list = page.getByTestId('tasks-pane').getByTestId('agent-tasks')
  const first = await list.locator('[data-testid="agent-task"]').first().getAttribute('data-task')
  await expect(list.locator('[data-cursor="true"]')).toHaveAttribute('data-task', first!)
  expect(first).toBeTruthy()

  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('palette-input').fill('>inbox')
  const inbox = page.locator('[data-testid="palette-item"][data-id="inbox"]')
  await expect(inbox).toContainText(alt + 'I')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('inbox')).toBeVisible()

  // The help lists both keys and the list's moves.
  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('palette-input').fill('>keyboard shortcuts')
  await page.keyboard.press('Enter')
  const help = page.getByTestId('help-dialog')
  await expect(help).toBeVisible()
  await expect(help).toContainText(alt + 'A')
  await expect(help).toContainText(alt + 'I')
  await expect(help).toContainText('J / K')
  await expect(help).toContainText('H / L')
})
