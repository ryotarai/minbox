// The recent-tasks switcher (as Dia's Ctrl+Tab): ⌥Q for the tasks of every agent (the agents' ⌥Tab is gone).
// A quick press and release flips to the previous one with no list shown; held, the list shows, each
// further press moves to an older one (⇧ back), releasing ⌥ opens it, Esc stays. From the reply box
// too, without typing anything into it.
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'
import { api, startAgent, type Agent } from './v3'

/** SWITCHER_SHOTS=<dir>: screenshots of the lists (light and dark). */
async function shot(page: Page, name: string) {
  const dir = process.env.SWITCHER_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.screenshot({ path: join(dir, `${name}-${theme}.png`) })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

const stream = (page: Page) => page.getByTestId('stream-view')
const open = (page: Page, a: Agent) => page.locator(`[data-testid="agent-row"][data-session="${a.id}"]`).click()

/** Counts every time a list shows (a quick flip must show none). */
async function watchFlashes(page: Page) {
  await page.evaluate(() => {
    ;(window as any).__shown = 0
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="switcher"]')) (window as any).__shown++
    }).observe(document.body, { childList: true, subtree: true })
  })
}

test('⌥Tab (and Alt+W, Ctrl+Tab) no longer switch agents', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'alpha')
  const b = await startAgent(minbox, 'beta')
  await page.goto(minbox.url)
  await open(page, a)
  await expect(stream(page)).toHaveAttribute('data-session', a.id)
  await open(page, b)
  await expect(stream(page)).toHaveAttribute('data-session', b.id)
  await watchFlashes(page)
  for (const k of ['Alt+Tab', 'Alt+KeyW', 'Control+Tab']) {
    await page.keyboard.press(k)
    await page.waitForTimeout(250)
    await expect(stream(page)).toHaveAttribute('data-session', b.id)
  }
  // Held: no list either.
  await page.keyboard.down('Alt')
  await page.keyboard.press('Tab')
  await page.waitForTimeout(300)
  await page.keyboard.up('Alt')
  expect(await page.evaluate(() => (window as any).__shown)).toBe(0)
  await expect(stream(page)).toHaveAttribute('data-session', b.id)
  // The help lists no agent switcher.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Shift+Slash')
  await expect(page.getByTestId('help-dialog')).toBeVisible()
  await expect(page.getByTestId('help-dialog')).not.toContainText('Recent agents')
  await expect(page.getByTestId('help-dialog')).toContainText('Recent tasks')
  expect(await page.evaluate(() => localStorage.getItem('minbox:mru-agents'))).toBeNull()
})

