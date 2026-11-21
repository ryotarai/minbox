// The agent's terminal floats over the content from the right by default (the layout stays as it is), as
// the shell does (v3-shell-float.spec), and hides again when the person presses or focuses outside it;
// hidden, it keeps its terminal (no new socket, the same scrollback). Keys typed in it reach the agent's
// TUI, Escape too (Claude Code's interrupt). The pin in its header docks it as a pane, kept in this
// browser apart from the shell's choice. One float shows at a time.
import type { Page } from '@playwright/test'
import { createSession, expect, expectTerminal, terminalText, test } from './fixtures'
import { bindKeys } from './v3'

test.use({ agentTerminalMode: 'float' })

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!
const focusIn = (page: Page, id: string) => page.evaluate((id) => !!document.activeElement?.closest(`[data-testid="${id}"]`), id)
/** A press on the messages, left of the float (it covers the stream's right part). */
const clickOutside = (page: Page) => page.getByTestId('stream-view').locator('.v-scroll').click({ position: { x: 40, y: 120 } })

test('the agent terminal floats over the content, hides on a press or focus outside, and keeps its session', async ({ page, minbox }) => {
  await bindKeys(page, { terminal: { code: 'KeyT', alt: true } })
  const sockets: string[] = []
  const sent: string[] = []
  page.on('websocket', (ws) => {
    sockets.push(ws.url())
    ws.on('framesent', (f) => sent.push(typeof f.payload === 'string' ? f.payload : f.payload.toString('utf8')))
  })
  await page.goto(minbox.url)
  const toggle = page.getByTestId('terminal-toggle')
  const float = page.getByTestId('terminal-float')
  const term = float.getByTestId('terminal')

  // createSession opens it with its button: floating, over the content.
  await createSession(page, minbox.dataDir, 'work')
  await expect(float).toBeVisible()
  await expect(float).toHaveAttribute('data-open', 'true')
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expectTerminal(page, 'ready>')
  await expect(page.getByTestId('side-terminal')).toHaveCount(0)
  expect(await page.getByTestId('v3-app').getAttribute('data-panes')).not.toContain('terminal')
  await expect(page.getByTestId('terminal-mode')).toHaveAttribute('data-mode', 'float')
  // At the right edge, under the header (whose buttons stay in reach).
  const vp = page.viewportSize()!
  await expect.poll(async () => Math.abs((await box(page, 'terminal-float')).x + (await box(page, 'terminal-float')).width - vp.width)).toBeLessThan(2)
  const f = await box(page, 'terminal-float')
  expect(f.width).toBeGreaterThanOrEqual(420)
  expect(f.y).toBeGreaterThanOrEqual((await toggle.boundingBox())!.y + 10)

  // Hidden and shown again, the stream keeps its width: the float takes no room in the layout.
  await clickOutside(page)
  await expect(float).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  const before = await box(page, 'stream-view')
  await toggle.click()
  await expect(float).toBeVisible()
  expect(Math.abs((await box(page, 'stream-view')).width - before.width)).toBeLessThan(2)

  // Focus goes into the terminal: typing reaches the agent's TUI.
  await expect.poll(() => focusIn(page, 'terminal-float')).toBe(true)
  await page.keyboard.type('float-typed')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page), { timeout: 15_000 }).toMatch(/echo: float-typed/)
  // A paste goes in too.
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/plain', 'float-pasted')
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page), { timeout: 15_000 }).toMatch(/echo: float-pasted/)
  await page.evaluate(() => ((window as any).__termBefore = (window as any).__minboxTerminal))
  const socketsOpen = sockets.length

  // A press inside (the terminal, its header) keeps it; Escape goes to the TUI (Claude Code's
  // interrupt), and neither hides the float nor leaves the agent's page.
  await term.click()
  const escBefore = sent.filter((s) => s === '\x1b').length
  await page.keyboard.press('Escape')
  await expect.poll(() => sent.filter((s) => s === '\x1b').length).toBe(escBefore + 1)
  await float.getByTestId('terminal-session-name').click()
  await page.waitForTimeout(300)
  await expect(float).toBeVisible()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  // T typed in it is the TUI's.
  await term.click()
  await page.keyboard.press('t')
  await page.waitForTimeout(300)
  await expect(float).toBeVisible()
  await page.keyboard.press('Enter')

  // A press outside hides it (the agent keeps running).
  await clickOutside(page)
  await expect(float).toBeHidden()
  // Focus moving outside (here the reply box) hides it too.
  await toggle.click()
  await expect(float).toBeVisible()
  await expect.poll(() => focusIn(page, 'terminal-float')).toBe(true)
  await page.getByTestId('composer-text').focus()
  await expect(float).toBeHidden()

  // Shown again: the same terminal, no new socket, the scrollback still there.
  await toggle.click()
  await expect(float).toBeVisible()
  expect(await page.evaluate(() => (window as any).__termBefore === (window as any).__minboxTerminal)).toBe(true)
  expect(await terminalText(page)).toMatch(/echo: float-typed/)
  // The header button toggles it (hides it, not hide-and-show-again).
  await toggle.click()
  await expect(float).toBeHidden()
  // The terminal's key (picked: ⌥T; none by default) from outside the terminal, both ways; a bare T
  // does nothing.
  await clickOutside(page)
  await page.keyboard.press('t')
  await page.waitForTimeout(300)
  await expect(float).toBeHidden()
  await page.keyboard.press('Alt+KeyT')
  await expect(float).toBeVisible()
  await clickOutside(page)
  await expect(float).toBeHidden()
  // The palette's command too.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('palette-input').fill('terminal')
  await page.getByTestId('palette-item').filter({ hasText: /Show .* terminal/ }).first().click()
  await expect(float).toBeVisible()
  expect(sockets.length).toBe(socketsOpen)
  expect(await page.evaluate(() => (window as any).__termBefore === (window as any).__minboxTerminal)).toBe(true)
})

