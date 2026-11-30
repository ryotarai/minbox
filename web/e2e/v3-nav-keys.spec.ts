// The key to the Agents screen (⌃⌥A by default on a Mac, Alt+A elsewhere; Settings › Keyboard). ⌃⌥A
// opens Agents with the keys in its filter (a switcher: type, ↓ / ↑, Enter opens the agent's page). It
// works from a text box too and types nothing. ⌥A alone is the box's again on a Mac (å): not caught. It
// is in ⌘K with its key, and in the keyboard help. There is no Inbox any more: its key (⌃⌥I) is gone.
import { expect, test } from './fixtures'
import { api, startAgent, type Agent } from './v3'

const mac = process.platform === 'darwin'
const mod = mac ? 'Meta' : 'Control'
// The default keys: ⌃⌥ on a Mac (⌥ alone types text there), Alt elsewhere.
const nav = mac ? 'Control+Alt' : 'Alt'
const AGENTS = `${nav}+KeyA`
const INBOX = `${nav}+KeyI`

async function setup(minbox: Parameters<typeof startAgent>[0]) {
  const a = await startAgent(minbox, 'api')
  const b = await startAgent(minbox, 'web')
  const task = (ag: Agent, title: string) => api(minbox, 'POST', '/api/v3/tasks', { project_id: ag.project_id, title, session_id: ag.id })
  const one = await task(a, 'Fix the gauge reading')
  const two = await task(b, 'Restyle the login page')
  return { a, b, one, two }
}

test('⌃⌥A opens Agents with the keys in its filter; type, ↓ and Enter open an agent; ⌃⌥I does nothing', async ({ page, minbox }) => {
  const { a, b } = await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/')
  await expect(page.getByTestId('stream-view')).toBeVisible()

  // ⌃⌥A: Agents, the filter focused.
  await page.keyboard.press(AGENTS)
  await expect(page).toHaveURL(/#v=agents$/)
  const view = page.getByTestId('agents-view')
  const filter = page.getByTestId('agents-filter')
  await expect(filter).toBeFocused()
  await expect(view.getByTestId('agent-row')).toHaveCount(2)
  // Typed: the matches; ↓ to the first, Enter opens it.
  await page.keyboard.type('we')
  await expect(view.getByTestId('agents-matches').getByTestId('agent-row')).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await expect(view.locator(`[data-testid="agent-row"][data-session="${b.id}"]`)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', b.id)
  // ⌃⌥I (the Inbox's key once): nothing.
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  const url = page.url()
  await page.keyboard.press(INBOX)
  await page.waitForTimeout(200)
  expect(page.url()).toBe(url)
  // No match: says so; Esc clears the filter (the screen stays).
  await page.keyboard.press(AGENTS)
  await expect(filter).toBeFocused()
  await expect(filter).toHaveValue('')
  await page.keyboard.type('zzz')
  await expect(view.getByTestId('agents-no-match')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(filter).toHaveValue('')
  await expect(view.getByTestId('agent-row')).toHaveCount(2)
  await expect(page).toHaveURL(/#v=agents$/)
  // ↓ from the filter, then ↓ again: the rows in turn.
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  const focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.session)
  expect([a.id, b.id]).toContain(focused)
})

test('⌃⌥A from the reply box: it opens Agents and types nothing', async ({ page, minbox }) => {
  const { a, one } = await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${one.id}`)
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', one.id)
  // Every keydown as the page saw it after the app's handlers (prevented or not, its target's text), and every input.
  await page.evaluate(() => {
    const w = window as unknown as { __keys: { code: string; prevented: boolean; value: string }[]; __inputs: number }
    w.__keys = []
    w.__inputs = 0
    window.addEventListener('keydown', (e) => w.__keys.push({ code: e.code, prevented: e.defaultPrevented, value: (e.target as HTMLTextAreaElement)?.value ?? '' }), true)
    document.addEventListener('input', () => w.__inputs++, true)
  })
  const log = () => page.evaluate(() => (window as unknown as { __keys: { code: string; prevented: boolean; value: string }[] }).__keys.slice(-1)[0])
  const inputs = () => page.evaluate(() => (window as unknown as { __inputs: number }).__inputs)
  const box = page.getByTestId('stream-view').getByTestId('composer-text')

  // Normal text is still text.
  await box.click()
  await box.pressSequentially('hello')
  await expect(box).toHaveValue('hello')
  const before = await inputs()
  expect(before).toBeGreaterThan(0)

  // ⌃⌥A in the box: Agents; the key's default prevented, the box's text as it was, no input.
  await page.keyboard.press(AGENTS)
  await expect(page).toHaveURL(/#v=agents$/)
  expect(await log()).toEqual({ code: 'KeyA', prevented: true, value: 'hello' })
  expect(await inputs()).toBe(before)
  // The keys are in its filter now.
  await expect(page.getByTestId('agents-filter')).toBeFocused()
})

test('⌘K lists Open Agents with its key and no Open Inbox; the help shows it', async ({ page, minbox }) => {
  await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/')
  await expect(page.getByTestId('stream-view')).toBeVisible()
  const alt = mac ? '⌃⌥' : 'Alt+'

  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('palette-input').fill('>agents')
  const item = page.locator('[data-testid="palette-item"][data-id="all-agents"]')
  await expect(item).toContainText('Open Agents')
  await expect(item).toContainText(alt + 'A')
  await expect(page.locator('[data-testid="palette-item"]').filter({ hasText: 'All agents' })).toHaveCount(0)
  await item.click()
  await expect(page).toHaveURL(/#v=agents$/)
  await expect(page.getByTestId('agents-filter')).toBeFocused()

  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('palette-input').fill('>inbox')
  await expect(page.locator('[data-testid="palette-item"][data-id="inbox"]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // The help lists the key; nothing of All agents or the Inbox.
  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('palette-input').fill('>keyboard shortcuts')
  await page.keyboard.press('Enter')
  const help = page.getByTestId('help-dialog')
  await expect(help).toBeVisible()
  await expect(help).toContainText(alt + 'A')
  await expect(help).not.toContainText(alt + 'I')
  await expect(help).not.toContainText('Inbox')
  await expect(help).not.toContainText('All agents')
  await expect(help).not.toContainText('H / L')
})

test('⌥A alone in the reply box on a Mac is the box\'s (å): not caught, the view stays', async ({ page, minbox }) => {
  test.skip(!mac, 'a Mac key: elsewhere Alt+A is the shortcut')
  const { a, one } = await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${one.id}`)
  const box = page.getByTestId('stream-view').getByTestId('composer-text')
  await expect(box).toBeVisible()
  await page.evaluate(() => {
    const w = window as unknown as { __keys: { code: string; prevented: boolean }[] }
    w.__keys = []
    // Bubble phase on the window: after every handler of the app.
    window.addEventListener('keydown', (e) => w.__keys.push({ code: e.code, prevented: e.defaultPrevented }))
  })
  const last = () => page.evaluate(() => (window as unknown as { __keys: { code: string; prevented: boolean }[] }).__keys.slice(-1)[0])
  await box.click()
  await box.fill('draft')
  const url = page.url()

  await page.keyboard.press('Alt+KeyA')
  await expect.poll(last).toEqual({ code: 'KeyA', prevented: false })
  await page.waitForTimeout(200)
  expect(page.url()).toBe(url)
  await expect(box).toBeFocused()
  await expect(page.getByTestId('agents-view')).toHaveCount(0)
})
