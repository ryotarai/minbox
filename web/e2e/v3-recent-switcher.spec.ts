// The recent switcher on ⌃Q (as Arc's / Dia's Ctrl+Tab), over tasks and agents' streams alike: the views
// opened, most recent first, kept in this browser. A quick ⌃Q flips to the previous view; held, the list
// shows with the previous one highlighted, each further Q steps to an older one (⇧Q back), releasing ⌃
// opens it, Esc stays. It works from the reply box (and gives the focus back there), not in a terminal
// (⌃Q is the terminal program's there).
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'
import { api, startAgent, type Agent } from './v3'

/** RECENT_SHOTS=<dir>: screenshots of the list (light and dark). */
async function shot(page: Page, name: string) {
  const dir = process.env.RECENT_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(dir, `${name}-${theme}.png`) })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

const stream = (page: Page) => page.getByTestId('stream-view')
const title = (page: Page) => page.getByTestId('task-card-title')
const sw = (page: Page) => page.getByTestId('switcher')
const sel = (page: Page) => sw(page).locator('[role="option"][aria-selected="true"]')
const keys = (page: Page) => sw(page).getByTestId('switcher-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')))

async function onStream(page: Page, a: Agent) {
  await expect(stream(page)).toHaveAttribute('data-session', a.id)
  await expect(page).not.toHaveURL(/[#&]k=/)
}

test('⌃Q: tasks and agents in one most-recent list; tap flips, hold steps (⇧ back), release opens, Esc stays; kept across a reload', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const b = await startAgent(minbox, 'web')
  const t1 = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the gauge reading', session_id: a.id })
  await page.setViewportSize({ width: 1280, height: 800 })

  // Three views: api's stream, a task of api's, web's stream.
  await page.goto(`${minbox.url}/#s=${a.id}&v=agent`)
  await onStream(page, a)
  await page.goto(`${minbox.url}/#s=${a.id}&v=agent&k=${t1.id}`)
  await expect(title(page)).toContainText(t1.title)
  await page.goto(`${minbox.url}/#s=${b.id}&v=agent`)
  await onStream(page, b)

  // A quick tap: to the previous view (the task), with no list shown; again: back.
  await page.evaluate(() => {
    ;(window as any).__shown = 0
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="switcher"]')) (window as any).__shown++
    }).observe(document.body, { childList: true, subtree: true })
  })
  await page.keyboard.press('Control+KeyQ')
  await expect(title(page)).toContainText(t1.title)
  await page.keyboard.press('Control+KeyQ')
  await onStream(page, b)
  expect(await page.evaluate(() => (window as any).__shown)).toBe(0)

  // Held: the list, most recent first (web, the task, api), the previous one highlighted.
  await page.keyboard.down('Control')
  await page.keyboard.press('KeyQ')
  await expect(sw(page)).toBeVisible()
  expect(await keys(page)).toEqual([b.id, t1.id, a.id])
  await expect(sw(page).locator(`[data-key="${a.id}"]`)).toHaveAttribute('data-kind', 'agent')
  await expect(sw(page).locator(`[data-key="${t1.id}"]`)).toHaveAttribute('data-kind', 'task')
  await expect(sw(page).locator(`[data-key="${t1.id}"]`)).toContainText('api')
  await expect(sel(page)).toHaveAttribute('data-key', t1.id)
  // The list has the focus and names the highlighted option.
  const list = sw(page).getByTestId('switcher-list')
  await expect(list).toBeFocused()
  await expect(list).toHaveAttribute('aria-activedescendant', (await sel(page).getAttribute('id'))!)
  // Q again: the third; ⇧Q back; Q; release: the third (api's stream) opens.
  await page.keyboard.press('KeyQ')
  await expect(sel(page)).toHaveAttribute('data-key', a.id)
  await shot(page, 'recent')
  await page.keyboard.press('Shift+KeyQ')
  await expect(sel(page)).toHaveAttribute('data-key', t1.id)
  await page.keyboard.press('ArrowDown')
  await expect(sel(page)).toHaveAttribute('data-key', a.id)
  await page.keyboard.up('Control')
  await expect(sw(page)).toHaveCount(0)
  await onStream(page, a)

  // Esc: the list closes, nothing changes (also after ⌃ comes up).
  await page.keyboard.down('Control')
  await page.keyboard.press('KeyQ')
  await expect(sw(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sw(page)).toHaveCount(0)
  await page.keyboard.up('Control')
  await page.waitForTimeout(200)
  await onStream(page, a)

  // Kept in this browser: after a reload the order is the same (api, web, the task).
  await page.reload()
  await onStream(page, a)
  await expect(async () => {
    await page.keyboard.down('Control')
    await page.keyboard.press('KeyQ')
    await expect(sw(page)).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 10_000 })
  expect(await keys(page)).toEqual([a.id, b.id, t1.id])
  // A click opens one.
  await sw(page).locator(`[data-key="${t1.id}"]`).click()
  await page.keyboard.up('Control')
  await expect(sw(page)).toHaveCount(0)
  await expect(title(page)).toContainText(t1.title)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('minbox:mru') ?? '[]').map((x: any) => `${x.kind}:${x.id}`))
  expect(stored.slice(0, 3)).toEqual([`task:${t1.id}`, `agent:${a.id}`, `agent:${b.id}`])
})

test('⌃Q from the reply box switches without typing into it and gives the focus back; in a terminal it is the terminal’s', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const b = await startAgent(minbox, 'web')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${minbox.url}/#s=${b.id}&v=agent`)
  await onStream(page, b)
  await page.goto(`${minbox.url}/#s=${a.id}&v=agent`)
  await onStream(page, a)

  const box = page.locator('.v-main textarea[data-composer]')
  await box.click()
  await box.fill('draft')
  await page.keyboard.press('Control+KeyQ')
  await onStream(page, b)
  await page.keyboard.press('Control+KeyQ')
  await onStream(page, a)
  await expect(box).toHaveValue('draft')

  // Held from the box, then Esc: the focus is back in the box.
  await box.click()
  await page.keyboard.down('Control')
  await page.keyboard.press('KeyQ')
  await expect(sw(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.up('Control')
  await expect(box).toBeFocused()
  await page.keyboard.type(' q')
  await expect(box).toHaveValue('draft q')
  await onStream(page, a)

  // In a terminal, ⌃Q goes to the program (no switch, no list).
  await page.evaluate(() => {
    const t = document.createElement('div')
    t.dataset.testid = 'terminal'
    const ta = document.createElement('textarea')
    ta.id = 'fake-term'
    t.appendChild(ta)
    document.body.appendChild(t)
    ta.focus()
  })
  await page.keyboard.down('Control')
  await page.keyboard.press('KeyQ')
  await page.waitForTimeout(300)
  await page.keyboard.up('Control')
  await expect(sw(page)).toHaveCount(0)
  await onStream(page, a)
})
