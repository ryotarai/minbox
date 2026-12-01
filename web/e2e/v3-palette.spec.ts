// ⌘K quick actions in v3 (main's palette.spec, new-thread-palette.spec and restart.spec's palette
// part): one list of actions, agents, tasks and projects, narrowed as you type; > @ # ! filter;
// Recent; arrows / Ctrl+N/P; Esc; ⌘K from a terminal and a text box; actions act.
import type { Page } from '@playwright/test'
import { createSession, expect, expectTerminal, terminalText, test, typeInTerminal } from './fixtures'
import { agentReply, say, startAgent, taskNamed } from './v3'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const items = (page: Page) => page.getByTestId('palette-item')

async function openPalette(page: Page) {
  // Let deferred focus moves land first (the composer's after ⌘K › Set a goal is a requestAnimationFrame,
  // a terminal's a setTimeout): Playwright presses ⌘K within a frame, and a late one would take the
  // focus from the palette's input.
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))))
  await page.keyboard.press(`${MOD}+k`)
  await expect(page.getByTestId('palette')).toBeVisible()
  await expect(page.getByTestId('palette-input')).toBeFocused()
}

/** Two agents; alpha has a task "Fix the gauge reading", beta one "日本語のページを直して". */
async function setup(page: Page, m: Parameters<typeof startAgent>[0]) {
  const alpha = await startAgent(m, 'alpha')
  const beta = await startAgent(m, 'beta', 'proj2')
  await say(m, alpha, 'please fix the gauge reading')
  await taskNamed(m, 'Fix the gauge reading')
  await say(m, beta, '日本語のページを直して')
  await taskNamed(m, '日本語のページを直して')
  await agentReply(m, beta, /created a task/)
  await page.goto(m.url)
  await expect(page.getByTestId('stream-view').or(page.getByTestId('sidebar')).first()).toBeVisible()
  return { alpha, beta }
}

test('type to find an agent; Enter opens its stream; ⌘K again closes', async ({ page, minbox }) => {
  const { alpha } = await setup(page, minbox)
  await openPalette(page)
  await page.getByTestId('palette-input').fill('alp')
  await expect(items(page).first()).toHaveAttribute('data-kind', 'agent')
  await expect(items(page).first()).toContainText('alpha')
  await expect(items(page).first().locator('mark')).toHaveText('alp')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('palette')).toHaveCount(0)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', alpha.id)

  await openPalette(page)
  await page.keyboard.press(`${MOD}+k`)
  await expect(page.getByTestId('palette')).toHaveCount(0)
})

test('a task is found by its title (Japanese too) or its agent, and opens', async ({ page, minbox }) => {
  await setup(page, minbox)
  await openPalette(page)
  await page.getByTestId('palette-input').fill('gauge')
  const row = items(page).first()
  await expect(row).toHaveAttribute('data-kind', 'task')
  await expect(row).toContainText('Fix the gauge reading')
  await expect(row).toContainText('alpha')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')

  // Japanese, across projects; the agent's name finds its tasks too.
  await openPalette(page)
  await page.getByTestId('palette-input').fill('#日本語')
  await expect(items(page).first()).toContainText('日本語のページを直して')
  await page.getByTestId('palette-input').fill('beta ページ')
  await expect(items(page).first()).toContainText('日本語のページを直して')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('task-title')).toHaveText('日本語のページを直して')
})

test('> shows only actions; New agent opens the dialog; # @ ! filter tasks, agents and projects', async ({ page, minbox }) => {
  await setup(page, minbox)
  await openPalette(page)
  await page.getByTestId('palette-input').fill('>')
  await expect(items(page).first()).toHaveAttribute('data-kind', 'action')
  expect(await items(page).evaluateAll((els) => els.every((e) => e.getAttribute('data-kind') === 'action'))).toBe(true)
  await page.getByTestId('palette-input').fill('>new agent')
  await expect(items(page).first()).toHaveAttribute('data-id', 'new-agent')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'New agent' })).toBeVisible()
  await expect(page.getByTestId('new-session-start')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'New agent' })).toHaveCount(0)

  await openPalette(page)
  await page.getByTestId('palette-input').fill('>set a goal')
  await expect(items(page).first()).toHaveAttribute('data-id', 'new-goal')
  await page.keyboard.press('Enter')
  // Set a goal starts "/goal " in the reply box on screen (v3-goal-command has the rest).
  const composer = page.getByTestId('composer').getByTestId('composer-text')
  await expect(composer).toHaveValue('/goal ')
  await composer.fill('')

  await openPalette(page)
  await page.getByTestId('palette-input').fill('#')
  await expect(items(page)).toHaveCount(2)
  expect(await items(page).evaluateAll((els) => els.every((e) => e.getAttribute('data-kind') === 'task'))).toBe(true)
  await page.getByTestId('palette-input').fill('@')
  await expect(items(page)).toHaveCount(2)
  expect(await items(page).evaluateAll((els) => els.every((e) => e.getAttribute('data-kind') === 'agent'))).toBe(true)
  await page.getByTestId('palette-input').fill('!')
  await expect(items(page)).toHaveCount(2)
  expect(await items(page).evaluateAll((els) => els.every((e) => e.getAttribute('data-kind') === 'project'))).toBe(true)
  await expect(page.getByTestId('palette-hint')).toBeVisible()
  // ! picks a project: on a desktop its row in Settings › Projects (the sidebar has no agent list) flashes
  // (the phone's Agents tab: its heading, see v3-project-headings).
  await page.getByTestId('palette-input').fill('!proj2')
  await page.keyboard.press('Enter')
  const g = page.getByTestId('settings-project').filter({ hasText: 'proj2' })
  await expect(g).toHaveClass(/v-flash/)
  await expect(page.getByTestId('settings-project')).toHaveCount(2)
})

