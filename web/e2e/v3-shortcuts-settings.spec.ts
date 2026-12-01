// Settings › Keyboard: each global shortcut's key is picked by pressing it (record mode), kept in this
// browser (it survives a reload), put back with Reset (one, or all). A key with no ⌘, ⌃ or ⌥ (there are
// no single-key shortcuts; ⇧ alone is not enough), or one another shortcut has, is refused with the
// reason; a single key stored by an older minbox is ignored. The help shows the keys as picked.
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'
import { api, openHelp, startAgent } from './v3'

const mac = process.platform === 'darwin'
const SEARCH_KEY = mac ? '⌃⌥F' : 'Ctrl+Shift+F'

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

test('the recent-tasks switcher gets a new key in Settings; it works, survives a reload, and Reset puts ⌃Q back', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const task = (title: string) => api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  const t1 = await task('Fix the gauge reading')
  const t2 = await task('Ship the footer')
  await page.setViewportSize({ width: 1280, height: 860 })

  await page.goto(`${minbox.url}/#v=settings&ss=keyboard`)
  await expect(page.getByTestId('keyboard-shortcuts')).toBeVisible()
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌃Q' : 'Ctrl+Q')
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

  // In use: ⌥S switches, ⌃Q no longer does.
  for (const t of [t1, t2]) {
    await page.goto(`${minbox.url}/#s=${a.id}&v=agent&k=${t.id}`)
    await expect(page.getByTestId('task-card-title')).toContainText(t.title)
  }
  const title = page.getByTestId('task-card-title')
  await page.keyboard.press('Control+KeyQ')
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
  await openHelp(page)
  const help = page.getByTestId('help-dialog')
  await expect(help.locator('tr', { hasText: 'Recent tasks' }).locator('.v-kbd')).toHaveText(mac ? '⌥S' : 'Alt+S')
  // …and leads to the setting.
  await help.getByTestId('help-change-keys').click()
  await expect(page.getByTestId('keyboard-shortcuts')).toBeVisible()

  // Reset: ⌃Q again.
  await page.getByTestId('shortcut-reset-task-switcher').click()
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌃Q' : 'Ctrl+Q')
  await expect(page.getByTestId('shortcut-reset-task-switcher')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('minbox:shortcuts'))).toBeNull()
  await page.goto(`${minbox.url}/#s=${a.id}&v=agent&k=${t1.id}`)
  await expect(title).toContainText('Fix the gauge reading')
  await page.keyboard.press('Control+KeyQ')
  await expect(title).toContainText('Ship the footer')
})

