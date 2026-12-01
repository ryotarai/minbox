// The phone's home is the desktop's sidebar at full width (no bottom tabs, no screen of its own): the
// list (Agent / Status / All, the filter, the density), then Agents, Search, Chief, Quick actions and
// Settings; every open request in the Actions dock at its bottom. A row opens its task in its agent's
// page, ‹ comes back.
import { test, expect } from './fixtures'
import { api, asAgent, startAgent } from './v3'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('the home is the sidebar: a task opens from it and ‹ comes back; Agents and Search open from its rows', async ({ page, minbox: m }) => {
  const a = await startAgent(m, 'api')
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the gauge reading', session_id: a.id })
  await page.goto(m.url)
  await expect(page.getByTestId('phone-tabs')).toHaveCount(0)
  const home = page.getByTestId('sidebar')
  await expect(home).toBeVisible()
  for (const id of ['sb-filter', 'nav-agents', 'nav-search', 'nav-chief', 'open-palette', 'open-settings']) await expect(home.getByTestId(id).first()).toBeVisible()
  // Group by lives in the filter menu: no segmented Agent | Status | All switch above the list.
  await expect(home.getByTestId('sb-group')).toHaveCount(0)

  // A task: from the list, in its agent's page; the browser's back to the home.
  const row = home.locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await row.tap()
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', t.id)
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(page.getByTestId('sidebar')).toHaveCount(0)
  await expect(page.getByTestId('back')).toHaveCount(0)
  await page.goBack()
  await expect(row).toBeVisible()

  // Agents, then an agent's stream.
  await home.getByTestId('nav-agents').tap()
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.locator(`[data-testid="agent-row"][data-session="${a.id}"]`).tap()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)

  // Search, from the home.
  await page.goto(m.url + '/#')
  await page.getByTestId('sidebar').getByTestId('nav-search').tap()
  await expect(page.getByTestId('search-input')).toBeVisible()
  await page.getByTestId('search-input').fill('gauge')
  await expect(page.getByTestId('search-task')).toHaveCount(1)
})

test('at 360px: nothing sideways, rows a finger tall; the Actions dock at the bottom answers in one tap', async ({ page, minbox: m }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const a = await startAgent(m, 'api')
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Pick the cache store', session_id: a.id })
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'needs_you', body: 'Which one?', requests: [{ kind: 'question', title: 'Which cache store?', choices: [{ label: 'Redis' }, { label: 'Memcached' }] }] })
  await page.goto(m.url)
  const home = page.getByTestId('sidebar')
  await expect(home.locator(`[data-testid="sb-task"][data-task="${t.id}"]`)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  for (const r of await home.getByTestId('sb-task').all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  // The dock: at the bottom of the screen, under the sidebar.
  const dock = page.getByTestId('action-dock')
  await expect(dock).toHaveAttribute('data-scope', 'all')
  const db = (await dock.boundingBox())!
  expect(Math.round(db.y + db.height)).toBeGreaterThanOrEqual(739)
  expect(db.height).toBeLessThanOrEqual(740 * 0.36)
  const choice = dock.locator('[data-testid="cu-choice"][data-label="Redis"]')
  expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await choice.tap()
  await expect(dock.getByTestId('cu-sent')).toBeVisible()
  await expect.poll(async () => ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).length, { timeout: 15_000 }).toBe(0)
  await expect(page.getByTestId('action-dock')).toHaveCount(0)
})
