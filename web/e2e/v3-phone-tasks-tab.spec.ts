// The phone's bottom tabs: Inbox · Tasks · Agents · Chief. Tasks, second, opens All agents (every
// agent's tasks, as ⌃⌥A on a desktop): on while it shows (not on an agent's stream nor Chief's); a task
// there opens in All agents, back returns to the list. No Search tab: the Inbox's and the Agents tab's
// headers have a search button.
import { test, expect } from './fixtures'
import { api, startAgent } from './v3'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('the Tasks tab opens All agents, is on there, and a task in it opens; Search is a header button', async ({ page, minbox: m }) => {
  const a = await startAgent(m, 'api')
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the gauge reading', session_id: a.id })
  await page.goto(m.url)
  const tabs = page.getByTestId('phone-tabs').locator(':scope > button')
  expect(await tabs.evaluateAll((bs) => bs.map((b) => b.getAttribute('data-testid')))).toEqual(['tab-inbox', 'tab-tasks', 'tab-agents', 'tab-chief'])
  const tasksTab = page.getByTestId('tab-tasks')
  await expect(tasksTab).toHaveText('Tasks')
  await expect(tasksTab).not.toHaveClass(/\bon\b/)

  await tasksTab.tap()
  await expect(page).toHaveURL(/#v=alltasks$/)
  const view = page.getByTestId('all-agents-view')
  const row = view.getByTestId('all-agents-list').locator(`[data-testid="agent-task"][data-task="${t.id}"]`)
  await expect(row).toBeVisible()
  await expect(tasksTab).toHaveClass(/\bon\b/)
  await expect(page.getByTestId('tab-agents')).not.toHaveClass(/\bon\b/)
  await expect(page.getByTestId('tab-inbox')).not.toHaveClass(/\bon\b/)

  // A task: shown in All agents (the tab stays on); back: the list again.
  await row.tap()
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${t.id}$`))
  await expect(view.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(tasksTab).toHaveClass(/\bon\b/)
  await view.getByTestId('back').tap()
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(row).toBeVisible()

  // An agent's stream: Agents on, Tasks off.
  await page.getByTestId('tab-agents').tap()
  await page.locator(`[data-testid="agent-row"][data-session="${a.id}"]`).tap()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  await expect(page.getByTestId('tab-agents')).toHaveClass(/\bon\b/)
  await expect(tasksTab).not.toHaveClass(/\bon\b/)

  // Search: from the Inbox's header and the Agents tab's.
  await page.getByTestId('tab-inbox').tap()
  await page.getByTestId('phone-search').tap()
  await expect(page.getByTestId('search-input')).toBeVisible()
  await page.getByTestId('search-input').fill('gauge')
  await expect(page.getByTestId('search-task')).toHaveCount(1)
  await page.getByTestId('tab-agents').tap()
  await page.getByTestId('agents-view').getByTestId('phone-search').tap()
  await expect(page.getByTestId('search-input')).toBeVisible()
})

test('at 360px the four tabs fit side by side', async ({ page, minbox: m }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto(m.url)
  await expect(page.getByTestId('tab-chief')).toBeVisible()
  const boxes = await page.getByTestId('phone-tabs').locator(':scope > button').evaluateAll((bs) => bs.map((b) => ({ ...b.getBoundingClientRect().toJSON(), sw: b.scrollWidth, cw: b.clientWidth })))
  expect(boxes).toHaveLength(4)
  for (const b of boxes) {
    expect(b.width).toBeGreaterThanOrEqual(80)
    expect(b.sw).toBeLessThanOrEqual(b.cw)
  }
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].x).toBeGreaterThanOrEqual(boxes[i - 1].right - 1)
  expect(boxes[3].right).toBeLessThanOrEqual(360)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})