test('arrows and Ctrl+N/P move, Enter on no result does nothing, Esc closes without reaching the terminal', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'esc')
  await expectTerminal(page, 'ready>')
  await typeInTerminal(page, 'say first')
  await expectTerminal(page, 'sent in')
  await page.getByTestId('terminal').click()
  await page.keyboard.type('say kept')

  await openPalette(page)
  const sel = () => page.locator('[data-testid="palette-item"][data-selected="true"]')
  await page.getByTestId('palette-input').fill('>')
  const first = (await sel().getAttribute('data-id'))!
  await page.keyboard.press('ArrowDown')
  const second = await sel().getAttribute('data-id')
  expect(second).not.toBe(first)
  await page.keyboard.press('Control+n')
  const third = await sel().getAttribute('data-id')
  expect(third).not.toBe(second)
  await page.keyboard.press('Control+p')
  await expect(sel()).toHaveAttribute('data-id', second!)
  await page.keyboard.press('ArrowUp')
  await expect(sel()).toHaveAttribute('data-id', first)

  await page.getByTestId('palette-input').fill('zzzqqqxxx')
  await expect(items(page)).toHaveCount(0)
  await expect(page.getByTestId('palette-empty')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('palette')).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('palette')).toHaveCount(0)
  // The Esc stayed here: the agent's stream is still open and the typed line is intact.
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await page.getByTestId('terminal').click()
  await page.keyboard.press('Enter')
  await expectTerminal(page, /say kept[\s\S]*sent in[\s\S]*$/)
  expect(await terminalText(page)).not.toContain('^[')
})

test('with an empty query, what was opened last comes first as Recent', async ({ page, minbox }) => {
  await setup(page, minbox)
  await openPalette(page)
  await expect(page.getByText('Recent', { exact: true })).toHaveCount(0)
  await page.getByTestId('palette-input').fill('#gauge')
  await expect(items(page).first()).toContainText('Fix the gauge reading')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')

  await openPalette(page)
  await expect(page.getByText('Recent', { exact: true })).toBeVisible()
  await expect(items(page).first()).toHaveAttribute('data-kind', 'task')
  await expect(items(page).first()).toContainText('Fix the gauge reading')
  const kinds = await items(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-kind')))
  expect(kinds.indexOf('action')).toBe(1)
  expect(kinds.lastIndexOf('agent')).toBeGreaterThan(kinds.lastIndexOf('action'))
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('minbox:v3-recent') ?? '[]'))).toHaveLength(1)
})

test('⌘K works from inside the focused terminal and a text box; actions act (shortcuts, settings, shell, files, inbox)', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'alpha')
  await expectTerminal(page, 'ready>')
  await page.getByTestId('terminal').click()
  await openPalette(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('palette')).toHaveCount(0)

  await page.getByTestId('composer-text').click()
  await openPalette(page)
  await page.getByTestId('palette-input').fill('>shortcuts')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('help-dialog')).toBeVisible()
  await expect(page.getByTestId('help-dialog')).toContainText('Quick actions')
  await page.keyboard.press('Escape')

  await openPalette(page)
  await page.getByTestId('palette-input').fill('>show shell')
  await expect(items(page).first()).toHaveAttribute('data-id', 'shell-pane')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('shell-pane')).toBeVisible()
  await expect.poll(() => terminalText(page, 'shell'), { timeout: 15_000 }).not.toBe('')
  await page.waitForTimeout(300)

  // From inside the shell too.
  await openPalette(page)
  await page.getByTestId('palette-input').fill('>show files')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('files-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('shell-pane')).toBeVisible() // beside it, not replaced

  await openPalette(page)
  await page.getByTestId('palette-input').fill('>open agents')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('agents-view')).toBeVisible()

  await openPalette(page)
  await page.getByTestId('palette-input').fill('>settings')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/v=settings/)
  // ⌘K on Settings too.
  await openPalette(page)
  await page.getByTestId('palette-input').fill('@alpha')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('stream-view')).toBeVisible()
})

