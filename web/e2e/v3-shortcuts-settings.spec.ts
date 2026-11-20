// Settings › Keyboard: each global shortcut's key is picked by pressing it (record mode), kept in this
// browser (it survives a reload), put back with Reset (one, or all); a key another shortcut has, or one
// minbox keeps, is refused with the reason. The help shows the keys as picked.
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'
import { api, startAgent } from './v3'

const mac = process.platform === 'darwin'

/** SHORTCUT_SHOTS=<dir>: screenshots of the section (light and dark). */
async function shot(page: Page, name: string) {
  const dir = process.env.SHORTCUT_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.screenshot({ path: join(dir, `${name}-${theme}.png`), fullPage: true })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

const keyButton = (page: Page, id: string) => page.getByTestId(`shortcut-key-${id}`)
const row = (page: Page, id: string) => page.locator(`[data-testid="shortcut-row"][data-id="${id}"]`)

test('the recent-tasks switcher gets a new key in Settings; it works, survives a reload, and Reset puts ⌥Q back', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const task = (title: string) => api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  const t1 = await task('Fix the gauge reading')
  const t2 = await task('Ship the footer')
  await page.setViewportSize({ width: 1280, height: 860 })

  await page.goto(`${minbox.url}/#v=settings&ss=keyboard`)
  await expect(page.getByTestId('keyboard-shortcuts')).toBeVisible()
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌥Q' : 'Alt+Q')
  if (process.env.SHORTCUT_SHOTS) {
    await page.setViewportSize({ width: 1280, height: 1300 })
    await shot(page, 'keyboard')
    await page.setViewportSize({ width: 1280, height: 860 })
  }
  // Record: click, press the new key.
  await keyButton(page, 'task-switcher').click()
  await expect(keyButton(page, 'task-switcher')).toHaveText('Press keys…')
  await page.keyboard.press('Alt+KeyS')
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌥S' : 'Alt+S')
  await expect(page.getByTestId('shortcut-reset-task-switcher')).toBeVisible()
  // Kept in this browser.
  await page.reload()
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌥S' : 'Alt+S')

  // In use: ⌥S switches, ⌥Q no longer does.
  for (const t of [t1, t2]) {
    await page.goto(`${minbox.url}/#s=${a.id}&v=agent&k=${t.id}`)
    await expect(page.getByTestId('task-card-title')).toContainText(t.title)
  }
  const title = page.getByTestId('task-card-title')
  await page.keyboard.press('Alt+KeyQ')
  await page.waitForTimeout(300)
  await expect(title).toContainText('Ship the footer')
  await page.keyboard.press('Alt+KeyS')
  await expect(title).toContainText('Fix the gauge reading')
  // Held: the list shows with the new key as its hint, the key steps, releasing opens.
  const sw = page.getByTestId('switcher')
  await page.keyboard.down('Alt')
  await page.keyboard.press('KeyS')
  await expect(sw).toBeVisible()
  await expect(sw).toContainText(mac ? '⌥S' : 'Alt+S')
  await page.keyboard.up('Alt')
  await expect(sw).toHaveCount(0)
  await expect(title).toContainText('Ship the footer')
  // The help shows the key as picked.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Shift+Slash')
  const help = page.getByTestId('help-dialog')
  await expect(help).toBeVisible()
  await expect(help.locator('tr', { hasText: 'Recent tasks' }).locator('.v-kbd')).toHaveText(mac ? '⌥S' : 'Alt+S')
  // …and leads to the setting.
  await help.getByTestId('help-change-keys').click()
  await expect(page.getByTestId('keyboard-shortcuts')).toBeVisible()

  // Reset: ⌥Q again.
  await page.getByTestId('shortcut-reset-task-switcher').click()
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌥Q' : 'Alt+Q')
  await expect(page.getByTestId('shortcut-reset-task-switcher')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('minbox:shortcuts'))).toBeNull()
  await page.goto(`${minbox.url}/#s=${a.id}&v=agent&k=${t1.id}`)
  await expect(title).toContainText('Fix the gauge reading')
  await page.keyboard.press('Alt+KeyQ')
  await expect(title).toContainText('Ship the footer')
})

