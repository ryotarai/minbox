// No single-key shortcuts: a bare key (or ⇧ + a key) does nothing on the home landing (an agent's page, the
// sidebar's list beside it) or an agent's page, and typing in a text box is untouched; ⌘K and Ctrl+` still work. The actions that had a
// single key (next unread agent, undo…) take a key with a modifier picked in Settings › Keyboard.
// The one exception: R with text selected in a message replies quoting it (a key of the selection).
import { expect, test } from './fixtures'
import { agentReply, bindKeys, board, openHelp, say, startAgent, taskNamed } from './v3'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const BARE = ['t', 'r', 'j', 'k', 'n', 'x', 'z', 'e', 'q', 'o', 'f', '[', ']', '/', 'Shift+Slash', 'Shift+N', 'Shift+T', 'Shift+F', 'Shift+D', 'g', 'b', 'F2']

test('bare keys do nothing on the home landing and an agent page; typing is unaffected; ⌘K still works', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'alpha')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, 'Fix the gauge reading')
  await agentReply(minbox, a, /created a task/)

  await page.goto(minbox.url)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  await expect(page.locator(`[data-testid="sb-task"][data-task="${t.id}"]`)).toBeVisible()
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  const url = page.url()
  for (const k of BARE) await page.keyboard.press(k)
  await page.waitForTimeout(300)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  expect(page.url()).toBe(url)
  await expect(page.getByTestId('help-dialog')).toHaveCount(0)
  await expect(page.getByTestId('search-view')).toHaveCount(0)
  await expect(page.getByTestId('new-message-dialog')).toHaveCount(0)
  expect((await board(minbox)).tasks.find((x: any) => x.id === t.id)?.status).not.toBe('done')

  // An agent's page: no pane opens or folds, the reply box does not take the focus.
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const composer = page.getByTestId('composer-text')
  await expect(composer).toBeVisible()
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  const agentUrl = page.url()
  for (const k of BARE) await page.keyboard.press(k)
  await page.waitForTimeout(300)
  expect(page.url()).toBe(agentUrl)
  await expect(page.locator('[data-side-pane]')).toHaveCount(0)
  await expect(page.getByTestId('terminal-toggle')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('files-toggle')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('catchup-pane')).toBeVisible()
  await expect(composer).not.toBeFocused()
  await expect(page.getByTestId('help-dialog')).toHaveCount(0)

  // Typing in the reply box: every key is a character.
  await composer.click()
  await composer.pressSequentially('trjk?/nxz[]')
  await expect(composer).toHaveValue('trjk?/nxz[]')
  await expect(page.locator('[data-side-pane]')).toHaveCount(0)
  await composer.fill('')

  // ⌘K still opens the palette, also from the reply box.
  await page.keyboard.press(`${mod}+k`)
  await expect(page.getByTestId('palette')).toBeVisible()
})

test('a picked key with a modifier: next unread agent', async ({ page, minbox }) => {
  await bindKeys(page, { 'next-unread': { code: 'KeyN', alt: true } })
  const a = await startAgent(minbox, 'alpha')
  const b = await startAgent(minbox, 'beta')
  await say(minbox, b, 'please fix the gauge reading')
  await taskNamed(minbox, 'Fix the gauge reading')
  await agentReply(minbox, b, /created a task/)
  // From the Agents screen (the home address would land on beta itself: it has unread messages).
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  await page.keyboard.press('n')
  await page.waitForTimeout(200)
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.keyboard.press('Alt+KeyN')
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', b.id)
  void a

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('agents-view')).toBeVisible()
})

test('the help lists only keys with a modifier (and the fixed ones)', async ({ page, minbox }) => {
  await startAgent(minbox, 'alpha')
  await page.goto(minbox.url)
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await openHelp(page)
  const help = page.getByTestId('help-dialog')
  const keys = await help.locator('td .v-kbd').allTextContents()
  const mac = process.platform === 'darwin'
  for (const k of [mac ? '⌘K' : 'Ctrl+K', mac ? '⌃`' : 'Ctrl+`', mac ? '⌃Q' : 'Ctrl+Q', 'Esc', 'F2']) expect(keys.some((x) => x.includes(k))).toBe(true)
  for (const k of keys) expect(k).not.toMatch(/^(⇧?[A-Z/?]|g b · g a)$/)
})

test('R with text selected in a message replies quoting it; in the reply box R types', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'is the staging server up?')
  const r = await agentReply(minbox, a, /Sure — noted/)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const composer = page.getByTestId('composer-text')
  await expect(composer).toBeVisible()

  // No selection: R does nothing.
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  await page.keyboard.press('r')
  await page.waitForTimeout(200)
  await expect(composer).toHaveValue('')
  await expect(composer).not.toBeFocused()

  // Text selected in the agent's message: R quotes it into the reply box and focuses it.
  const p = page.locator(`[data-testid="v3-message"][data-message-id="${r.id}"] .v-bd p`).first()
  await p.selectText()
  await expect(page.getByTestId('quote-reply')).toContainText('R')
  await page.keyboard.press('r')
  await expect(composer).toHaveValue(/^> Sure.*\n\n$/s)
  await expect(composer).toBeFocused()

  // In the reply box R is a character, also with text selected there.
  await composer.fill('')
  await composer.pressSequentially('rr')
  await expect(composer).toHaveValue('rr')
  await composer.selectText()
  await page.keyboard.press('r')
  await expect(composer).toHaveValue('r')

  // The help mentions it.
  await composer.fill('')
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  await openHelp(page)
  await expect(page.getByTestId('help-dialog')).toContainText('R with text selected')
})
