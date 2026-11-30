// The icons are Lucide SVGs (components/icons.tsx): the sidebar's entries, the agent's header buttons and
// the Catch up pane's refresh button draw an svg, not a glyph character.
import { expect, test } from './fixtures'
import { startAgent } from './v3'

test('toolbar buttons render Lucide svg icons', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('stream-view')).toBeVisible()
  for (const id of ['nav-agents', 'nav-search', 'open-palette', 'shell-toggle', 'files-toggle', 'cu-refresh']) {
    await expect(page.getByTestId(id).locator('svg.lucide').first(), id).toBeVisible()
  }
  await expect(page.getByTestId('nav-agents')).toHaveText(/^\s*Agents\s*$/)
})
