// Right-click menus across the v3 UI (components/ContextMenu.tsx, v3/TaskMenu.tsx): the menu opens at
// the pointer, is clamped inside the window, takes focus (arrows, Enter), closes on Esc, a click
// outside or a scroll, opens from the keyboard (Shift+F10 / the context-menu key) under the item, and
// leaves the browser's own menu to fields, selected text and Shift+right-click. Each surface: the
// Board's rows, the Tasks pane's rows, the task view's title row, search results, a message, a task
// chip (a message's badge, the stream's task lines) and the agent's name in the stream header.
import { mkdirSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { agentReply, api, say, startAgent, taskNamed } from './v3'

const SHOTS = process.env.CONTEXT_MENU_SHOTS // a folder: screenshots of the menus (light and dark)
async function snap(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

const clip = (page: Page) => page.evaluate(() => navigator.clipboard.readText())

async function rightClick(target: Locator, opts: { shift?: boolean; at?: { x: number; y: number } } = {}) {
  const b = (await target.boundingBox())!
  const pos = opts.at ?? { x: Math.min(40, b.width / 2), y: b.height / 2 }
  await target.click({ button: 'right', position: pos, modifiers: opts.shift ? ['Shift'] : undefined })
  return { x: b.x + pos.x, y: b.y + pos.y }
}

/** An agent with one task (made by the fake claude from a request) and its reply in the stream. */
async function setup(minbox: any) {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  return { a, t }
}

test('the menu: at the pointer, focus and arrows, Enter acts, Esc closes, clamped at the edge, Shift+F10, Shift+right-click is the browser’s', async ({ page, minbox }) => {
  const { a, t } = await setup(minbox)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const row = page.locator(`[data-testid="tasks-pane"] [data-testid="agent-task"][data-task="${t.id}"]`)
  await expect(row).toBeVisible()
  const menu = page.getByTestId('task-row-menu')

  // At the pointer: its top-left corner where the right-click was; the row is marked, not selected.
  const p = await rightClick(row)
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute('role', 'menu')
  const mb = (await menu.boundingBox())!
  expect(Math.abs(mb.x - p.x)).toBeLessThan(4)
  expect(Math.abs(mb.y - p.y)).toBeLessThan(4)
  await expect(row).toHaveAttribute('data-menu-open', '')
  await expect(row).not.toHaveAttribute('aria-current', 'true')
  await expect(page.getByTestId('agent-task-detail')).toHaveCount(0)
  await snap(page, 'tasks-pane-row')

  // Focus on the first item; the arrows move, wrapping; Enter acts on the focused one.
  const items = menu.getByRole('menuitem')
  await expect(items.first()).toBeFocused()
  await expect(items.first()).toHaveAttribute('data-testid', 'menu-open-task')
  await page.keyboard.press('ArrowUp')
  await expect(items.last()).toBeFocused()
  await page.keyboard.press('Home')
  await expect(items.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(items.nth(1)).toBeFocused()

  // Esc closes it, focus goes back to the row.
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(row).toBeFocused()
  await expect(row).not.toHaveAttribute('data-menu-open', '')

  // Shift+F10 on the focused row: under the row.
  await page.keyboard.press('Shift+F10')
  await expect(menu).toBeVisible()
  const rb = (await row.boundingBox())!
  const kb = (await menu.boundingBox())!
  expect(kb.y).toBeGreaterThanOrEqual(rb.y + rb.height - 2)
  // Arrow to Mark done, Enter: the task is done.
  for (let i = 0; i < 10; i++) {
    if ((await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'menu-done-task') break
    await page.keyboard.press('ArrowDown')
  }
  await expect(menu.getByTestId('menu-done-task')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu).toHaveCount(0)
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)).task.status).toBe('done')

  // A click outside closes it.
  // (The row moves to RECENTLY DONE.)
  await expect(row).toHaveAttribute('data-recent-done', '')
  await rightClick(row)
  await expect(menu).toBeVisible()
  await page.getByTestId('stream-view').click({ position: { x: 200, y: 200 } })
  await expect(menu).toHaveCount(0)

  // Near the window's bottom-right corner it is flipped and clamped inside the window.
  // (A right-click at the corner: the event as the browser sends it, at those coordinates.)
  await row.evaluate((el) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 1495, clientY: 895 })))
  await expect(menu).toBeVisible()
  const cb = (await menu.boundingBox())!
  expect(cb.x).toBeGreaterThanOrEqual(0)
  expect(cb.y).toBeGreaterThanOrEqual(0)
  expect(cb.x + cb.width).toBeLessThanOrEqual(1500)
  expect(cb.y + cb.height).toBeLessThanOrEqual(900)
  await page.keyboard.press('Escape')
  await page.reload()

  // Shift+right-click: the browser's own menu, not ours.
  await rightClick(row, { shift: true })
  await page.waitForTimeout(200)
  await expect(menu).toHaveCount(0)
})

