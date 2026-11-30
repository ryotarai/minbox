import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectTerminal, test, typeInTerminal } from './fixtures'
import { startAgent, tray } from './v3'

// These drive the request tray above the composer (the pane on the right is the default on a wide window).
// The answer bar (tray / right pane) shows only on a desktop window with no room for the Catch up /
// Actions pane (v3-catchup-pane; a phone or tablet answers in the dock, v3-phone-now), so these run with
// answerBar (the sidebar dragged wider) on a window just wider than a tablet.
test.use({ requestsPlace: 'bottom', answerBar: true, viewport: { width: 1100, height: 900 } })
// The terminal as wide as the window, so the agent's lines read whole.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const l = JSON.parse(localStorage.getItem('minbox:layout') ?? '{}')
    localStorage.setItem('minbox:layout', JSON.stringify({ ...l, v3PaneW: { ...(l.v3PaneW ?? {}), terminal: 1010 } }))
  })
})

// Commands an agent asks the person to run (requests of kind command, or send_message `commands`,
// docs/agent-commands.md): the request tray shows a card with Allow / Deny while they wait or run; an
// allowed command runs on the agent's host, the card shows its exit code and output (the message's
// line, Details, once they finished), and the agent gets the results as a message from minbox.

const SHOTS = process.env.RUN_COMMANDS_SHOTS ?? ''

async function snap(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, name + '.png'), fullPage: false })
}

test('an agent asks to run commands: Allow runs one, Deny skips one, the results reach the agent', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'cmdr')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  await expectTerminal(page, 'ready>')
  await typeInTerminal(page, `cmds [{"command": "echo hello-from-allow; echo to-stderr >&2", "description": "Say hello"}, {"command": "echo nope > never.txt", "description": "Should be denied"}]`)
  await expectTerminal(page, /commands sent msg_/)

  const card = tray(page).getByTestId('run-commands')
  await expect(card).toBeVisible()
  await expect(card).toHaveAttribute('data-state', 'Waiting')
  const rows = card.getByTestId('run-command')
  await expect(rows).toHaveCount(2)
  // The message itself keeps one line: it asked to run 2 commands.
  const ref = page.getByTestId('request-ref').last()
  await expect(ref).toContainText('Asked to run 2 commands')
  await expect(rows.nth(0).getByTestId('run-command-line')).toContainText('$ echo hello-from-allow; echo to-stderr >&2')
  await expect(rows.nth(0)).toContainText('Say hello')
  await expect(rows.nth(0).getByTestId('run-command-cwd')).toContainText(join(minbox.dataDir, 'proj'))
  await expect(card.getByTestId('run-commands-allow-all')).toBeVisible()
  await expect(card.getByTestId('run-commands-deny-all')).toBeVisible()
  // The commands are what the person answers first: no reply help meanwhile.
  await expect(page.locator('[data-reply-help]')).toHaveCount(0)
  await snap(page, 'run-commands-desktop-pending')

  await rows.nth(1).getByTestId('run-command-deny').click()
  // Denied: it leaves the tray. One left: no "all" buttons, the row's own Allow.
  await expect(rows).toHaveCount(1)
  await expect(card.getByTestId('run-commands-allow-all')).toHaveCount(0)
  await rows.nth(0).getByTestId('run-command-allow').click()
  // Run: the tray goes; the message's line has the results (Details).
  await expect(tray(page)).toHaveCount(0, { timeout: 15_000 })
  await ref.getByTestId('request-ref-more').click()
  const done = ref.getByTestId('run-commands')
  const drows = done.getByTestId('run-command')
  await expect(drows).toHaveCount(2)
  await expect(drows.nth(1)).toHaveAttribute('data-state', 'denied')
  await expect(drows.nth(1).getByTestId('run-command-status')).toContainText('Denied')
  await expect(drows.nth(0)).toHaveAttribute('data-state', 'done', { timeout: 15_000 })
  await expect(drows.nth(0).getByTestId('run-command-status')).toContainText('Exit 0')
  await expect(drows.nth(0).getByTestId('run-command-output')).toHaveCount(0)
  await drows.nth(0).getByTestId('run-command-toggle').click()
  await expect(drows.nth(0).getByTestId('run-command-output')).toContainText('hello-from-allow')
  await expect(drows.nth(0).getByTestId('run-command-output')).toContainText('to-stderr')
  await expect(done.getByTestId('run-commands-reported')).toBeVisible()
  await expect(page.locator('[data-testid="v3-message"][data-kind="run_result"]')).toHaveCount(1)
  expect(existsSync(join(minbox.dataDir, 'proj', 'never.txt'))).toBe(false)
  // The agent gets them as a message from minbox, in Markdown with the output.
  await expectTerminal(page, /<<< inbox[\s\S]*the\s+person\s+decided\s+on\s+the\s+commands\s+you\s+asked\s+to\s+run[\s\S]*1\s+ran,\s+1\s+denied[\s\S]*hello-from-allow[\s\S]*denied\s+by\s+the\s+person/)
  await snap(page, 'run-commands-desktop-done')

  // Still there after a reload; nothing to decide any more.
  await page.reload()
  await ref.getByTestId('request-ref-more').click()
  await expect(done.getByTestId('run-command')).toHaveCount(2)
  await expect(done.getByTestId('run-command-allow')).toHaveCount(0)
  await expect(done).toHaveAttribute('data-state', 'Done')
  await expect(tray(page)).toHaveCount(0)
})