test('tasks: ⌥Q switches between the tasks opened, across agents; from the reply box without typing into it', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const b = await startAgent(minbox, 'web')
  const task = (ag: Agent, title: string) => api(minbox, 'POST', '/api/v3/tasks', { project_id: ag.project_id, title, session_id: ag.id })
  const t1 = await task(a, 'Fix the gauge reading')
  const t2 = await task(b, 'Restyle the login page')
  const t3 = await task(b, 'Ship the footer')
  await page.setViewportSize({ width: 1280, height: 800 })
  for (const [ag, t] of [
    [a, t1],
    [b, t2],
    [b, t3],
  ] as const) {
    await page.goto(`${minbox.url}/#s=${ag.id}&v=agent&k=${t.id}`)
    await expect(page.getByTestId('task-card-title')).toContainText(t.title)
  }
  const title = page.getByTestId('task-card-title')
  // Quick: back to the previous task (same agent).
  await page.keyboard.press('Alt+KeyQ')
  await expect(title).toContainText('Restyle the login page')
  // Held: the list, with each task's agent; the oldest is on the other agent.
  const sw = page.getByTestId('switcher')
  const sel = sw.locator('[role="option"][aria-selected="true"]')
  await page.keyboard.down('Alt')
  await page.keyboard.press('KeyQ')
  await expect(sw).toBeVisible()
  await expect(sw).toHaveAttribute('data-kind', 'tasks')
  await expect(sw.getByTestId('switcher-item')).toHaveCount(3)
  await expect(sw.locator(`[data-key="${t1.id}"]`)).toContainText('api')
  await expect(sw.locator(`[data-key="${t3.id}"]`)).toContainText('web')
  await expect(sel).toHaveAttribute('data-key', t3.id)
  await page.keyboard.press('KeyQ')
  await expect(sel).toHaveAttribute('data-key', t1.id)
  await shot(page, 'tasks')
  await page.keyboard.up('Alt')
  await expect(title).toContainText('Fix the gauge reading')
  await expect(stream(page)).toHaveAttribute('data-session', a.id)
  await expect(page).toHaveURL(new RegExp(`s=${a.id}.*k=${t1.id}|k=${t1.id}.*s=${a.id}`))

  // From the reply box: it switches, and nothing lands in the box (no œ, no tab).
  const box = page.locator('.v-main textarea[data-composer]')
  await box.click()
  await box.fill('draft')
  await page.keyboard.press('Alt+KeyQ')
  await expect(title).toContainText('Restyle the login page')
  await page.keyboard.press('Alt+KeyQ')
  await expect(title).toContainText('Fix the gauge reading')
  await expect(box).toHaveValue('draft')
  // Plain keys still type.
  await box.click()
  await page.keyboard.type(' q')
  await expect(box).toHaveValue('draft q')
  await expect(title).toContainText('Fix the gauge reading')
})

test('tasks: ⌥Q on All agents opens the chosen task there, not on its agent’s page', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const b = await startAgent(minbox, 'web')
  const task = (ag: Agent, title: string) => api(minbox, 'POST', '/api/v3/tasks', { project_id: ag.project_id, title, session_id: ag.id })
  const t1 = await task(a, 'Fix the gauge reading')
  const t2 = await task(b, 'Restyle the login page')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(minbox.url)
  await page.getByTestId('all-agents-row').click()
  const view = page.getByTestId('all-agents-view')
  await expect(view).toBeVisible()
  const pick = (id: string) => page.locator(`[data-testid="agent-task"][data-task="${id}"]`).first().click()
  await pick(t1.id)
  await expect(view).toHaveAttribute('data-detail', t1.id)
  await pick(t2.id)
  await expect(view).toHaveAttribute('data-detail', t2.id)
  // Held: the list, the highlight on A (the one before B).
  const sw = page.getByTestId('switcher')
  const sel = sw.locator('[role="option"][aria-selected="true"]')
  await page.keyboard.down('Alt')
  await page.keyboard.press('KeyQ')
  await expect(sw).toBeVisible()
  await expect(sel).toHaveAttribute('data-key', t1.id)
  await page.keyboard.up('Alt')
  await expect(sw).toBeHidden()
  // Still All agents, A shown beside its Tasks pane; no agent's stream.
  await expect(view).toHaveAttribute('data-detail', t1.id)
  await expect(page.getByTestId('task-card-title')).toContainText('Fix the gauge reading')
  await expect(stream(page)).toHaveCount(0)
  await expect(page).toHaveURL(/v=alltasks/)
  await expect(page).toHaveURL(new RegExp(`k=${t1.id}`))
  // A quick press flips back to B, there too.
  await page.keyboard.press('Alt+KeyQ')
  await expect(view).toHaveAttribute('data-detail', t2.id)
  await expect(stream(page)).toHaveCount(0)
  // Recorded with their agents: from an agent's page, the list opens a task on its own agent's page.
  await page.goto(`${minbox.url}/#s=${a.id}&v=agent&k=${t1.id}`)
  await expect(page.getByTestId('task-card-title')).toContainText('Fix the gauge reading')
  await page.keyboard.press('Alt+KeyQ')
  await expect(page.getByTestId('task-card-title')).toContainText('Restyle the login page')
  await expect(stream(page)).toHaveAttribute('data-session', b.id)
})
