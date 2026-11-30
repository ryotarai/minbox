// The bottom bar (desktop and tablet) with Chief at its right end: its most recent open tasks as chips,
// Ask Chief and its history; a chip (or Ask Chief) opens Chief's conversation in a panel floating above
// the bar's right end, where the person reads and writes as in Chief's page. Minimize folds it back,
// expand opens Chief's page at the task, close lets it go; it stays as it was across a reload. Chief's
// items hide on Chief's own page; a phone has none (its Chief tab).
import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { api, asAgent, runAction, say, startAgent, type Agent } from './v3'

async function chiefAgent(m: { url: string }): Promise<Agent> {
  let st: any = null
  await expect
    .poll(async () => {
      st = await api(m as never, 'GET', '/api/chief')
      return st.session?.status
    }, { timeout: 15_000 })
    .toBe('idle')
  return { id: st.session_id, name: 'Chief', project_id: st.session.project_id }
}

/** A task of Chief's (created as the person would through Chief: its agent is Chief). */
async function chiefTask(m: { url: string }, chief: Agent, title: string): Promise<string> {
  const t = await api(m as never, 'POST', '/api/v3/tasks', { project_id: chief.project_id, title, session_id: chief.id })
  return t.id
}

// CHIEF_FLOAT_SHOTS=<dir>: the bar and the open panel in the dark theme, saved there.
async function shotTo(page: Page, name: string) {
  const dir = process.env.CHIEF_FLOAT_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await page.waitForTimeout(150)
  await page.screenshot({ path: `${dir}/${name}.png` })
}

