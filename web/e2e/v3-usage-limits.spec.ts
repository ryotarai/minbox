import { createSession, expect, expectTerminal, test, typeInTerminal } from './fixtures'

// The Claude usage limits beside a Claude agent's kind in its header (UsageLimits.tsx): nothing before
// a report; what is left of the 5-hour and weekly windows once an agent reports (here the fake claude's
// `usage` line, as the mod forwards Claude Code's session.measure); dimmed with its age once older
// than 30 minutes. Fake figures only.

const SHOTS = process.env.USAGE_SHOTS // a folder: screenshots of the header, light and dark

test('usage limits: hidden without a report, shown with the reset times, marked stale when old', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1400, height: 800 })
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'usage-agent')
  await expectTerminal(page, 'ready>')
  const head = page.getByTestId('stream-view').locator('.v-head')
  const usage = head.getByTestId('usage-limits')
  await expect(usage).toHaveCount(0)

  await typeInTerminal(page, 'usage 62 18')
  // Beside the terminal the header has no room for it: it waits, then shows once the terminal is closed.
  await expect(usage).toHaveCount(1)
  await expect(usage).toBeHidden()
  const hideTerminal = () => page.getByTestId('terminal-toggle').click()
  await hideTerminal()
  await expect(usage).toBeVisible()
  await expect(usage).toHaveAttribute('data-stale', 'false')
  await expect(usage.getByTestId('usage-five_hour')).toHaveAttribute('data-left', '38')
  await expect(usage.getByTestId('usage-seven_day')).toHaveAttribute('data-left', '82')
  await expect(usage).toContainText('5h')
  await expect(usage).toContainText('38%')
  await expect(usage).toContainText('82%')
  await expect(usage).toHaveAttribute('title', /5-hour limit: 38% left \(62% used\) — resets .* \(in 2 h 1\d min\)/)
  await expect(usage).toHaveAttribute('title', /Weekly limit: 82% left \(18% used\) — resets /)
  await expect(usage).toHaveAttribute('title', /reported by usage-agent/)
  // The same over the API.
  const api = await (await fetch(minbox.url + '/api/v3/usage')).json()
  expect(api.usage.windows.map((w: { kind: string }) => w.kind)).toEqual(['five_hour', 'seven_day'])

  // A window nearly used up is marked.
  await typeInTerminal(page, 'usage 97 40')
  await hideTerminal()
  await expect(usage.getByTestId('usage-five_hour')).toHaveAttribute('data-left', '3')
  await expect(usage.getByTestId('usage-five_hour')).toHaveClass(/crit/)
  const shots = async (name: string) => {
    if (!SHOTS) return
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
      await head.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
    }
  }
  await shots('usage-header')

  // 31 minutes on with no new report: stale, with its age.
  await page.clock.setSystemTime(Date.now() + 31 * 60_000)
  await page.evaluate(() => window.dispatchEvent(new Event('minbox:usage')))
  await expect(usage).toHaveAttribute('data-stale', 'true')
  await expect(usage).toContainText('31m ago')
  await expect(usage).toHaveAttribute('title', /may be out of date/)
  await shots('usage-header-stale')
})

test('usage limits: not shown on a non-Claude agent', async ({ page, allAgentsMinbox: minbox }) => {
  await page.setViewportSize({ width: 1400, height: 800 })
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'claude-one')
  await expectTerminal(page, 'ready>')
  await typeInTerminal(page, 'usage 10 5')
  await expect(page.getByTestId('stream-view').getByTestId('usage-limits')).toHaveCount(1)
  await createSession(page, minbox.dataDir, 'pi-one', 'pi')
  await expect(page.getByTestId('stream-view').getByTestId('agent-name')).toHaveText('pi-one')
  await page.getByTestId('terminal-toggle').click()
  await expect(page.getByTestId('stream-view').getByTestId('usage-limits')).toHaveCount(0)
})