test('one float at a time: the terminal and the shell take turns, both kept', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'work')
  await expectTerminal(page, 'ready>')
  const termFloat = page.getByTestId('terminal-float')
  const shellFloat = page.getByTestId('shell-float')
  await expect(termFloat).toBeVisible()
  await page.evaluate(() => ((window as any).__termBefore = (window as any).__minboxTerminal))

  // The shell's button: the shell slides in, the terminal goes (still there, hidden).
  await page.getByTestId('shell-toggle').click()
  await expect(shellFloat).toBeVisible()
  await expect(termFloat).toBeHidden()
  await expect(termFloat).toHaveCount(1)
  await expect(page.getByTestId('terminal-toggle')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('shell-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => terminalText(page, 'shell'), { timeout: 15_000 }).toContain('❯')
  await expect.poll(() => focusIn(page, 'shell-float')).toBe(true)

  // The terminal's button: the other way.
  await page.getByTestId('terminal-toggle').click()
  await expect(termFloat).toBeVisible()
  await expect(shellFloat).toBeHidden()
  await expect(shellFloat).toHaveCount(1)
  await expect.poll(() => focusIn(page, 'terminal-float')).toBe(true)
  expect(await page.evaluate(() => (window as any).__termBefore === (window as any).__minboxTerminal)).toBe(true)

  // Ctrl+` from inside the terminal: the shell.
  await page.keyboard.press('Control+`')
  await expect(shellFloat).toBeVisible()
  await expect(termFloat).toBeHidden()
})

test('the pin docks the agent terminal as a pane (kept across a reload, apart from the shell) and floats it again', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'work')
  await expectTerminal(page, 'ready>')
  const toggle = page.getByTestId('terminal-toggle')
  await expect(page.getByTestId('terminal-float')).toBeVisible()
  await page.getByTestId('terminal-mode').click()

  // Docked: a pane beside the stream, as before, and a press outside leaves it.
  await expect(page.getByTestId('side-terminal')).toBeVisible()
  await expect(page.getByTestId('terminal-float')).toHaveCount(0)
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-panes', /terminal/)
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('terminal-mode')).toHaveAttribute('data-mode', 'pane')
  expect(await page.evaluate(() => localStorage.getItem('minbox:agent-terminal-mode'))).toBe('pane')
  await clickOutside(page)
  await expect(page.getByTestId('side-terminal')).toBeVisible()
  // The shell's choice is its own: it still floats.
  expect(await page.evaluate(() => localStorage.getItem('minbox:shell-terminal-mode'))).toBeNull()
  await page.getByTestId('shell-toggle').click()
  await expect(page.getByTestId('shell-float')).toBeVisible()
  await expect(page.getByTestId('side-terminal')).toBeVisible()
  await clickOutside(page)
  await expect(page.getByTestId('shell-float')).toBeHidden()

  // Kept across a reload: still a pane, still open; its button hides and shows it as a pane.
  await page.reload()
  await expect(page.getByTestId('side-terminal')).toBeVisible()
  await toggle.click()
  await expect(page.getByTestId('side-terminal')).toHaveCount(0)
  await toggle.click()
  await expect(page.getByTestId('side-terminal')).toBeVisible()
  await expect(page.getByTestId('terminal-float')).toHaveCount(0)

  // The same button floats it again: open, over the content.
  await page.getByTestId('terminal-mode').click()
  await expect(page.getByTestId('side-terminal')).toHaveCount(0)
  await expect(page.getByTestId('terminal-float')).toBeVisible()
  await expect(page.getByTestId('terminal-mode')).toHaveAttribute('data-mode', 'float')
  expect(await page.evaluate(() => localStorage.getItem('minbox:agent-terminal-mode'))).toBe('float')
  await page.reload()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await expect(page.getByTestId('side-terminal')).toHaveCount(0)
  await toggle.click()
  await expect(page.getByTestId('terminal-float')).toBeVisible()
})