test('a key another shortcut has, or one minbox keeps, is refused; Esc cancels; Reset refuses a default now taken; Reset all', async ({ page, minbox }) => {
  await startAgent(minbox, 'alpha')
  await page.goto(`${minbox.url}/#v=settings&ss=keyboard`)
  await expect(page.getByTestId('keyboard-shortcuts')).toBeVisible()
  const err = (id: string) => row(page, id).getByTestId('shortcut-error')

  // Search (/) on R: that is Reply's. Refused, still recording; F2 is kept; Esc cancels (and stays in Settings).
  await keyButton(page, 'search').click()
  await page.keyboard.press('KeyR')
  await expect(err('search')).toContainText('already “Reply')
  await expect(keyButton(page, 'search')).toHaveText('Press keys…')
  await page.keyboard.press('F2')
  await expect(err('search')).toContainText('F2 renames the task')
  await page.keyboard.press('Escape')
  await expect(keyButton(page, 'search')).toHaveText('/')
  await expect(err('search')).toHaveCount(0)
  await expect(page.getByTestId('settings')).toBeVisible()

  // The switcher must be held with a modifier, and takes no ⇧.
  await keyButton(page, 'task-switcher').click()
  await page.keyboard.press('KeyM')
  await expect(err('task-switcher')).toContainText('hold')
  await page.keyboard.press('Alt+Shift+KeyM')
  await expect(err('task-switcher')).toContainText('steps back')
  await page.keyboard.press('Escape')
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌥Q' : 'Alt+Q')

  // Search on M; then Reply on / (free now); Search's Reset is refused (its default is Reply's now).
  await keyButton(page, 'search').click()
  await page.keyboard.press('KeyM')
  await expect(keyButton(page, 'search')).toHaveText('M')
  await keyButton(page, 'reply').click()
  await page.keyboard.press('Slash')
  await expect(keyButton(page, 'reply')).toHaveText('/')
  await page.getByTestId('shortcut-reset-search').click()
  await expect(err('search')).toContainText('change that one first')
  await expect(keyButton(page, 'search')).toHaveText('M')

  // In use on the Board: M opens Search.
  await page.getByTestId('settings-back').click()
  await expect(page.getByTestId('board')).toBeVisible()
  await page.keyboard.press('m')
  await expect(page.getByTestId('search-view')).toBeVisible()

  // Reset all: every default back.
  await page.goto(`${minbox.url}/#v=settings&ss=keyboard`)
  await page.getByTestId('shortcuts-reset-all').click()
  await expect(keyButton(page, 'search')).toHaveText('/')
  await expect(keyButton(page, 'reply')).toHaveText('R')
  await expect(page.getByTestId('shortcuts-reset-all')).toBeDisabled()
})

test('keys stored in conflict (another tab, an older minbox) are shown as such', async ({ page, minbox }) => {
  await startAgent(minbox, 'alpha')
  await page.addInitScript(() => {
    try {
      localStorage.setItem('minbox:shortcuts', JSON.stringify({ search: { code: 'KeyR' } }))
    } catch {
      /* none */
    }
  })
  await page.goto(`${minbox.url}/#v=settings&ss=keyboard`)
  await expect(keyButton(page, 'search')).toHaveText('R')
  await expect(row(page, 'search').getByTestId('shortcut-conflict')).toContainText('Reply')
  await expect(row(page, 'reply').getByTestId('shortcut-conflict')).toContainText('Search')
  await keyButton(page, 'reply').click()
  await page.keyboard.press('KeyN')
  await expect(row(page, 'reply').getByTestId('shortcut-error')).toContainText('already “Next agent')
  await shot(page, 'keyboard-conflict')
  await page.keyboard.press('Escape')
  await keyButton(page, 'search').click()
  await page.keyboard.press('KeyM')
  await expect(page.getByTestId('shortcut-conflict')).toHaveCount(0)
})
