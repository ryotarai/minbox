// The recent switcher (as Dia's Ctrl+Tab): ⌃Q for the tasks of every agent (the agents' ⌥Tab is gone; agents'
// streams are in the same list now: v3-recent-switcher.spec.ts).
// A quick press and release flips to the previous one with no list shown; held, the list shows, each
// further press moves to an older one (⇧ back), releasing ⌃ opens it, Esc stays. From the reply box
// too, without typing anything into it.
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'
import { api, openHelp, startAgent, type Agent, openAgent } from './v3'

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
const open = (page: Page, a: Agent) => openAgent(page, a.name)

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
  await openHelp(page)
  await expect(page.getByTestId('help-dialog')).toBeVisible()
  await expect(page.getByTestId('help-dialog')).not.toContainText('Recent agents')
  await expect(page.getByTestId('help-dialog')).toContainText('Recent tasks')
  expect(await page.evaluate(() => localStorage.getItem('minbox:mru-agents'))).toBeNull()
})

test('tasks: ⌃Q switches between the tasks opened, across agents; from the reply box without typing into it', async ({ page, minbox }) => {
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
  await page.keyboard.press('Control+KeyQ')
  await expect(title).toContainText('Restyle the login page')
  // Held: the list, with each task's agent; the oldest is on the other agent.
  const sw = page.getByTestId('switcher')
  const sel = sw.locator('[role="option"][aria-selected="true"]')
  await page.keyboard.down('Control')
  await page.keyboard.press('KeyQ')
  await expect(sw).toBeVisible()
  await expect(sw).toHaveAttribute('data-kind', 'recent')
  await expect(sw.getByTestId('switcher-item')).toHaveCount(3)
  await expect(sw.locator(`[data-key="${t1.id}"]`)).toContainText('api')
  await expect(sw.locator(`[data-key="${t3.id}"]`)).toContainText('web')
  await expect(sel).toHaveAttribute('data-key', t3.id)
  await page.keyboard.press('KeyQ')
  await expect(sel).toHaveAttribute('data-key', t1.id)
  await shot(page, 'tasks')
  await page.keyboard.up('Control')
  await expect(title).toContainText('Fix the gauge reading')
  await expect(stream(page)).toHaveAttribute('data-session', a.id)
  await expect(page).toHaveURL(new RegExp(`s=${a.id}.*k=${t1.id}|k=${t1.id}.*s=${a.id}`))

  // From the reply box: it switches, and nothing lands in the box (no œ, no tab).
  const box = page.locator('.v-main textarea[data-composer]')
  await box.click()
  await box.fill('draft')
  await page.keyboard.press('Control+KeyQ')
  await expect(title).toContainText('Restyle the login page')
  await page.keyboard.press('Control+KeyQ')
  await expect(title).toContainText('Fix the gauge reading')
  await expect(box).toHaveValue('draft')
  // Plain keys still type.
  await box.click()
  await page.keyboard.type(' q')
  await expect(box).toHaveValue('draft q')
  await expect(title).toContainText('Fix the gauge reading')
})
