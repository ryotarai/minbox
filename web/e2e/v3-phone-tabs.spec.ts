// The phone's bottom tabs: Home · Agents · Chief (the Inbox is gone: Home is the sidebar's list as the
// page). Agents is on while it shows and on an agent's stream (not Chief's). No Search tab: the Home and
// the Agents tab's headers have a search button.
import { test, expect } from './fixtures'
import { api, startAgent } from './v3'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('Home · Agents · Chief: Agents is on there and on an agent; a task opens from Home; Search is a header button', async ({ page, minbox: m }) => {
  const a = await startAgent(m, 'api')
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the gauge reading', session_id: a.id })
  await page.goto(m.url)
  const tabs = page.getByTestId('phone-tabs').locator(':scope > button')
  expect(await tabs.evaluateAll((bs) => bs.map((b) => b.getAttribute('data-testid')))).toEqual(['tab-home', 'tab-agents', 'tab-chief'])
  await expect(page.getByTestId('tab-home')).toHaveClass(/\bon\b/)

  // A task: from Home's list, in its agent's page; Home again: the list.
  const row = page.locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await row.tap()
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', t.id)
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await page.getByTestId('tab-home').tap()
  await expect(row).toBeVisible()

  // Agents: on; an agent's stream keeps it on.
  await page.getByTestId('tab-agents').tap()
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await expect(page.getByTestId('tab-agents')).toHaveClass(/\bon\b/)
  await expect(page.getByTestId('tab-home')).not.toHaveClass(/\bon\b/)
  await page.locator(`[data-testid="agent-row"][data-session="${a.id}"]`).tap()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  await expect(page.getByTestId('tab-agents')).toHaveClass(/\bon\b/)

  // Search: from Home's header and the Agents tab's.
  await page.getByTestId('tab-home').tap()
  await page.getByTestId('phone-home').getByTestId('phone-search').tap()
  await expect(page.getByTestId('search-input')).toBeVisible()
  await page.getByTestId('search-input').fill('gauge')
  await expect(page.getByTestId('search-task')).toHaveCount(1)
  // A full-height sheet over the tab; Cancel closes it and the tab is as it was.
  const sheet = (await page.getByTestId('search-dialog').boundingBox())!
  expect(sheet.height).toBeGreaterThanOrEqual(page.viewportSize()!.height - 1)
  await page.getByTestId('search-close').tap()
  await expect(page.getByTestId('search-dialog')).toHaveCount(0)
  await expect(page.getByTestId('phone-home')).toBeVisible()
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
