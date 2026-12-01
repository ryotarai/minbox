// UC8 (find something said last week): Search is a floating dialog over whatever is open (no page of its
// own). It searches tasks and messages; a message opens its agent's stream scrolled to it and highlighted,
// a task opens in its agent's page; either closes the dialog. Keys: its shortcut (⌃⌥F on a Mac,
// Ctrl+Shift+F elsewhere) from anywhere, the reply box included; ↑/↓ and Enter in the results; Esc closes
// and gives the focus back. An old #v=search link opens the dialog over the home address.
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { agentReply, say, shot, startAgent, taskNamed } from './v3'

const mac = process.platform === 'darwin'
const SEARCH = mac ? 'Control+Alt+KeyF' : 'Control+Shift+KeyF'
const dialog = (page: Page) => page.getByTestId('search-dialog')

async function seed(minbox: Parameters<typeof startAgent>[0]) {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the zeppelin gauge')
  await taskNamed(minbox, /zeppelin/)
  await agentReply(minbox, a, /created a task/)
  for (let i = 0; i < 6; i++) {
    await say(minbox, a, `is the staging server up? (${i})`)
    await agentReply(minbox, a, new RegExp('Sure — noted'))
  }
  return a
}

test('Search finds tasks and messages over the page; a message opens its stream at the message', async ({ page, minbox }) => {
  const a = await seed(minbox)
  await page.goto(minbox.url)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  const url = page.url()
  // The sidebar's row: its key in the tooltip; the dialog opens over the stream, the address unchanged.
  const nav = page.getByTestId('nav-search')
  await expect(nav).toHaveAttribute('title', new RegExp(mac ? '⌃⌥F' : 'Ctrl\\+Shift\\+F'))
  await nav.click()
  await expect(dialog(page)).toBeVisible()
  await expect(page.getByTestId('search-input')).toBeFocused()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  expect(page.url()).toBe(url)
  await page.keyboard.type('zeppelin')
  await expect(page.getByTestId('search-task')).toHaveCount(1)
  await expect(page.getByTestId('search-message')).toHaveCount(2)
  await expect(page.getByTestId('search-message').first().locator('mark')).toHaveText('zeppelin')
  await shot(page, 'uc8-search', 'light')
  await page.getByTestId('search-message').filter({ hasText: 'You →' }).click()
  await expect(dialog(page)).toHaveCount(0)
  const hl = page.locator('.v-msg.hl')
  await expect(hl).toContainText('please fix the zeppelin gauge')
  await expect(hl).toBeInViewport()
  // The task result opens the task.
  await page.getByTestId('nav-search').click()
  await page.keyboard.type('zeppelin')
  await page.getByTestId('search-task').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByTestId('task-title')).toContainText('zeppelin')
})

test('Search keys: its shortcut from the reply box, ↑/↓ and Enter, Esc gives the focus back; not in a terminal', async ({ page, minbox }) => {
  const a = await seed(minbox)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const composer = page.getByTestId('composer-text')
  await composer.click()
  await composer.fill('half a reply')
  // From the reply box: opens, types nothing there; Esc closes and the focus is back in the box, as it was.
  await page.keyboard.press(SEARCH)
  await expect(dialog(page)).toBeVisible()
  await expect(page.getByTestId('search-input')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(composer).toBeFocused()
  await expect(composer).toHaveValue('half a reply')
  // The key again over the open dialog closes it.
  await page.keyboard.press(SEARCH)
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press(SEARCH)
  await expect(dialog(page)).toHaveCount(0)

  // ↑/↓ move through tasks then messages (wrapping), Enter opens the highlighted one.
  await page.keyboard.press(SEARCH)
  await page.keyboard.type('zeppelin')
  const rows = dialog(page).getByRole('option')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(rows.nth(2)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('search-input')).toHaveAttribute('aria-activedescendant', 'search-row-2')
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(0)).toHaveAttribute('data-testid', 'search-task')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByTestId('task-title')).toContainText('zeppelin')

  // ⌘K › Search opens it too.
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  await page.keyboard.press(mac ? 'Meta+KeyK' : 'Control+KeyK')
  await page.getByTestId('palette-input').fill('search tasks')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('palette')).toHaveCount(0)
  await expect(dialog(page)).toBeVisible()
  await expect(page.getByTestId('search-input')).toBeFocused()
  // A press outside closes it.
  await page.mouse.click(5, 5)
  await expect(dialog(page)).toHaveCount(0)

  // Inside a terminal the key is the program's (as the switcher's: a stand-in terminal).
  await page.evaluate(() => {
    const t = document.createElement('div')
    t.dataset.testid = 'terminal'
    const ta = document.createElement('textarea')
    t.appendChild(ta)
    document.body.appendChild(t)
    ta.focus()
  })
  await page.keyboard.press(SEARCH)
  await page.waitForTimeout(250)
  await expect(dialog(page)).toHaveCount(0)
})

test('an old #v=search link opens the dialog over the home address; from Settings too', async ({ page, minbox }) => {
  const a = await seed(minbox)
  await page.goto(`${minbox.url}/#v=search`)
  await expect(dialog(page)).toBeVisible()
  await expect(page).not.toHaveURL(/v=search/)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  // Settings is not one of the app's views: the key opens the dialog there as well, and a result leaves it.
  await page.goto(`${minbox.url}/#v=settings&ss=keyboard`)
  await expect(page.getByTestId('settings')).toBeVisible()
  await page.keyboard.press(SEARCH)
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.type('zeppelin')
  await page.getByTestId('search-task').click()
  await expect(page.getByTestId('task-title')).toContainText('zeppelin')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })
  test('a full-height sheet with Cancel', async ({ page, minbox }) => {
    await seed(minbox)
    await page.goto(`${minbox.url}/#v=search`)
    await expect(dialog(page)).toBeVisible()
    const sheet = page.getByRole('dialog', { name: 'Search' })
    // (After its entrance: it slides up 24px.)
    await expect.poll(async () => (await sheet.boundingBox())!.y).toBeLessThanOrEqual(1)
    const box = (await sheet.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(811)
    expect(box.width).toBeGreaterThanOrEqual(374)
    await page.getByTestId('search-input').fill('zeppelin')
    await expect(page.getByTestId('search-task')).toHaveCount(1)
    await shot(page, 'uc8-search-phone', 'dark')
    await page.getByTestId('search-close').tap()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.getByTestId('v3-app')).toBeVisible()
  })
})
