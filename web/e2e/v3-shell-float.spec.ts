// The agent's shell floats over the content from the right by default (the layout stays as it is), and
// hides again when the person presses or focuses outside it; hidden, it keeps its terminal (no new
// socket, the same scrollback). The pin in its header docks it as a pane (as it was before), kept in this
// browser across reloads, and the same button floats it again.
import type { Page } from '@playwright/test'
import { createSession, expect, expectTerminal, terminalText, test } from './fixtures'

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!
const focusInFloat = (page: Page) => page.evaluate(() => !!document.activeElement?.closest('[data-testid="shell-float"]'))

test('the shell floats over the content, hides on a press or focus outside, and keeps its session', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'work')
  await expectTerminal(page, 'ready>')
  const sockets: string[] = []
  page.on('websocket', (ws) => sockets.push(ws.url()))

  const toggle = page.getByTestId('shell-toggle')
  const float = page.getByTestId('shell-float')
  const before = await box(page, 'stream-view')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(float).toBeVisible()
  await expect(float).toHaveAttribute('data-open', 'true')
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  // Over the content: the stream keeps its width, no pane is docked for it.
  await expect(page.getByTestId('side-shell')).toHaveCount(0)
  expect(await page.getByTestId('v3-app').getAttribute('data-panes')).not.toContain('shell')
  const after = await box(page, 'stream-view')
  expect(Math.abs(after.width - before.width)).toBeLessThan(2)
  // At the right edge, under the header (whose buttons stay in reach).
  const vp = page.viewportSize()!
  // (once it has slid in)
  await expect.poll(async () => Math.abs((await box(page, 'shell-float')).x + (await box(page, 'shell-float')).width - vp.width)).toBeLessThan(2)
  const f = await box(page, 'shell-float')
  expect(f.width).toBeGreaterThanOrEqual(420)
  expect(f.y).toBeGreaterThanOrEqual((await toggle.boundingBox())!.y + 10)
  await expect(page.getByTestId('shell-mode')).toHaveAttribute('data-mode', 'float')

  // Focus goes into the shell: typing reaches it.
  await expect.poll(() => terminalText(page, 'shell'), { timeout: 15_000 }).toContain('❯')
  await expect.poll(() => focusInFloat(page)).toBe(true)
  await page.keyboard.type('echo float-$((6*7))')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page, 'shell'), { timeout: 15_000 }).toMatch(/^float-42$/m)
  await page.evaluate(() => ((window as any).__shellBefore = (window as any).__minboxShellTerminal))
  const socketsOpen = sockets.length

  // A press inside (the terminal, its header) keeps it; Escape is the shell's.
  await float.getByTestId('terminal').click()
  await page.keyboard.press('Escape')
  await float.locator('.mono').click()
  await page.waitForTimeout(300)
  await expect(float).toBeVisible()

  // A press outside hides it (the shell keeps running).
  await page.getByTestId('stream-view').locator('.v-scroll').click()
  await expect(float).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  // Focus moving outside (here the reply box) hides it too.
  await toggle.click()
  await expect(float).toBeVisible()
  await expect.poll(() => focusInFloat(page)).toBe(true)
  await page.getByTestId('composer-text').focus()
  await expect(float).toBeHidden()

  // Shown again: the same terminal, no new socket, the scrollback still there.
  await toggle.click()
  await expect(float).toBeVisible()
  expect(await page.evaluate(() => (window as any).__shellBefore === (window as any).__minboxShellTerminal)).toBe(true)
  expect(await terminalText(page, 'shell')).toMatch(/^float-42$/m)
  expect(sockets.length).toBe(socketsOpen)
  // The header button toggles it (hides it, not hide-and-show-again).
  await toggle.click()
  await expect(float).toBeHidden()
  // Ctrl+` too, both ways (from inside the terminal as well).
  await page.getByTestId('stream-view').locator('.v-scroll').click()
  await page.keyboard.press('Control+`')
  await expect(float).toBeVisible()
  await expect.poll(() => focusInFloat(page)).toBe(true)
  await page.keyboard.press('Control+`')
  await expect(float).toBeHidden()
  expect(sockets.length).toBe(socketsOpen)
})

test('the pin docks the shell as a pane (kept across a reload) and floats it again', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'work')
  await expectTerminal(page, 'ready>')
  const toggle = page.getByTestId('shell-toggle')
  await toggle.click()
  await expect(page.getByTestId('shell-float')).toBeVisible()
  await page.getByTestId('shell-mode').click()

  // Docked: a pane beside the stream, as before, and a press outside leaves it.
  await expect(page.getByTestId('side-shell')).toBeVisible()
  await expect(page.getByTestId('shell-float')).toHaveCount(0)
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-panes', /shell/)
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('shell-mode')).toHaveAttribute('data-mode', 'pane')
  expect(await page.evaluate(() => localStorage.getItem('minbox:shell-terminal-mode'))).toBe('pane')
  await page.getByTestId('stream-view').locator('.v-scroll').click()
  await expect(page.getByTestId('side-shell')).toBeVisible()

  // Kept across a reload: still a pane, still open; its button hides and shows it as a pane.
  await page.reload()
  await expect(page.getByTestId('side-shell')).toBeVisible()
  await toggle.click()
  await expect(page.getByTestId('side-shell')).toHaveCount(0)
  await toggle.click()
  await expect(page.getByTestId('side-shell')).toBeVisible()
  await expect(page.getByTestId('shell-float')).toHaveCount(0)

  // The same button floats it again: open, over the content.
  await page.getByTestId('shell-mode').click()
  await expect(page.getByTestId('side-shell')).toHaveCount(0)
  await expect(page.getByTestId('shell-float')).toBeVisible()
  await expect(page.getByTestId('shell-mode')).toHaveAttribute('data-mode', 'float')
  expect(await page.evaluate(() => localStorage.getItem('minbox:shell-terminal-mode'))).toBe('float')
  await page.reload()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await expect(page.getByTestId('side-shell')).toHaveCount(0)
  await toggle.click()
  await expect(page.getByTestId('shell-float')).toBeVisible()
})