test('the palette restarts the current running agent; the new process gets messages', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  await createSession(page, minbox.dataDir, 'palette-cycler')
  await expectTerminal(page, 'ready>')
  await openPalette(page)
  await page.getByTestId('palette-input').fill('>restart current')
  await expect(items(page).first()).toContainText('Restart current agent')
  await page.getByTestId('palette-input').press('Enter')
  // A new process (the restart resumes the conversation when there is one).
  await expect.poll(() => minbox.log, { timeout: 20_000 }).toMatch(/modconn: spawn session=\S+ resume=true/)
  await expect.poll(() => minbox.log, { timeout: 20_000 }).toMatch(/modconn: spawn session=\S+ resume=true[\s\S]*heartbeat-first/)
  await expect(page.getByTestId('agent-resume')).toHaveCount(0)
  await page.getByTestId('composer-text').fill('After palette restart')
  await page.getByTestId('composer-text').press('ControlOrMeta+Enter')
  await expectTerminal(page, 'After palette restart')
})

test('a click on a row runs it', async ({ page, minbox }) => {
  const { alpha } = await setup(page, minbox)
  await openPalette(page)
  await page.getByTestId('palette-input').fill('@alpha')
  await items(page).first().click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', alpha.id)
})

test('sidebar: Quick actions sits at the foot, directly above Settings, icons on one line; its hint is the bound key', async ({ page, minbox }) => {
  await startAgent(minbox, 'alpha')
  await page.addInitScript(() => localStorage.setItem('minbox:shortcuts', JSON.stringify({ palette: { code: 'KeyJ', alt: true } })))
  await page.goto(minbox.url)
  await expect(page.getByTestId('stream-view')).toBeVisible()
  const sidebar = page.getByTestId('sidebar')
  const qa = sidebar.getByTestId('open-palette')
  const settings = sidebar.getByTestId('open-settings')
  // In the foot, after the main group (Agents, Search; no Inbox or Chief row), before Settings (DOM order).
  await expect(sidebar.getByTestId('sidebar-foot').getByTestId('open-palette')).toHaveCount(1)
  const order = await sidebar.evaluate((el) =>
    [...el.querySelectorAll('[data-testid="nav-agents"], [data-testid="nav-search"], [data-testid="nav-chief"], [data-testid="open-palette"], [data-testid="open-settings"]')].map((e) => e.getAttribute('data-testid')),
  )
  expect(order).toEqual(['nav-agents', 'nav-search', 'open-palette', 'open-settings'])
  // Directly above Settings, at the bottom of the sidebar; its icon on Agents' and Settings' vertical line.
  const q = (await qa.boundingBox())!
  const s = (await settings.boundingBox())!
  const sb = (await sidebar.boundingBox())!
  expect(q.y + q.height).toBeLessThanOrEqual(s.y + 1)
  expect(s.y - (q.y + q.height)).toBeLessThan(4)
  expect(s.y + s.height).toBeGreaterThan(sb.y + sb.height - 60)
  const iconX = async (id: string) => (await sidebar.getByTestId(id).locator('svg').first().boundingBox())!.x
  expect(Math.abs((await iconX('open-palette')) - (await iconX('nav-agents')))).toBeLessThan(1)
  expect(Math.abs((await iconX('open-palette')) - (await iconX('open-settings')))).toBeLessThan(1)
  // The hint shows the key as bound now (⌥J / Alt+J), not the default ⌘K.
  await expect(qa.locator('.v-kbd')).toHaveText(process.platform === 'darwin' ? '⌥J' : 'Alt+J')
  await qa.click()
  await expect(page.getByTestId('palette')).toBeVisible()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('the home’s Quick actions opens a full-width sheet; a task opens from it', async ({ page, minbox }) => {
    await setup(page, minbox)
    await page.goto(minbox.url + '/#')
    await page.getByTestId('sidebar').getByTestId('open-palette').tap()
    const dialog = page.getByRole('dialog', { name: 'Quick actions' })
    await expect(dialog).toBeVisible()
    const box = (await dialog.boundingBox())!
    expect(box.width).toBeGreaterThan(390 - 40)
    await page.getByTestId('palette-input').fill('#gauge')
    await expect(items(page).first()).toContainText('Fix the gauge reading')
    await page.getByTestId('palette-input').press('Enter')
    await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  })
})