test('phone: the dock allows each command in turn, each card fits the screen', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'cmdp')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  await expectTerminal(page, 'ready>')
  const long = 'echo ' + 'a-very-long-argument-'.repeat(8)
  await typeInTerminal(page, `cmds [{"command": "echo one > order.txt", "description": "First"}, {"command": "cat order.txt; exit 2", "description": "Second fails"}, {"command": "${long}"}]`)
  await expectTerminal(page, /commands sent msg_/)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  // A phone answers in the dock above the reply box: one command at a time, Allow or Deny.
  const dock = page.getByTestId('action-dock')
  await expect(dock.getByTestId('dock-count')).toHaveText('1 of 3 here')
  const seen: string[] = []
  for (let i = 0; i < 3; i++) {
    const card = dock.getByTestId('cu-confirm')
    await expect(card).toBeVisible()
    const id = (await card.getAttribute('data-request'))!
    expect(seen).not.toContain(id)
    seen.push(id)
    const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }))
    expect(m.scroll).toBeLessThanOrEqual(m.inner)
    const box = (await card.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    const allow = (await card.getByTestId('cu-allow').boundingBox())!
    expect(allow.height).toBeGreaterThanOrEqual(44)
    if (i === 0) await snap(page, 'run-commands-phone-pending')
    await card.getByTestId('cu-allow').click()
    await expect(dock.locator(`[data-testid="cu-confirm"][data-request="${id}"]`)).toHaveCount(0)
  }
  // They run, then the results are in the message's line.
  await expect(page.getByTestId('action-dock')).toHaveCount(0, { timeout: 20_000 })
  const ref = page.getByTestId('request-ref').last()
  await ref.getByTestId('request-ref-more').click()
  const rows = ref.getByTestId('run-commands').getByTestId('run-command')
  await expect(rows.nth(2)).toHaveAttribute('data-state', 'done', { timeout: 15_000 })
  await expect(rows.nth(0).getByTestId('run-command-status')).toContainText('Exit 0')
  // A failure does not stop the rest; the second saw the first's file.
  await expect(rows.nth(1).getByTestId('run-command-status')).toContainText('Exit 2')
  await rows.nth(1).getByTestId('run-command-toggle').click()
  await expect(rows.nth(1).getByTestId('run-command-output')).toContainText('one')
  await expect(ref.getByTestId('run-commands-reported')).toBeVisible()
  await snap(page, 'run-commands-phone-done')
})

test('Stop: a running command is stopped, the one queued after it skipped, and the agent hears so', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'cmds')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  await expectTerminal(page, 'ready>')
  await typeInTerminal(page, `cmds [{"command": "echo stop-me-started; sleep 60", "description": "Long build"}, {"command": "echo never > never-after-stop.txt", "description": "Queued after it"}]`)
  await expectTerminal(page, /commands sent msg_/)
  // While they run, the tray keeps them: Stop is there.
  const card = tray(page).getByTestId('run-commands')
  await card.getByTestId('run-commands-allow-all').click()
  const rows = card.getByTestId('run-command')
  await expect(rows.nth(0)).toHaveAttribute('data-state', 'running')
  await expect(rows.nth(1)).toHaveAttribute('data-state', 'allowed')
  await expect(rows.nth(1).getByTestId('run-command-skip')).toBeVisible()
  const stop = rows.nth(0).getByTestId('run-command-stop')
  await expect(stop).toContainText('Stop · skip 1 queued')
  await expect(rows.nth(0).getByTestId('run-command-status')).toContainText(/Running… 0:\d\d/)
  if (SHOTS) {
    await card.scrollIntoViewIfNeeded()
    await snap(page, 'stop-running-light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await snap(page, 'stop-running-dark')
    await page.emulateMedia({ colorScheme: 'light' })
  }
  // Keyboard: focus the button and press Enter.
  await stop.focus()
  await page.keyboard.press('Enter')
  // Stopped: the tray goes; the message's line has how they ended (Details).
  await expect(tray(page)).toHaveCount(0, { timeout: 15_000 })
  const ref = page.getByTestId('request-ref').last()
  await ref.getByTestId('request-ref-more').click()
  const done = ref.getByTestId('run-commands')
  const drows = done.getByTestId('run-command')
  await expect(drows.nth(0)).toHaveAttribute('data-stop', 'stopped', { timeout: 15_000 })
  await expect(drows.nth(0)).toHaveAttribute('data-state', 'done')
  await expect(drows.nth(0).getByTestId('run-command-status')).toContainText('Stopped after')
  await expect(drows.nth(1)).toHaveAttribute('data-stop', 'skipped')
  await expect(drows.nth(1).getByTestId('run-command-status')).toContainText('Skipped')
  await expect(done).toHaveAttribute('data-state', 'Stopped')
  await drows.nth(0).getByTestId('run-command-toggle').click()
  await expect(drows.nth(0).getByTestId('run-command-output')).toContainText('stop-me-started')
  await expect(done.getByTestId('run-commands-reported')).toBeVisible()
  expect(existsSync(join(minbox.dataDir, 'proj', 'never-after-stop.txt'))).toBe(false)
  // (A line the terminal wrapped may break anywhere, even inside a word.)
  const wrapped = (t: string) => t.split('').map((c) => (c === ' ' ? '\\s+' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\n?')).join('')
  await expectTerminal(page, new RegExp('<<< inbox[\\s\\S]*' + wrapped('0 ran, 1 stopped by the person, 1 skipped, 0 denied')))
  if (SHOTS) {
    await done.scrollIntoViewIfNeeded()
    await snap(page, 'stop-stopped-light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await snap(page, 'stop-stopped-dark')
  }
})