test('a bare key, ⇧ + a key or one another shortcut has is refused; Esc cancels; Reset refuses a default now taken; Reset all', async ({ page, minbox }) => {
  await startAgent(minbox, 'alpha')
  await page.goto(`${minbox.url}/#v=settings&ss=keyboard`)
  await expect(page.getByTestId('keyboard-shortcuts')).toBeVisible()
  const err = (id: string) => row(page, id).getByTestId('shortcut-error')

  // Keyboard help has no key by default. A bare key, ⇧ + a key, F2: refused, still recording; Esc cancels.
  await expect(keyButton(page, 'help')).toHaveText('None')
  await keyButton(page, 'help').click()
  for (const k of ['KeyR', 'Slash', 'Shift+KeyR', 'Shift+Slash', 'F2']) {
    await page.keyboard.press(k)
    await expect(err('help')).toContainText(mac ? 'add ⌘, ⌃ or ⌥' : 'add Ctrl, Alt or Meta')
    await expect(keyButton(page, 'help')).toHaveText('Press keys…')
  }
  await expect(err('help')).toContainText('single-key shortcuts are off')
  await page.keyboard.press('Escape')
  await expect(keyButton(page, 'help')).toHaveText('None')
  await expect(err('help')).toHaveCount(0)
  // Search has its key by default: ⌃⌥F on a Mac, Ctrl+Shift+F elsewhere.
  await expect(keyButton(page, 'search')).toHaveText(SEARCH_KEY)
  await expect(page.getByTestId('settings')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('minbox:shortcuts'))).toBeNull()

  // The switcher must be held with a modifier, and takes no ⇧.
  await keyButton(page, 'task-switcher').click()
  await page.keyboard.press('KeyM')
  await expect(err('task-switcher')).toContainText('hold')
  await page.keyboard.press('Alt+Shift+KeyM')
  await expect(err('task-switcher')).toContainText('steps back')
  await page.keyboard.press('Escape')
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌃Q' : 'Ctrl+Q')

  // Search on ⌥M; Reply on ⌥M is refused (Search has it).
  await keyButton(page, 'search').click()
  await page.keyboard.press('Alt+KeyM')
  await expect(keyButton(page, 'search')).toHaveText(mac ? '⌥M' : 'Alt+M')
  await keyButton(page, 'reply').click()
  await page.keyboard.press('Alt+KeyM')
  await expect(err('reply')).toContainText('already “Search')
  await page.keyboard.press('Escape')
  await expect(keyButton(page, 'reply')).toHaveText('None')

  // The switcher on ⌥S, then Search on ⌃Q (free now): the switcher's Reset is refused.
  await keyButton(page, 'task-switcher').click()
  await page.keyboard.press('Alt+KeyS')
  await keyButton(page, 'search').click()
  await page.keyboard.press('Control+KeyQ')
  await expect(keyButton(page, 'search')).toHaveText(mac ? '⌃Q' : 'Ctrl+Q')
  await page.getByTestId('shortcut-reset-task-switcher').click()
  await expect(err('task-switcher')).toContainText('change that one first')
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌥S' : 'Alt+S')

  // In use on the Agents screen (the sidebar beside Settings leads there), out of its filter: ⌃Q opens Search; a bare Q does not.
  await page.getByTestId('sidebar').getByTestId('nav-agents').click()
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('q')
  await page.waitForTimeout(200)
  await expect(page.getByTestId('search-dialog')).toHaveCount(0)
  await page.keyboard.press('Control+KeyQ')
  await expect(page.getByTestId('search-dialog')).toBeVisible()

  // Reset all: every default back (Search on its own key again).
  await page.goto(`${minbox.url}/#v=settings&ss=keyboard`)
  await page.getByTestId('shortcuts-reset-all').click()
  await expect(keyButton(page, 'search')).toHaveText(SEARCH_KEY)
  await expect(keyButton(page, 'task-switcher')).toHaveText(mac ? '⌃Q' : 'Ctrl+Q')
  await expect(page.getByTestId('shortcuts-reset-all')).toBeDisabled()
})

test('single keys stored by an older minbox are ignored (and dropped); keys stored in conflict are shown as such', async ({ page, minbox }) => {
  await startAgent(minbox, 'alpha')
  await page.addInitScript(() => {
    try {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem(
        'minbox:shortcuts',
        JSON.stringify({ terminal: { code: 'KeyT' }, palette: { code: 'KeyN', shift: true }, search: { code: 'KeyR', alt: true }, reply: { code: 'KeyR', alt: true } }),
      )
    } catch {
      /* none */
    }
  })
  await page.goto(`${minbox.url}/#v=settings&ss=keyboard`)
  // The single keys are gone: back to no key, and dropped from the browser's storage.
  await expect(keyButton(page, 'terminal')).toHaveText('None')
  await expect(keyButton(page, 'palette')).toHaveText(mac ? '⌘K' : 'Ctrl+K')
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('minbox:shortcuts'))) ?? '{}')).toEqual({ search: { code: 'KeyR', alt: true }, reply: { code: 'KeyR', alt: true } })
  // The two on ⌥R: shown in conflict.
  await expect(keyButton(page, 'search')).toHaveText(mac ? '⌥R' : 'Alt+R')
  await expect(row(page, 'search').getByTestId('shortcut-conflict')).toContainText('Reply')
  await expect(row(page, 'reply').getByTestId('shortcut-conflict')).toContainText('Search')
  await shot(page, 'keyboard-conflict')
  await keyButton(page, 'search').click()
  await page.keyboard.press('Alt+KeyM')
  await expect(page.getByTestId('shortcut-conflict')).toHaveCount(0)

  // T and ⇧N do nothing on the Agents screen (out of its filter).
  await page.getByTestId('sidebar').getByTestId('nav-agents').click()
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Shift+N')
  await page.keyboard.press('t')
  await page.waitForTimeout(200)
  await expect(page.getByTestId('palette')).toHaveCount(0)
})
