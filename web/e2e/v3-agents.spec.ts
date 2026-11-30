// Agents (sessions) in v3, as main had them (restart.spec, v2.spec's session menu, threads-first's
// session list, session-kinds' shells, mod-connection's phone badge): the agent header's actions
// (menu: rename, set as main, restart, stop, archive, delete; Resume), the agents list grouped by
// project with the row menu (the phone's Agents tab: the desktop sidebar has no agent list), the New
// agent dialog (kind, folder, host), plain shells listed.
import { createSession, createShellSession, expect, expectTerminal, terminalText, test, typeInTerminal } from './fixtures'
import { api, openAgent, runAction, startAgent } from './v3'

const PHONE = { width: 390, height: 844 }
const archivedOf = async (m: Parameters<typeof api>[0], name: string) => !!(await api(m, 'GET', '/api/sessions')).find((s: any) => s.name === name)?.archived_at

const row = (page: import('@playwright/test').Page, name: string) => page.getByTestId('agent-row').filter({ has: page.locator('.v-nm', { hasText: name }) })

test('the agent menu restarts a running agent (after a confirm); the new process gets messages', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'cycler')
  await expectTerminal(page, 'ready>')
  await typeInTerminal(page, 'say before')
  await expectTerminal(page, 'sent in')

  // Declining the confirm leaves it as it is.
  page.once('dialog', (d) => void d.dismiss())
  await page.getByTestId('agent-menu').click()
  // The agent's kind, folder and start are at the top of its menu (not in the Tasks pane).
  const info = page.getByTestId('agent-info')
  await expect(info).toContainText('Claude Code')
  await expect(info).toContainText('Folder')
  await expect(info).toContainText('Started')
  await page.getByTestId('menu-restart').click()
  await page.waitForTimeout(800)
  expect(minbox.log).not.toMatch(/spawn session=\S+ resume=true/)

  page.once('dialog', (d) => void d.accept())
  await page.getByTestId('menu-restart').click()
  await expect.poll(() => minbox.log, { timeout: 20_000 }).toMatch(/modconn: spawn session=\S+ resume=true/)
  await expect(page.getByTestId('agent-resume')).toHaveCount(0)
  // A message sent afterwards reaches the new process.
  await expect.poll(() => terminalText(page), { timeout: 20_000 }).toMatch(/ready>/)
  await page.getByTestId('composer-text').fill('Hello again')
  await page.getByTestId('composer-send').click()
  await expectTerminal(page, '<<< inbox')
  await expectTerminal(page, 'Hello again')
})

test('stop ends the agent; Resume in its header starts it again; archive (with Undo) and delete from the menu', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'stopper')
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('agent-state')).toHaveAttribute('data-state', 'idle')
  await page.getByTestId('agent-menu').click()
  await page.getByTestId('menu-stop').click()
  await expect(page.getByTestId('agent-state')).toHaveAttribute('data-state', 'ended', { timeout: 15_000 })
  await page.getByTestId('agent-resume').click()
  await expect(page.getByTestId('agent-state')).not.toHaveAttribute('data-state', 'ended', { timeout: 15_000 })
  await expect(page.getByTestId('agent-resume')).toHaveCount(0)

  // Archive needs it stopped; the toast's Undo undoes it.
  await page.getByTestId('agent-menu').click()
  await expect(page.getByTestId('menu-archive')).toBeDisabled()
  await page.getByTestId('menu-stop').click()
  await expect(page.getByTestId('agent-state')).toHaveAttribute('data-state', 'ended', { timeout: 15_000 })
  await page.getByTestId('agent-menu').click()
  await page.getByTestId('menu-archive').click()
  await expect.poll(() => archivedOf(minbox, 'stopper')).toBe(true)
  await page.getByTestId('nav-agents').click()
  await page.getByTestId('undo').click()
  await expect.poll(() => archivedOf(minbox, 'stopper')).toBe(false)

  // Delete asks first.
  await openAgent(page, 'stopper')
  await page.getByTestId('agent-menu').click()
  await page.getByTestId('menu-delete').click()
  await expect(page.getByRole('dialog')).toContainText('stopper')
})

