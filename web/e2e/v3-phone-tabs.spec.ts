// The phone's bottom tabs: Inbox · Agents · Chief (the Tasks tab is gone: tasks are the Inbox's).
// Agents is on while it shows and on an agent's stream (not Chief's). No Search tab: the Inbox's and
// the Agents tab's headers have a search button.
import { test, expect } from './fixtures'
import { api, startAgent } from './v3'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('Inbox · Agents · Chief: Agents is on there and on an agent; a task opens from the Inbox; Search is a header button', async ({ page, minbox: m }) => {
  const a = await startAgent(m, 'api')
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the gauge reading', session_id: a.id })
  await page.goto(m.url)
  const tabs = page.getByTestId('phone-tabs').locator(':scope > button')
  expect(await tabs.evaluateAll((bs) => bs.map((b) => b.getAttribute('data-testid')))).toEqual(['tab-inbox', 'tab-agents', 'tab-chief'])
  await expect(page.getByTestId('tab-inbox')).toHaveClass(/\bon\b/)

  // A task: from the Inbox's list, full screen; back: the list again.
  const row = page.locator(`[data-testid="inbox-card"][data-task="${t.id}"]`)
  await row.tap()
  await expect(page.getByTestId('inbox-detail')).toHaveAttribute('data-task', t.id)
  await expect(page.getByTestId('inbox-detail').getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await page.getByTestId('inbox-detail-back').tap()
  await expect(page.getByTestId('inbox-detail')).toHaveCount(0)
  await expect(row).toBeVisible()

  // Agents: on; an agent's stream keeps it on.
  await page.getByTestId('tab-agents').tap()
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await expect(page.getByTestId('tab-agents')).toHaveClass(/\bon\b/)
  await expect(page.getByTestId('tab-inbox')).not.toHaveClass(/\bon\b/)
  await page.locator(`[data-testid="agent-row"][data-session="${a.id}"]`).tap()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  await expect(page.getByTestId('tab-agents')).toHaveClass(/\bon\b/)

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

test('at 360px the three tabs fit side by side', async ({ page, minbox: m }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto(m.url)
  await expect(page.getByTestId('tab-chief')).toBeVisible()
  const boxes = await page.getByTestId('phone-tabs').locator(':scope > button').evaluateAll((bs) => bs.map((b) => ({ ...b.getBoundingClientRect().toJSON(), sw: b.scrollWidth, cw: b.clientWidth })))
  expect(boxes).toHaveLength(3)
  for (const b of boxes) {
    expect(b.width).toBeGreaterThanOrEqual(80)
    expect(b.sw).toBeLessThanOrEqual(b.cw)
  }
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].x).toBeGreaterThanOrEqual(boxes[i - 1].right - 1)
  expect(boxes[2].right).toBeLessThanOrEqual(360)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})
