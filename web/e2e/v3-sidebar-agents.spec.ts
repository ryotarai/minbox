// The desktop sidebar's list is its own (SidebarTree, v3-sidebar-tree.spec.ts: agents with their tasks, no
// projects); its main group at the bottom is New message, Agents, Search (web/src/v3/AgentNav.tsx; no Inbox
// or Chief row).
// Agents opens the Agents screen (#v=agents: every agent under its project, a filter that makes it a
// switcher) and is marked while it shows; a row opens the agent's page. A new agent starts from ⌘K ›
// New agent or the screen's ＋. The Tasks item (All agents) is gone: tasks are the sidebar list's.
import { expect, test } from './fixtures'
import { api, runAction, startAgent } from './v3'

test('desktop: no project list in the sidebar; Agents opens the Agents screen and is marked; a row opens the agent; New agent from ⌘K', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const b = await startAgent(minbox, 'web')
  await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the gauge reading', session_id: a.id })
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url)
  const sb = page.getByTestId('sidebar')
  await expect(sb.getByTestId('nav-agents')).toBeVisible()
  await expect(sb.getByTestId('nav-inbox')).toHaveCount(0)

  // No Agents screen rows or project headings, no ＋ for agents or projects, no Tasks (the sidebar's own
  // list has the agents: SidebarTree).
  await expect(sb.getByTestId('agent-row')).toHaveCount(0)
  await expect(sb.getByTestId('agent-group')).toHaveCount(0)
  await expect(sb.getByTestId('project-new-agent')).toHaveCount(0)
  await expect(sb.getByTestId('nav-tasks')).toHaveCount(0)
  await expect(sb).not.toContainText('proj')

  // The main group, in order: Agents, Search (no New message, no Inbox, no Chief); the icons on one line.
  const ids = await sb.locator('.v-sb-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(ids.slice(0, 2)).toEqual(['nav-agents', 'nav-search'])
  expect(ids).not.toContain('new-message')
  expect(ids).not.toContain('nav-chief')
  const agents = sb.getByTestId('nav-agents')
  await expect(agents).toHaveText('Agents')
  const ix = (await sb.getByTestId('nav-search').locator('svg').first().boundingBox())!.x
  expect(Math.abs((await agents.locator('svg').first().boundingBox())!.x - ix)).toBeLessThanOrEqual(1)
  await expect(agents).not.toHaveClass(/\bsel\b/)

  // Agents: every agent under its project, marked.
  await agents.click()
  await expect(page).toHaveURL(/#v=agents$/)
  await expect(agents).toHaveClass(/\bsel\b/)
  await expect(agents).toHaveAttribute('aria-current', 'true')
  await expect(sb.getByTestId('nav-search')).not.toHaveClass(/\bsel\b/)
  const view = page.locator('.v-main').getByTestId('agents-view')
  await expect(view.getByTestId('agent-row')).toHaveCount(2)
  await expect(view.getByTestId('agent-group-name').first()).toHaveText('proj')
  if (process.env.SIDEBAR_AGENTS_SHOT) {
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await page.screenshot({ path: process.env.SIDEBAR_AGENTS_SHOT })
    await page.evaluate(() => delete document.documentElement.dataset.theme)
  }

  // A row: the agent's page; nothing in the sidebar is marked there (it is no row there).
  await view.locator(`[data-testid="agent-row"][data-session="${b.id}"]`).click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', b.id)
  await expect(sb.locator('.v-sb-item.sel')).toHaveCount(0)
  // Back to Agents from there.
  await agents.click()
  await expect(page).toHaveURL(/#v=agents$/)
  await expect(agents).toHaveClass(/\bsel\b/)

  // A new agent: ⌘K › New agent (the dialog with its project picker).
  await runAction(page, 'new agent', 'new-agent')
  const dlg = page.getByRole('dialog', { name: 'New agent' })
  await expect(dlg).toBeVisible()
  await expect(page.getByTestId('new-session-project-name')).toHaveText('proj')
  await page.getByTestId('new-session-name').fill('fresh')
  await page.getByTestId('new-session-start').click()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await expect(page.getByTestId('agent-name')).toContainText('fresh')
  await expect.poll(async () => (await api(minbox, 'GET', '/api/sessions')).some((s: any) => s.name === 'fresh')).toBe(true)
  // It is on the Agents screen too.
  await agents.click()
  await expect(view.getByTestId('agent-row')).toHaveCount(3)
})

test('desktop with nothing yet: the Agents screen offers the first agent (and the introduction), the sidebar no agent list', async ({ page, minbox }) => {
  // (An old #v=search link: the home address, the Agents screen here, with the Search dialog over it; Esc
  // closes it. The home address offers the first agent on the Agents screen; the sidebar does not repeat it.)
  await page.goto(minbox.url + '/#v=search')
  await expect(page.getByTestId('search-dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('search-dialog')).toHaveCount(0)
  const sb = page.getByTestId('sidebar')
  const main = page.locator('.v-main')
  await expect(main.getByTestId('first-agent')).toBeVisible()
  await expect(main.getByTestId('no-agents-introduction')).toBeVisible()
  await expect(sb.getByTestId('first-agent')).toHaveCount(0)
  await expect(sb).not.toContainText('AGENTS')
  await main.getByTestId('first-agent').click()
  await expect(page.getByRole('dialog', { name: 'New agent' })).toBeVisible()
})

test('⌘K ! a project on a desktop: its row in Settings › Projects, flashed', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api', 'api')
  await startAgent(minbox, 'docs', 'docs')
  await page.goto(minbox.url)
  await expect(page.getByTestId('sidebar')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('!api')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/[#&]v=settings(&|$)/)
  await expect(page).toHaveURL(/[#&]ss=projects(&|$)/)
  const row = page.locator(`[data-testid="settings-project"][data-project="${a.project_id}"]`)
  await expect(row).toBeVisible()
  await expect(row).toHaveClass(/v-flash/)
  await expect(page.getByTestId('settings-project')).toHaveCount(2)
})