test('Board row: right-click focuses the row; Copy link, Copy title; Shift+F10 on the focused row', async ({ page, minbox }) => {
  const { t } = await setup(minbox)
  await page.goto(minbox.url)
  const row = page.locator(`[data-testid="task-row"][data-task="${t.id}"]`)
  await expect(row).toBeVisible()
  const menu = page.getByTestId('task-row-menu')

  await rightClick(row.locator('.v-line'))
  await expect(menu).toBeVisible()
  await expect(row).toHaveClass(/focus/)
  await expect(menu.getByTestId('menu-rename-task')).toContainText('F2')
  await expect(menu.getByTestId('menu-done-task')).toHaveText(/^Mark done$/)
  await snap(page, 'board-row')
  await menu.getByTestId('menu-copy-task-link').click()
  await expect(menu).toHaveCount(0)
  expect(await clip(page)).toBe(`${minbox.url}/#v=task&k=${t.id}`)

  // The context-menu key on the focused row (the Board's focus is ↑/↓, not the browser's).
  await page.keyboard.press('Shift+F10')
  await expect(menu).toBeVisible()
  await menu.getByTestId('menu-copy-task-title').click()
  expect(await clip(page)).toBe(t.title)

  // A scroll that moves the row closes the menu.
  await rightClick(row.locator('.v-line'))
  await expect(menu).toBeVisible()
  await page.locator('[data-scroll="board"]').evaluate((el) => el.dispatchEvent(new Event('scroll')))
  await expect(menu).toHaveCount(0)

  // The copied link opens the task.
  await page.goto(`${minbox.url}/#v=task&k=${t.id}`)
  await expect(page.getByTestId('task-title')).toHaveText(t.title)
})

test('Tasks pane: Rename… opens the rename dialog; Make it a goal', async ({ page, minbox }) => {
  const { a, t } = await setup(minbox)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const row = page.locator(`[data-testid="tasks-pane"] [data-testid="agent-task"][data-task="${t.id}"]`)
  await rightClick(row)
  await page.getByTestId('task-row-menu').getByTestId('menu-rename-task').click()
  const input = page.getByTestId('rename-task-input')
  await expect(input).toHaveValue(t.title)
  await input.fill('Gauge reads right')
  await input.press('Enter')
  await expect(row).toContainText('Gauge reads right')
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)).task.title).toBe('Gauge reads right')

  await rightClick(row)
  await page.getByTestId('task-row-menu').getByTestId('menu-make-goal').click()
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)).task.kind).toBe('goal')
  // A goal's menu has its run.
  await rightClick(row)
  await expect(page.getByTestId('task-row-menu').getByTestId('menu-goal-start')).toBeVisible()
  await expect(page.getByTestId('task-row-menu').getByTestId('menu-make-goal')).toHaveCount(0)
})