test('rename from the menu and from the row menu (the Agents tab); no agent is "main"', async ({ page, minbox }) => {
  const one = await startAgent(minbox, 'one')
  const two = await startAgent(minbox, 'two')
  await page.goto(minbox.url + `/#v=agent&s=${two.id}`)

  await page.getByTestId('agent-menu').click()
  await page.getByTestId('menu-rename').click()
  await page.getByTestId('rename-input').fill('second')
  await page.getByTestId('rename-input').press('Enter')
  await expect(page.getByTestId('agent-name')).toContainText('second')

  // The menu has no "Set as main" any more.
  await page.getByTestId('agent-menu').click()
  await expect(page.getByTestId('menu-rename')).toBeVisible()
  await expect(page.getByTestId('menu-set-main')).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect((await api(minbox, 'GET', '/api/sessions')).find((s: any) => s.id === two.id)).not.toHaveProperty('is_main')

  // The rows: the phone's Agents tab (no "main" there either).
  await page.setViewportSize(PHONE)
  await page.goto(minbox.url + '/#v=agents')
  await expect(row(page, 'one')).not.toContainText('main')
  await expect(row(page, 'second')).toHaveCount(1)
  await expect(row(page, 'second')).not.toContainText('main')
  // Right-click (a long press on touch): the same menu at the row.
  await row(page, 'one').click({ button: 'right' })
  await expect(page.getByTestId('session-context-menu')).toBeVisible()
  await page.getByTestId('session-context-menu').getByTestId('menu-rename').click()
  await page.getByTestId('rename-input').fill('uno')
  await page.getByTestId('rename-input').press('Enter')
  await expect.poll(async () => (await api(minbox, 'GET', '/api/sessions')).find((s: any) => s.id === one.id).name).toBe('uno')
})

test('the agents are grouped under their project heading, each with its ＋ (the Agents tab)', async ({ page, minbox }) => {
  await startAgent(minbox, 'api-agent', 'api')
  await startAgent(minbox, 'web-agent', 'web')
  await page.setViewportSize(PHONE)
  await page.goto(minbox.url + '/#v=agents')
  const groups = page.getByTestId('agent-group')
  await expect(groups).toHaveCount(2)
  await expect(page.getByTestId('agent-group-name')).toHaveCount(2)
  await expect(groups.filter({ hasText: 'api-agent' }).getByTestId('agent-group-name')).toHaveText('api')
  await expect(groups.filter({ hasText: 'web-agent' }).getByTestId('agent-group-name')).toHaveText('web')
  // Each project's heading has its ＋: the New agent dialog in that project (the header's ＋ lets one pick).
  await expect(page.getByTestId('sidebar-new')).toHaveCount(0)
  await expect(page.getByTestId('sidebar-new-agent')).toHaveCount(0)
  const plusWeb = groups.filter({ hasText: 'web-agent' }).getByTestId('project-new-agent')
  await expect(plusWeb).toHaveAttribute('aria-label', 'New agent in web')
  // Always shown: visible right after load, with no hover or focus.
  await page.mouse.move(0, 0)
  await expect(page.getByTestId('project-new-agent')).toHaveCount(2)
  for (const plus of await page.getByTestId('project-new-agent').all()) {
    await expect(plus).toBeVisible()
    await expect(plus).toHaveCSS('opacity', '1')
    await expect(plus).toHaveCSS('visibility', 'visible')
  }
  await plusWeb.click()
  const dlg = page.getByRole('dialog', { name: 'New agent' })
  await expect(dlg).toBeVisible()
  await expect(page.getByTestId('new-session-project-name')).toHaveText('web')
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  // Keyboard: Tab reaches the ＋; Enter opens the dialog in that project.
  const plusApi = groups.filter({ hasText: 'api-agent' }).getByTestId('project-new-agent')
  await plusApi.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('new-session-project-name')).toHaveText('api')
  await page.keyboard.press('Escape')
})

