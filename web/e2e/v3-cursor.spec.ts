// Main's cursor.spec on v3: clickable rows (the sidebar's task rows, the agent list), the text inside them, buttons and menu items show the
// arrow (a native app's cursor), never the pointing hand or the I-beam.
import type { Locator } from '@playwright/test'
import { expect, test } from './fixtures'
import { say, startAgent, taskNamed, openAgent } from './v3'

const cursorOf = (l: Locator) => l.evaluate((el) => getComputedStyle(el).cursor)

test('agent rows, task cards, their text, buttons and menu items use the default arrow cursor', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'work')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, 'Fix the gauge reading')
  await page.goto(minbox.url)
  const task = page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(task).toBeVisible()
  expect(await cursorOf(task)).toBe('default')
  expect(await cursorOf(task.locator('.sb-tt').first())).toBe('default')
  expect(await cursorOf(page.getByTestId('nav-search'))).toBe('default')
  expect(await cursorOf(page.getByTestId('nav-agents'))).toBe('default')
  await openAgent(page, 'work')
  expect(await cursorOf(page.getByTestId('agent-menu'))).toBe('default')
  expect(await cursorOf(page.getByTestId('terminal-toggle'))).toBe('default')

  // The agent list (the phone's Agents tab): its rows, headings and the row menu.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/#v=agents')
  const row = page.getByTestId('agent-row').first()
  expect(await cursorOf(row)).toBe('default')
  expect(await cursorOf(row.locator('.v-nm'))).toBe('default')
  const head = page.getByTestId('agent-group-head').first()
  expect(await cursorOf(head.getByTestId('project-fold'))).toBe('default')
  await row.click({ button: 'right' })
  expect(await cursorOf(page.getByTestId('menu-rename'))).toBe('default')
  await page.keyboard.press('Escape')
})