test('task view title row: Rename… edits in place; Copy ID', async ({ page, minbox }) => {
  const { a, t } = await setup(minbox)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  await expect(page.getByTestId('task-title')).toHaveText(t.title)
  await rightClick(page.getByTestId('task-title'))
  const menu = page.getByTestId('task-head-menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByTestId('menu-open-task')).toHaveCount(0)
  await snap(page, 'task-head')
  await menu.getByTestId('menu-copy-task-id').click()
  expect(await clip(page)).toBe(t.id)
  await rightClick(page.getByTestId('task-title'))
  await menu.getByTestId('menu-rename-task').click()
  await expect(page.getByTestId('task-title-input')).toBeFocused()
  await page.getByTestId('task-title-input').press('Escape')
})

test('message: Copy link, Move to another task…; selected text and the composer keep the browser’s menu', async ({ page, minbox }) => {
  const { a } = await setup(minbox)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const msg = page.locator('[data-testid="v3-message"][data-author="agent"]').filter({ hasText: /created a task/ }).last()
  await expect(msg).toBeVisible()
  const menu = page.getByTestId('message-context-menu')

  await rightClick(msg.locator('.v-bd'))
  await expect(menu).toBeVisible()
  await snap(page, 'message')
  await menu.getByTestId('message-copy-link').click()
  const id = await msg.getAttribute('data-message-id')
  expect(await clip(page)).toBe(`${minbox.url}/#v=agent&s=${a.id}&m=${id}`)

  await rightClick(msg.locator('.v-bd'))
  await menu.getByTestId('message-move-ctx').click()
  await expect(page.getByTestId('task-picker')).toBeVisible()
  await page.keyboard.press('Escape')

  // Text selected in the message: the browser's menu (Copy) instead.
  await msg.locator('.v-bd').evaluate((el) => {
    const r = document.createRange()
    r.selectNodeContents(el)
    const s = window.getSelection()!
    s.removeAllRanges()
    s.addRange(r)
  })
  await rightClick(msg.locator('.v-bd'))
  await page.waitForTimeout(200)
  await expect(menu).toHaveCount(0)
  await page.evaluate(() => window.getSelection()?.removeAllRanges())

  // The composer: the browser's menu.
  await rightClick(page.locator('textarea[data-composer]').first())
  await page.waitForTimeout(200)
  await expect(page.locator('[role="menu"][data-context]')).toHaveCount(0)
})

test('task chip and the stream’s task line: the task’s menu (Open, Copy ID)', async ({ page, minbox }) => {
  const { a, t } = await setup(minbox)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const chip = page.locator(`[data-testid="task-badge"][data-task="${t.id}"] [data-testid="task-link"]`).first()
  await expect(chip).toBeVisible()
  const menu = page.getByTestId('task-chip-menu')
  await rightClick(chip, { at: { x: 10, y: 5 } })
  await expect(menu).toBeVisible()
  // The message's own menu did not open as well.
  await expect(page.getByTestId('message-context-menu')).toHaveCount(0)
  await expect(menu.getByTestId('menu-done-task')).toHaveCount(0)
  await snap(page, 'task-chip')
  await menu.getByTestId('menu-copy-task-id').click()
  expect(await clip(page)).toBe(t.id)

  const line = page.locator(`[data-testid="stream-event"][data-task="${t.id}"] .v-task`).first()
  await expect(line).toBeVisible()
  await rightClick(line, { at: { x: 10, y: 5 } })
  await menu.getByTestId('menu-open-task').click()
  await expect(page.getByTestId('agent-task-detail')).toBeVisible()
  await expect(page.getByTestId('task-title')).toHaveText(t.title)
})

test('search results: a task’s menu and a message’s (Open, Copy text)', async ({ page, minbox }) => {
  const { a, t } = await setup(minbox)
  await page.goto(minbox.url + '/#v=search')
  await page.getByTestId('search-input').fill('gauge')
  const task = page.getByTestId('search-task').first()
  await expect(task).toBeVisible()
  await rightClick(task)
  const tm = page.getByTestId('task-row-menu')
  await expect(tm).toBeVisible()
  await tm.getByTestId('menu-copy-task-title').click()
  expect(await clip(page)).toBe(t.title)

  const msg = page.getByTestId('search-message').filter({ hasText: 'please fix the gauge reading' }).first()
  await rightClick(msg)
  const mm = page.getByTestId('search-message-menu')
  await expect(mm).toBeVisible()
  await snap(page, 'search-message')
  await mm.getByTestId('menu-copy-message-text').click()
  expect(await clip(page)).toBe('please fix the gauge reading')
  await rightClick(msg)
  await mm.getByTestId('menu-open-message').click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
})

test('the agent’s name in the stream header: the agent’s menu (Rename)', async ({ page, minbox }) => {
  const { a } = await setup(minbox)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  await rightClick(page.getByTestId('agent-name'))
  const menu = page.getByTestId('session-context-menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByTestId('agent-info')).toBeVisible()
  await snap(page, 'agent-header')
  await menu.getByTestId('menu-rename').click()
  await page.getByTestId('rename-input').fill('api-two')
  await page.getByTestId('rename-input').press('Enter')
  await expect.poll(async () => (await api(minbox, 'GET', '/api/sessions')).find((s: any) => s.id === a.id).name).toBe('api-two')
})