test("Chief at hand: chips of its recent tasks in the bottom bar open its conversation in a floating panel", async ({ page, minbox: m }) => {
  await startAgent(m, 'worker')
  // No Chief yet: no bottom bar, the content goes to the bottom. (On the Agents screen: the main view
  // that is no agent's stream.)
  await page.goto(m.url + '/#v=agents')
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await expect(page.getByTestId('bottom-bar')).toHaveCount(0)

  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  const oldest = await chiefTask(m, chief, 'Tidy the old branches')
  const login = await chiefTask(m, chief, 'Check the login page')
  const notes = await chiefTask(m, chief, 'Write the release notes')
  await say(m, chief, 'How is the login page doing?', [login])
  await expect.poll(async () => (await api(m, 'GET', `/api/v3/tasks/${login}`)).messages.some((x: any) => x.author === 'agent'), { timeout: 20_000 }).toBe(true)
  const newest = await chiefTask(m, chief, 'Plan the next sprint')

  await page.reload()
  const bar = page.getByTestId('bottom-bar')
  await expect(bar).toBeVisible()
  // Full width along the bottom, and the content ends above it.
  const box = (await bar.boundingBox())!
  const vp = page.viewportSize()!
  expect(box.x).toBeLessThanOrEqual(1)
  expect(box.width).toBeGreaterThanOrEqual(vp.width - 1)
  expect(Math.round(box.y + box.height)).toBe(vp.height)
  expect(box.height).toBeLessThanOrEqual(32)
  const mainBox = (await page.locator('.v-main').boundingBox())!
  expect(mainBox.y + mainBox.height).toBeLessThanOrEqual(box.y + 1)

  // Chief's three most recently active open tasks, newest first; Ask Chief and its history after them.
  const chips = page.getByTestId('chief-float-chip')
  await expect(chips).toHaveCount(3)
  expect(await chips.evaluateAll((cs) => cs.map((c) => c.getAttribute('data-task')))).toEqual([newest, login, notes])
  expect(await chips.evaluateAll((cs) => cs.map((c) => c.getAttribute('data-task')))).not.toContain(oldest)
  await expect(chips.first()).toHaveText('Plan the next sprint')
  await expect(page.getByTestId('chief-float-ask')).toContainText('Ask Chief')
  await expect(page.getByTestId('chief-float-history')).toBeVisible()
  // Chief's reply about the login page is unread: its chip has the dot.
  await expect(page.locator(`[data-testid="chief-float-chip"][data-task="${login}"] [data-testid="chief-float-chip-dot"]`)).toHaveCount(1)
  await shotTo(page, 'chief-float-bar')

  // A chip opens that task's conversation in the panel.
  const panel = page.getByTestId('chief-float-panel')
  await expect(panel).toHaveCount(0)
  await page.locator(`[data-testid="chief-float-chip"][data-task="${login}"]`).click()
  await expect(panel).toBeVisible()
  await expect(panel).toHaveAttribute('data-task', login)
  await expect(page.getByTestId('chief-float-title')).toHaveText('Check the login page')
  await expect(panel.getByText('How is the login page doing?')).toBeVisible()
  await expect(panel.getByText(/Noted for “Check the login page”/)).toBeVisible()
  await expect(page.locator(`[data-testid="chief-float-chip"][data-task="${login}"]`)).toHaveAttribute('aria-pressed', 'true')
  // The panel floats at the bottom right, above the bar.
  const pb = (await panel.boundingBox())!
  expect(pb.x + pb.width).toBeGreaterThan(vp.width - 30)
  expect(pb.y + pb.height).toBeLessThanOrEqual(box.y)
  // Its box takes the keys as it opens; the message goes to Chief about the task.
  const text = panel.getByTestId('composer-text')
  await expect(text).toBeFocused()
  await text.fill('Also check the logout button')
  await panel.getByTestId('composer-send').click()
  await expect.poll(async () => (await api(m, 'GET', `/api/v3/tasks/${login}`)).messages.some((x: any) => x.author === 'user' && x.words === 'Also check the logout button'), { timeout: 15_000 }).toBe(true)
  await expect(panel.getByText('Also check the logout button')).toBeVisible()
  // The main view stays where it was (the Agents screen).
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-view', 'agents')
  await shotTo(page, 'chief-float-panel')

  // Kept across a reload: open, on that task.
  await page.reload()
  await expect(panel).toBeVisible()
  await expect(panel).toHaveAttribute('data-task', login)

  // Minimize folds it back to the bar; its chip opens it again as it was.
  await page.getByTestId('chief-float-min').click()
  await expect(panel).toHaveCount(0)
  await expect(bar).toBeVisible()
  await page.reload()
  await expect(bar).toBeVisible()
  await expect(panel).toHaveCount(0)
  await page.locator(`[data-testid="chief-float-chip"][data-task="${login}"]`).click()
  await expect(panel).toHaveAttribute('data-task', login)
  // Esc inside it (from its reply box) minimizes it too; the view stays.
  await expect(panel.getByTestId('composer-text')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-view', 'agents')

  // Ask Chief: its whole stream.
  await page.getByTestId('chief-float-ask').click()
  await expect(panel).toBeVisible()
  await expect(panel).not.toHaveAttribute('data-task', /.+/)
  await expect(page.getByTestId('chief-float-title')).toHaveText('Chief')
  await expect(panel.getByTestId('chief-float-stream')).toHaveAttribute('data-session', chief.id)
  await expect(page.getByTestId('stream-view')).toHaveCount(0)
  // Close: gone, and stays gone after a reload.
  await page.getByTestId('chief-float-close').click()
  await expect(panel).toHaveCount(0)
  await page.reload()
  await expect(bar).toBeVisible()
  await expect(panel).toHaveCount(0)

  // Expand: Chief's page at the task; there the bar stays without Chief's items.
  await page.locator(`[data-testid="chief-float-chip"][data-task="${notes}"]`).click()
  await expect(panel).toHaveAttribute('data-task', notes)
  await page.getByTestId('chief-float-expand').click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-detail', notes)
  await expect(panel).toHaveCount(0)
  await expect(bar).toBeVisible()
  await expect(page.getByTestId('chief-float-chip')).toHaveCount(0)
  await expect(page.getByTestId('chief-float-ask')).toHaveCount(0)

  // History: Chief's page; back on the Agents screen, the panel opens from the palette.
  await page.getByTestId('nav-agents').click()
  await expect(page.getByTestId('chief-float-history')).toBeVisible()
  await page.getByTestId('chief-float-history').click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  await page.goBack()
  await expect(page.getByTestId('chief-float-ask')).toBeVisible()
  await runAction(page, 'Chief panel', 'chief-panel')
  await expect(panel).toBeVisible()
  await expect(page.getByTestId('chief-float-title')).toHaveText('Chief')
})

test("switching Chief's tasks stays in its floating panel: chips, task links in it and in the main view; ‹ back to all of Chief", async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  const login = await chiefTask(m, chief, 'Check the login page')
  const notes = await chiefTask(m, chief, 'Write the release notes')
  await say(m, chief, 'How is the login page doing?', [login])
  await expect.poll(async () => (await api(m, 'GET', `/api/v3/tasks/${login}`)).messages.some((x: any) => x.author === 'agent'), { timeout: 20_000 }).toBe(true)
  // The worker's stream links Chief's task (an id in its text: lib/refLinks).
  const linked = await asAgent(m, worker, 'POST', '/api/agent/messages', { body: `Chief tracks this in ${notes}.`, task_status: 'done' })

  await page.goto(`${m.url}/#v=agent&s=${worker.id}`)
  const stream = page.getByTestId('stream-view')
  await expect(stream).toHaveAttribute('data-session', worker.id)
  const panel = page.getByTestId('chief-float-panel')
  const title = page.getByTestId('chief-float-title')
  const hash = () => page.evaluate(() => location.hash)
  const before = await hash()

  // Ask Chief: the whole stream; a task badge in it switches the panel to that task, the main view staying.
  await page.getByTestId('chief-float-ask').click()
  await expect(panel).not.toHaveAttribute('data-task', /.+/)
  await expect(page.getByTestId('chief-float-back')).toHaveCount(0)
  await panel.locator(`[data-testid="task-badge"][data-task="${login}"] .v-task-t`).first().click()
  await expect(panel).toHaveAttribute('data-task', login)
  await expect(title).toHaveText('Check the login page')
  await expect(panel.getByText(/Noted for “Check the login page”/)).toBeVisible()
  expect(await hash()).toBe(before)
  await expect(stream).toHaveAttribute('data-session', worker.id)
  await expect(stream).not.toHaveAttribute('data-detail', /.+/)
  await shotTo(page, 'chief-float-task')

  // A chip switches to another of Chief's tasks, in the panel too.
  await page.locator(`[data-testid="chief-float-chip"][data-task="${notes}"]`).click()
  await expect(panel).toHaveAttribute('data-task', notes)
  await expect(title).toHaveText('Write the release notes')
  expect(await hash()).toBe(before)

  // ‹ goes back to all of Chief.
  await page.getByTestId('chief-float-back').click()
  await expect(panel).not.toHaveAttribute('data-task', /.+/)
  await expect(title).toHaveText('Chief')
  await expect(panel.getByTestId('chief-float-stream')).toHaveAttribute('data-session', chief.id)
  await expect(page.getByTestId('chief-float-back')).toHaveCount(0)

  // Minimized: a link to Chief's task in the main view opens the panel on it; the main view stays.
  await page.getByTestId('chief-float-min').click()
  await expect(panel).toHaveCount(0)
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${linked.message_id}"]`)
  await msg.locator(`a[data-ref="${notes}"]`).first().click()
  await expect(panel).toBeVisible()
  await expect(panel).toHaveAttribute('data-task', notes)
  expect(await hash()).toBe(before)
  await expect(stream).toHaveAttribute('data-session', worker.id)
  await shotTo(page, 'chief-float-linked')

  // The palette's task search opens Chief's task there as well.
  await page.getByTestId('chief-float-back').click()
  await expect(panel).not.toHaveAttribute('data-task', /.+/)
  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+k`)
  await page.getByTestId('palette-input').fill('Check the login')
  await page.locator('[data-testid="palette-item"]', { hasText: 'Check the login page' }).first().click()
  await expect(panel).toHaveAttribute('data-task', login)
  expect(await hash()).toBe(before)

  // Expand still opens Chief's page at the task (full screen).
  await page.getByTestId('chief-float-expand').click()
  await expect(stream).toHaveAttribute('data-session', chief.id)
  await expect(stream).toHaveAttribute('data-detail', login)
  await expect(panel).toHaveCount(0)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('there is no bottom bar: Chief is its tab', async ({ page, minbox: m }) => {
    await api(m, 'POST', '/api/chief/start')
    const chief = await chiefAgent(m)
    await chiefTask(m, chief, 'Check the login page')
    await page.addInitScript(() => localStorage.setItem('minbox:v3-chief-float', JSON.stringify({ open: true, task: null })))
    await page.goto(m.url)
    await expect(page.getByTestId('tab-chief')).toBeVisible()
    await expect(page.getByTestId('bottom-bar')).toHaveCount(0)
    await expect(page.getByTestId('chief-float-panel')).toHaveCount(0)
  })

  test("a task of Chief's opens in its Chief tab, not the Agents stack", async ({ page, minbox: m }) => {
    await api(m, 'POST', '/api/chief/start')
    const chief = await chiefAgent(m)
    const login = await chiefTask(m, chief, 'Check the login page')
    await say(m, chief, 'How is the login page doing?', [login])
    await expect.poll(async () => (await api(m, 'GET', `/api/v3/tasks/${login}`)).messages.some((x: any) => x.author === 'agent'), { timeout: 20_000 }).toBe(true)
    await page.goto(m.url)
    await page.getByTestId('tab-chief').click()
    const stream = page.getByTestId('stream-view')
    await expect(stream).toHaveAttribute('data-session', chief.id)
    await stream.locator(`[data-testid="task-badge"][data-task="${login}"] .v-task-t`).first().click()
    await expect(stream).toHaveAttribute('data-detail', login)
    await expect(page.getByTestId('tab-chief')).toHaveClass(/\bon\b/)
    await expect(page.getByTestId('chief-float-panel')).toHaveCount(0)
  })
})