test('New agent: the full dialog (folder, name) from the sidebar starts an agent and opens its stream, the terminal hidden', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  // No project and no agent yet: the empty list offers the dialog (a folder).
  await page.getByTestId('first-agent').click()
  const dlg = page.getByRole('dialog', { name: 'New agent' })
  await expect(dlg).toBeVisible()
  await page.getByTestId('new-session-cwd').fill(minbox.dataDir)
  await page.getByTestId('new-session-name').fill('fresh')
  await expect(page.getByTestId('new-session-missing')).toHaveCount(0)
  await page.getByTestId('new-session-start').click()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await expect(page.getByTestId('agent-name')).toContainText('fresh')
  // The terminal is hidden by default; the header's toggle shows it.
  await expect(page.getByTestId('terminal-toggle')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('terminal')).toHaveCount(0)
  await expect(page).not.toHaveURL(/tab=terminal/)
  await expectTerminal(page, 'ready>')
  await expect(page.getByTestId('terminal-toggle')).toHaveAttribute('aria-pressed', 'true')

  // From the New message dialog's New agent… choice too.
  await page.keyboard.press('Escape')
  // ⌘K › New message (no sidebar button any more), out of the terminal.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await runAction(page, 'new message', 'new-message')
  await page.getByTestId('new-choose').click()
  await page.locator('[data-testid="new-agent-option"][data-id^="new:"]').first().click()
  await page.getByTestId('new-agent-options').click()
  await expect(dlg).toBeVisible()
  await expect(page.getByTestId('new-session-project')).toBeVisible()
})

test('a plain shell an older build left is listed under Shells (the Agents tab) and opens on its terminal', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await createShellSession(page, minbox, 'oldshell')
  const size = page.viewportSize()!
  await page.setViewportSize(PHONE)
  await page.goto(minbox.url + '/#v=agents')
  const shells = page.getByTestId('shell-group')
  await expect(shells).toBeVisible()
  await expect(shells.getByTestId('agent-row')).toContainText('oldshell')
  await expect(shells.getByTestId('agent-row')).toContainText('shell')
  // A desktop opens it from ⌘K.
  await page.setViewportSize(size)
  await page.goto(minbox.url)
  await openAgent(page, 'oldshell')
  await expect(page.getByTestId('terminal-session-name')).toHaveText('oldshell')
  await typeInTerminal(page, 'echo from-the-shell')
  await expectTerminal(page, /^from-the-shell$/m)
})

test('the mod connection badge is in the agent header and goes stale', async ({ page, connMinbox: minbox }) => {
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'beater')
  await expectTerminal(page, 'ready>')
  const badge = page.getByTestId('agent-actions').getByTestId('mod-conn')
  await expect(badge).toHaveAttribute('data-state', 'connected')
  await typeInTerminal(page, 'nobeat')
  await expect(badge).toHaveAttribute('data-state', 'stale', { timeout: 15_000 })
  await badge.click()
  await expect(page.getByTestId('mod-conn-details')).toBeVisible()
  await page.keyboard.press('Escape')
  await typeInTerminal(page, 'beat')
  await expect(badge).toHaveAttribute('data-state', 'connected', { timeout: 15_000 })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('the badge and the agent menu are in the stream header; the Agents tab has a ＋ per project', async ({ page, connMinbox: minbox }) => {
    const a = await startAgent(minbox, 'pocketbeat')
    await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
    const badge = page.getByTestId('agent-actions').getByTestId('mod-conn')
    await expect(badge).toHaveAttribute('data-state', 'connected')
    await expect(badge).toBeInViewport()
    await page.getByTestId('agent-menu').tap()
    await expect(page.getByTestId('menu-restart')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByTestId('tab-agents').tap()
    // No header buttons for a new agent or message: a project's ＋ (always shown on touch) starts an agent;
    // a message is written in the agent's own stream.
    await expect(page.getByTestId('agents-new-agent')).toHaveCount(0)
    await expect(page.getByTestId('agents-view').getByRole('button', { name: /Message/ })).toHaveCount(0)
    const plus = page.getByTestId('agents-view').getByTestId('project-new-agent')
    await expect(plus).toHaveCount(1)
    await expect(plus).toHaveCSS('opacity', '1')
    await plus.tap()
    await expect(page.getByRole('dialog', { name: 'New agent' })).toBeVisible()
    await expect(page.getByTestId('new-session-project-name')).toHaveText('proj')
  })
})
