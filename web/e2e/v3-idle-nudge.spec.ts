import { expect, expectTerminal, test, typeInTerminal } from './fixtures'
import { startAgent } from './v3'

// An agent that stays quiet while one of its tasks is working gets a nudge from minbox
// (internal/server/idlenudge.go; 3 s here, 30 min by default): the stream shows it as a small line.
// After 3 nudges with nothing coming of them, minbox stops and shows the stuck banner (unresponsive);
// an agent in a turn with no activity for the same period shows it too (silent).

async function makeTask(url: string, sessionId: string, title: string) {
  const r = await fetch(url + '/api/v3/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, session_id: sessionId }),
  })
  expect(r.status).toBe(201)
  return r.json()
}

test('an agent quiet with a working task is nudged, and the stream shows it', async ({ page, idleMinbox: m }) => {
  const a = await startAgent(m, 'quiet')
  const task = await makeTask(m.url, a.id, 'Import the data')
  expect(task.status).toBe('working')
  await page.goto(`${m.url}/#v=agent&s=${a.id}`)
  const nudge = page.locator('[data-testid="v3-message"][data-kind="idle_nudge"]').first()
  await expect(nudge).toBeVisible({ timeout: 20_000 })
  await expect(nudge).toContainText('No activity: minbox nudged quiet')
  await expect(nudge.locator('.v-bd')).toHaveAttribute('title', new RegExp(`no activity from you for \\d+ seconds? while task ${task.id} "Import the data" is working`))
})

test('an agent that does nothing after 3 nudges: the banner says so, with Open terminal', async ({ page, idleMinbox: m }) => {
  const a = await startAgent(m, 'mute')
  await page.goto(`${m.url}/#v=agent&s=${a.id}`)
  // The fake stops answering: each nudge is taken, and nothing comes of it.
  await typeInTerminal(page, 'agent off')
  await expectTerminal(page, 'agent off')
  await makeTask(m.url, a.id, 'Wait for the subagents')
  const banner = page.getByTestId('stuck-agent-banner')
  await expect(banner).toHaveAttribute('data-kind', 'unresponsive', { timeout: 40_000 })
  await expect(banner).toContainText("This agent hasn't moved after 3 nudges (9 s). Check its terminal.")
  await expect(banner.getByTestId('stuck-agent-open-terminal')).toBeVisible()
  await expect(page.locator('[data-testid="v3-message"][data-kind="idle_nudge"]')).toHaveCount(3)
})

test('an agent in a turn with no activity: the banner says a tool may be hung; it clears when the turn ends', async ({ page, idleMinbox: m }) => {
  const a = await startAgent(m, 'busy')
  await page.goto(`${m.url}/#v=agent&s=${a.id}`)
  await typeInTerminal(page, 'work')
  const banner = page.getByTestId('stuck-agent-banner')
  await expect(banner).toHaveAttribute('data-kind', 'silent', { timeout: 20_000 })
  await expect(banner).toContainText('This agent has been in a turn for 3 s with no activity. A tool may be hung: check its terminal.')
  await expect(banner.getByTestId('stuck-agent-open-terminal')).toBeVisible()
  await typeInTerminal(page, 'idle')
  await expect(banner).toHaveCount(0, { timeout: 15_000 })
})
