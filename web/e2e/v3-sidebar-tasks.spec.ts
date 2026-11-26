// The desktop sidebar has no agent list: its main group is Inbox, Tasks, Search, Chief (web/src/v3/AgentNav.tsx).
// Tasks opens every agent's tasks (#v=alltasks, what "All agents" at the top of the agent list was) and is
// marked while it shows. An agent opens from its task there (the picked task's header names its agent, a
// link to its page); a new agent starts from ⌘K › New agent. SIDEBAR_TASKS_SHOT=<file.png>: a dark-theme
// screenshot with Tasks active.
import { expect, test } from './fixtures'
import { api, runAction, startAgent } from './v3'

test('desktop: no AGENTS section; Tasks opens every agent’s tasks and is marked; an agent opens from a task; New agent from ⌘K', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const b = await startAgent(minbox, 'web')
  const fix = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the gauge reading', session_id: a.id })
  const restyle = await api(minbox, 'POST', '/api/v3/tasks', { project_id: b.project_id, title: 'Restyle the login page', session_id: b.id })
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url)
  const sb = page.getByTestId('sidebar')
  await expect(sb.getByTestId('nav-inbox')).toBeVisible()

  // No agent list, no AGENTS heading, no ＋ for agents or projects.
  await expect(sb).not.toContainText('AGENTS')
  await expect(sb.getByTestId('agents')).toHaveCount(0)
  await expect(sb.getByTestId('agent-row')).toHaveCount(0)
  await expect(sb.getByTestId('all-agents-row')).toHaveCount(0)
  await expect(sb.getByTestId('agent-group')).toHaveCount(0)
  await expect(sb.getByTestId('sidebar-new-agent')).toHaveCount(0)
  await expect(sb.getByTestId('project-new-agent')).toHaveCount(0)
  await expect(sb).not.toContainText('api')

  // The main group, in order: Inbox, Tasks, Search, Chief; the icons on one line.
  const ids = await sb.locator('.v-sb-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(ids.slice(0, 4)).toEqual(['nav-inbox', 'nav-tasks', 'nav-search', 'nav-chief'])
  const tasks = sb.getByTestId('nav-tasks')
  await expect(tasks).toHaveText('Tasks')
  const ix = (await sb.getByTestId('nav-inbox').locator('svg').first().boundingBox())!.x
  expect(Math.abs((await tasks.locator('svg').first().boundingBox())!.x - ix)).toBeLessThanOrEqual(1)
  await expect(tasks).not.toHaveClass(/\bsel\b/)

  // Tasks: All agents, as before (every agent's tasks in the Tasks pane, "Select a task"), marked.
  await tasks.click()
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(tasks).toHaveClass(/\bsel\b/)
  await expect(tasks).toHaveAttribute('aria-current', 'true')
  await expect(sb.getByTestId('nav-inbox')).not.toHaveClass(/\bsel\b/)
  const view = page.locator('.v-main').getByTestId('all-agents-view')
  await expect(view.getByTestId('all-agents-title')).toHaveText('All agents')
  await expect(view.getByTestId('all-agents-empty')).toContainText('Select a task')
  const list = page.getByTestId('tasks-pane').getByTestId('agent-tasks')
  const rowOf = (id: string) => list.locator(`[data-testid="agent-task"][data-task="${id}"]`)
  await expect(list.locator('.v-sec').first()).toContainText('OPEN TASKS 2')
  await expect(rowOf(fix.id).getByTestId('task-agent-badge')).toHaveText('api')
  await expect(rowOf(restyle.id).getByTestId('task-agent-badge')).toHaveText('web')
  if (process.env.SIDEBAR_TASKS_SHOT) {
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await page.mouse.move(700, 500)
    await page.screenshot({ path: process.env.SIDEBAR_TASKS_SHOT })
    await page.evaluate(() => delete document.documentElement.dataset.theme)
  }

  // A task: still Tasks (marked); its header names its agent, which opens the agent's page.
  await rowOf(restyle.id).click()
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${restyle.id}$`))
  await expect(tasks).toHaveClass(/\bsel\b/)
  await view.getByTestId('agent-open-stream').click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', b.id)
  // An agent's page: nothing in the sidebar is marked (it is no row there).
  await expect(sb.locator('.v-sb-item.sel')).toHaveCount(0)
  // Back to Tasks from there.
  await tasks.click()
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(tasks).toHaveClass(/\bsel\b/)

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
  // It is in the palette's agents, and among Tasks' agents' count.
  await tasks.click()
  await expect(view).toContainText('3 agents')
})

test('desktop with nothing yet: the sidebar offers the first agent (and the introduction), still with no agent list', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  const sb = page.getByTestId('sidebar')
  await expect(sb.getByTestId('first-agent')).toBeVisible()
  await expect(sb.getByTestId('no-agents-introduction')).toBeVisible()
  await expect(sb).not.toContainText('AGENTS')
  await sb.getByTestId('first-agent').click()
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
  await expect(page).toHaveURL(/#v=settings.*ss=projects|#.*ss=projects.*v=settings/)
  const row = page.locator(`[data-testid="settings-project"][data-project="${a.project_id}"]`)
  await expect(row).toBeVisible()
  await expect(row).toHaveClass(/v-flash/)
  await expect(page.getByTestId('settings-project')).toHaveCount(2)
})
