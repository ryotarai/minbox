import { expect, test } from './fixtures'
import { api, startAgent } from './v3'

// A prompt update (internal/server/promptupdate.go): an agent that outlives a minbox restart into
// another prompt bundle (here: the person's extra instructions changed while it ran) gets one message
// from minbox with the diff. Its stream shows it as a collapsed "minbox event · Prompt updated" row,
// the diff in a monospace block when opened.

test('an agent that outlived a restart into new instructions gets the diff, shown as a collapsed minbox event', async ({ page, minbox: m }) => {
  test.setTimeout(90_000)
  const a = await startAgent(m, 'updated')
  // The bundle changes while the agent runs: nothing is sent yet (only a new minbox process sends it).
  await api(m, 'PUT', '/api/settings', { prompt_extra: 'Always answer in <b>short</b> sentences & lists.' })
  await m.stop() // the terminal host, and the agent in it, keep running
  await m.start()

  await page.goto(`${m.url}/#v=agent&s=${a.id}`)
  const row = page.locator('[data-testid="v3-message"][data-kind="prompt_update"]')
  await expect(row).toHaveCount(1, { timeout: 20_000 })
  await expect(row.getByTestId('minbox-event-label')).toHaveText(/minbox event/i)
  await expect(row.getByTestId('prompt-update')).toContainText('Prompt updated')
  await expect(row).toHaveAttribute('data-author', 'minbox')

  // Collapsed: the diff shows when opened, unescaped, in a monospace block.
  const body = row.getByTestId('prompt-update-body')
  await expect(body).toBeHidden()
  await row.locator('summary').click()
  await expect(body).toBeVisible()
  await expect(body).toContainText('minbox was updated')
  await expect(body).toContainText('## Standing instructions')
  await expect(body).toContainText('+The person adds: Always answer in <b>short</b> sentences & lists.')
  await expect(body).not.toContainText('&lt;')
  expect(await body.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/mono|Menlo/i)

  // Exactly once: another restart with the same bundle sends nothing more.
  await m.stop()
  await m.start()
  await page.goto(`${m.url}/#v=agent&s=${a.id}`)
  await expect(page.locator('[data-testid="v3-message"]').first()).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(2500) // a few heartbeats of the agent
  await expect(row).toHaveCount(1)
})
