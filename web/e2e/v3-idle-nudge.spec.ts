import { expect, test } from './fixtures'
import { startAgent } from './v3'

// An agent that stays quiet while one of its tasks is working gets a nudge from minbox
// (internal/server/idlenudge.go; 3 s here, 30 min by default): the stream shows it as a small line.

test('an agent quiet with a working task is nudged, and the stream shows it', async ({ page, idleMinbox: m }) => {
  const a = await startAgent(m, 'quiet')
  const r = await fetch(m.url + '/api/v3/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Import the data', session_id: a.id }),
  })
  expect(r.status).toBe(201)
  const task = await r.json()
  expect(task.status).toBe('working')
  await page.goto(`${m.url}/#v=agent&s=${a.id}`)
  const nudge = page.locator('[data-testid="v3-message"][data-kind="idle_nudge"]').first()
  await expect(nudge).toBeVisible({ timeout: 20_000 })
  await expect(nudge).toContainText('No activity: minbox nudged quiet')
  await expect(nudge.locator('.v-bd')).toHaveAttribute('title', new RegExp(`no activity from you for \\d+ seconds? while task ${task.id} "Import the data" is working`))
})
