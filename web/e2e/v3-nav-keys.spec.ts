// The keys to the Agents screen and the Inbox (⌃⌥A, ⌃⌥I by default on a Mac, Alt+A, Alt+I elsewhere;
// Settings › Keyboard). ⌃⌥A opens Agents with the keys in its filter (a switcher: type, ↓ / ↑, Enter
// opens the agent's page); ⌃⌥I the Inbox, where j / k pick its rows. Both work from a text box too and
// type nothing. ⌥A / ⌥I alone are the box's again on a Mac (å, the dead accent): not caught. Both are
// in ⌘K with their keys, and in the keyboard help.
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

test('⌃⌥A opens Agents with the keys in its filter; type, ↓ and Enter open an agent; ⌃⌥I opens the Inbox, j / k pick its rows', async ({ page, minbox }) => {
  const { a, b } = await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/')
  await expect(page.getByTestId('inbox')).toBeVisible()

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

  // ⌃⌥I: the Inbox; bare h and l do nothing there, j picks its first row.
  await page.keyboard.press(INBOX)
  await expect(page.getByTestId('inbox')).toBeVisible()
  const url = page.url()
  for (const k of ['h', 'l']) await page.keyboard.press(k)
  await page.waitForTimeout(200)
  expect(page.url()).toBe(url)
  await page.keyboard.press('j')
  await expect(page.getByTestId('inbox-detail')).toBeVisible()
  await expect(page).toHaveURL(/[#&]k=/)

  // ⌃⌥A from there again: Agents.
  await page.keyboard.press(AGENTS)
  await expect(page).toHaveURL(/#v=agents$/)
  await expect(filter).toBeFocused()
})

test('⌃⌥A and ⌃⌥I from the reply box: they open Agents / the Inbox and type nothing', async ({ page, minbox }) => {
  const { a, one } = await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/#k=' + one.id)
  await expect(page.getByTestId('inbox-detail')).toHaveAttribute('data-task', one.id)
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
  const box = page.getByTestId('inbox-detail').getByTestId('task-composer').getByTestId('composer-text')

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

  // ⌃⌥I in an agent's reply box: the Inbox; nothing typed.
  await page.locator(`[data-testid="agent-row"][data-session="${a.id}"]`).click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  const sbox = page.getByTestId('stream-view').getByTestId('composer-text')
  await sbox.click()
  await sbox.fill('draft')
  await expect(sbox).toHaveValue('draft')
  const before2 = await inputs()
  await page.keyboard.press(INBOX)
  await expect(page.getByTestId('inbox')).toBeVisible()
  expect(await log()).toEqual({ code: 'KeyI', prevented: true, value: 'draft' })
  expect(await inputs()).toBe(before2)
})

test('⌘K lists Open Agents and Open Inbox with their keys; the help shows them', async ({ page, minbox }) => {
  await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/')
  await expect(page.getByTestId('inbox')).toBeVisible()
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
  const inbox = page.locator('[data-testid="palette-item"][data-id="inbox"]')
  await expect(inbox).toContainText(alt + 'I')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('inbox')).toBeVisible()

  // The help lists both keys and the Inbox's moves; nothing of All agents.
  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('palette-input').fill('>keyboard shortcuts')
  await page.keyboard.press('Enter')
  const help = page.getByTestId('help-dialog')
  await expect(help).toBeVisible()
  await expect(help).toContainText(alt + 'A')
  await expect(help).toContainText(alt + 'I')
  await expect(help).toContainText('J / K')
  await expect(help).not.toContainText('All agents')
  await expect(help).not.toContainText('H / L')
})

test('⌥A and ⌥I alone in the reply box on a Mac are the box\'s (å, the dead accent): not caught, the view stays', async ({ page, minbox }) => {
  test.skip(!mac, 'a Mac key: elsewhere Alt+A is the shortcut')
  const { one } = await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/#k=' + one.id)
  const box = page.getByTestId('inbox-detail').getByTestId('task-composer').getByTestId('composer-text')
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
  await page.keyboard.press('Alt+KeyI')
  await expect.poll(last).toEqual({ code: 'KeyI', prevented: false })
  await page.waitForTimeout(200)
  expect(page.url()).toBe(url)
  await expect(box).toBeFocused()
  await expect(page.getByTestId('agents-view')).toHaveCount(0)
})
