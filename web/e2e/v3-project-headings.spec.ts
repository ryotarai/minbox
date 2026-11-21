// No project list: the agent list is the navigation and projects are its headings (web/src/v3/AgentNav.tsx).
// Each heading folds (kept in this browser), has ＋ (New agent in it) and … (the project menu), and drags to
// reorder (kept on the server). Every live project is a heading, one with no agents too. The Board and
// Search have their own project chips; ⇧N picks a project in the dialog. Phone: ⋯ on the Agents tab.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { FAKE_USER_TOKEN } from './fake-slack-user'
import { api, runAction, startAgent } from './v3'

const SHOTS = process.env.PROJECT_LIST_SHOTS // a folder: screenshots for review

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) })
  }
}

const heading = (page: Page, projectId: string) => page.locator(`[data-testid="agent-group-head"][data-project="${projectId}"]`)
const group = (page: Page, projectId: string) => page.locator(`[data-testid="agent-group"][data-project="${projectId}"]`)
const headingNames = (page: Page) => page.getByTestId('agent-groups').getByTestId('agent-group-name').allTextContents()

/** No indent (it costs width): a heading's chevron, its agents' dots and the top-level items' icons are on
 *  one vertical line; a thin line above each project after the first tells the sections apart. */
async function expectFlush(page: Page, projectId: string, topLevel: ReturnType<Page['locator']>[]) {
  const chev = (await heading(page, projectId).locator('.v-pg-chev').boundingBox())!
  const rowDot = (await group(page, projectId).getByTestId('agent-row').first().locator('.v-dot').boundingBox())!
  expect(Math.abs(rowDot.x - chev.x), 'an agent row is indented against its heading').toBeLessThanOrEqual(2)
  for (const t of topLevel) {
    const b = (await t.boundingBox())!
    expect(Math.abs(chev.x - b.x), 'the heading is not flush with the top-level items').toBeLessThanOrEqual(2)
    expect(Math.abs(rowDot.x - b.x), 'an agent row is not flush with the top-level items').toBeLessThanOrEqual(2)
  }
}

/** A divider above every project group but the first. */
async function expectDividers(page: Page) {
  const widths = await page.getByTestId('agent-group').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).borderTopWidth)))
  expect(widths.length).toBeGreaterThanOrEqual(2)
  expect(widths[0], 'no line right under AGENTS').toBe(0)
  for (const w of widths.slice(1)) expect(w, 'consecutive projects are not separated').toBeGreaterThan(0)
}

async function emptyProject(m: Minbox, dir: string): Promise<{ id: string; name: string }> {
  const d = join(m.dataDir, dir)
  mkdirSync(d, { recursive: true })
  const p = await api(m, 'POST', '/api/projects', { dir: d })
  return { id: p.id, name: p.name }
}

/** Three projects: api (an agent), docs (an agent), empty (none). */
async function three(m: Minbox) {
  const a = await startAgent(m, 'api-main', 'api')
  const d = await startAgent(m, 'docs-main', 'docs')
  const e = await emptyProject(m, 'empty')
  return { a, d, e }
}

test('desktop: no rail; every project is a heading with ＋ and …; rename from the menu; an empty project shows; folding is kept', async ({ page, minbox }) => {
  const { a, d, e } = await three(minbox)
  await page.goto(minbox.url)
  await expect(page.getByTestId('sidebar')).toBeVisible()
  await expect(page.getByTestId('rail-column')).toHaveCount(0)
  await expect(page.getByTestId('project-rail')).toHaveCount(0)
  // Every project, with its ＋ and ….
  for (const id of [a.project_id, d.project_id, e.id]) {
    await expect(heading(page, id)).toBeVisible()
    await expect(heading(page, id).getByTestId('project-new-agent')).toBeVisible()
    await expect(heading(page, id).getByTestId('project-menu')).toHaveCount(1)
  }
  // The empty project: its heading and an empty state.
  await expect(group(page, e.id).getByTestId('project-empty')).toBeVisible()
  await expect(group(page, e.id).getByTestId('agent-row')).toHaveCount(0)
  // ＋ on a heading: New agent in that project.
  await heading(page, e.id).getByTestId('project-new-agent').click()
  await expect(page.getByTestId('new-session-project-name')).toHaveText(e.name)
  await page.keyboard.press('Escape')

  // Rename from the … menu.
  await heading(page, a.project_id).hover()
  await heading(page, a.project_id).getByTestId('project-menu').click()
  await page.getByTestId('project-rename').click()
  await page.getByTestId('project-name-input').fill('backend')
  await page.getByTestId('project-rename-save').click()
  await expect(heading(page, a.project_id).getByTestId('agent-group-name')).toHaveText('backend')
  // The same menu on right-click.
  await heading(page, d.project_id).getByTestId('agent-group-name').click({ button: 'right' })
  await expect(page.getByTestId('project-context-menu')).toBeVisible()
  await expect(page.getByTestId('project-context-menu').getByTestId('project-archive')).toBeVisible()
  await page.keyboard.press('Escape')

  // Fold docs: its agents go, the heading stays; kept across a reload.
  await expect(group(page, d.project_id).getByTestId('agent-row')).toHaveCount(1)
  await heading(page, d.project_id).getByTestId('project-fold').click()
  await expect(group(page, d.project_id)).toHaveAttribute('data-collapsed', 'true')
  await expect(group(page, d.project_id).getByTestId('agent-row')).toHaveCount(0)
  await expect(heading(page, d.project_id).getByTestId('project-fold')).toHaveAttribute('aria-expanded', 'false')
  await shot(page, 'desktop-collapsed')
  await page.reload()
  await expect(heading(page, a.project_id)).toBeVisible()
  await expect(group(page, d.project_id)).toHaveAttribute('data-collapsed', 'true')
  await expect(group(page, d.project_id).getByTestId('agent-row')).toHaveCount(0)
  // Enter on the focused heading unfolds it again.
  await heading(page, d.project_id).getByTestId('project-fold').focus()
  await page.keyboard.press('Enter')
  await expect(group(page, d.project_id).getByTestId('agent-row')).toHaveCount(1)
  // The menu, for the screenshot.
  await heading(page, d.project_id).hover()
  await heading(page, d.project_id).getByTestId('project-menu').click()
  await expect(page.getByTestId('project-rename')).toBeVisible()
  await shot(page, 'desktop-heading-menu')
})

test('desktop: drag a heading below another; the order is kept after a reload; Move up from the menu', async ({ page, minbox }) => {
  const { a, d, e } = await three(minbox)
  await page.goto(minbox.url)
  await expect(heading(page, e.id)).toBeVisible()
  const before = await headingNames(page)
  expect(before).toHaveLength(3)
  // Drag the first heading below the last one.
  const first = page.getByTestId('agent-group-head').first()
  const last = page.getByTestId('agent-group-head').last()
  const firstName = before[0]!
  const fb = (await first.getByTestId('agent-group-name').boundingBox())!
  const lb = (await last.boundingBox())!
  await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2)
  await page.mouse.down()
  await page.mouse.move(fb.x + fb.width / 2, fb.y + 20, { steps: 4 })
  await page.mouse.move(lb.x + 40, lb.y + lb.height + 6, { steps: 8 })
  await expect(page.getByTestId('agent-groups')).toHaveAttribute('data-dragging', /.+/)
  await page.mouse.up()
  const want = [...before.slice(1), firstName]
  await expect.poll(() => headingNames(page)).toEqual(want)
  // The drag did not fold the heading.
  await expect(page.getByTestId('agent-group').last()).not.toHaveAttribute('data-collapsed', 'true')
  // Saved on the server: the projects list comes back in that order, and so does the page.
  const names = (await api(minbox, 'GET', '/api/projects')).map((p: any) => p.name)
  expect(names).toEqual(want)
  await page.reload()
  await expect(heading(page, a.project_id)).toBeVisible()
  await expect.poll(() => headingNames(page)).toEqual(want)
  // The keyboard's way: Move up in the menu (Move down is not offered on the last one).
  const lastHead = page.getByTestId('agent-group-head').last()
  await lastHead.hover()
  await lastHead.getByTestId('project-menu').click()
  await expect(page.getByTestId('project-move-down')).toHaveCount(0)
  await page.getByTestId('project-move-up').click()
  await expect.poll(() => headingNames(page)).toEqual([want[0], want[2], want[1]])
  // Pinned ones stay on top: pinning the last moves it first, in its own block.
  const nowLast = page.getByTestId('agent-group-head').last()
  const nowLastName = (await nowLast.getByTestId('agent-group-name').textContent())!
  await nowLast.hover()
  await nowLast.getByTestId('project-menu').click()
  await page.getByTestId('project-pin').click()
  await expect.poll(async () => (await headingNames(page))[0]).toBe(nowLastName)
  void d
})

test('the Board and Search have their own project chips; Board rows name their project', async ({ page, minbox }) => {
  const { a, d } = await three(minbox)
  await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the api login', session_id: a.id })
  await api(minbox, 'POST', '/api/v3/tasks', { project_id: d.project_id, title: 'Write the docs index', session_id: d.id })
  await page.goto(minbox.url)
  const boardEl = page.getByTestId('board')
  const rows = boardEl.getByTestId('task-row')
  await expect(rows).toHaveCount(2)
  // Two projects or more: rows name their project.
  await expect(rows.filter({ hasText: 'Fix the api login' }).getByTestId('task-row-project')).toContainText('api')
  const chips = page.getByTestId('board-project-chips')
  await expect(chips.getByTestId('project-chip')).toHaveCount(4) // All + 3 projects
  await expect(chips.locator('[data-project=""]')).toHaveAttribute('aria-checked', 'true')
  await chips.locator(`[data-project="${d.project_id}"]`).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Write the docs index')
  await expect(rows.first().getByTestId('task-row-project')).toHaveCount(0)
  await shot(page, 'desktop-board-chips')
  // The sidebar is not scoped: every project's agents stay listed.
  await expect(page.getByTestId('agent-row')).toHaveCount(2)
  await chips.locator('[data-project=""]').click()
  await expect(rows).toHaveCount(2)

  // Search: every project, or one.
  await page.getByTestId('nav-search').click()
  await page.getByTestId('search-input').fill('the')
  await expect(page.getByTestId('search-task')).toHaveCount(2)
  const sc = page.getByTestId('search-project-chips')
  await sc.locator(`[data-project="${a.project_id}"]`).click()
  await expect(page.getByTestId('search-task')).toHaveCount(1)
  await expect(page.getByTestId('search-task')).toContainText('Fix the api login')
})

test('New message: a project picker in the dialog, the open agent\'s project by default, else the one used last', async ({ page, minbox }) => {
  const { a, d } = await three(minbox)
  await page.goto(minbox.url)
  await expect(page.getByTestId('board')).toBeVisible()
  // From an agent's page: that agent and its project.
  await page.getByTestId('agent-row').filter({ hasText: 'docs-main' }).click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', d.id)
  await runAction(page, 'new message', 'new-message')
  await expect(page.getByTestId('new-project')).toHaveValue(d.project_id)
  await expect(page.getByTestId('new-to')).toHaveValue(d.id)
  // Another project: minbox chooses there.
  await page.getByTestId('new-project').selectOption(a.project_id)
  await expect(page.getByTestId('new-to')).toHaveValue('auto')
  await page.getByTestId('new-body').fill('is the staging server up?')
  await page.getByTestId('new-send').click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
  // From the Board: the project used last, "Let minbox choose".
  await page.getByTestId('nav-board').click()
  await page.getByTestId('new-message').click()
  await expect(page.getByTestId('new-project')).toHaveValue(a.project_id)
  await expect(page.getByTestId('new-to')).toHaveValue('auto')
  // A goal: the same picker.
  await page.getByTestId('new-mode-goal').click()
  await expect(page.getByTestId('new-goal-dialog').getByTestId('new-project')).toHaveValue(a.project_id)
  await expect(page.getByTestId('new-goal-agent')).toHaveValue(a.id)
  await page.getByTestId('new-goal-dialog').getByTestId('new-project').selectOption(d.project_id)
  await expect(page.getByTestId('new-goal-agent')).toHaveValue(d.id)
})

test('⌘K ! a project unfolds its heading and scrolls to it', async ({ page, minbox }) => {
  const { d } = await three(minbox)
  await page.goto(minbox.url)
  await heading(page, d.project_id).getByTestId('project-fold').click()
  await expect(group(page, d.project_id)).toHaveAttribute('data-collapsed', 'true')
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('!docs')
  await page.keyboard.press('Enter')
  await expect(group(page, d.project_id)).not.toHaveAttribute('data-collapsed', 'true')
  await expect(group(page, d.project_id)).toHaveClass(/flash/)
  await expect(group(page, d.project_id).getByTestId('agent-row')).toHaveCount(1)
})

test('desktop: headings and their agents flush left with Board / Search / AGENTS, a line between projects; folded and while dragging too', async ({ page, minbox }) => {
  const { a, d } = await three(minbox)
  await page.goto(minbox.url)
  await expect(heading(page, a.project_id)).toBeVisible()
  const top = [page.getByTestId('nav-board').locator('svg').first(), page.getByTestId('nav-search').locator('svg').first(), page.getByTestId('all-agents-row').locator('.v-ag-all-i')]
  await expectFlush(page, a.project_id, top)
  await expectFlush(page, d.project_id, top)
  await expectDividers(page)
  // AGENTS (the top-level label) starts where the headings' chevrons do.
  const label = (await page.locator('.v-sb-h').first().boundingBox())!
  const chev = (await heading(page, a.project_id).locator('.v-pg-chev').boundingBox())!
  expect(Math.abs(label.x + 14 - chev.x)).toBeLessThanOrEqual(2)
  // No drag handle (the heading itself drags); hovering moves nothing.
  const before = (await heading(page, a.project_id).getByTestId('agent-group-name').boundingBox())!
  await heading(page, a.project_id).hover()
  await expect(page.getByTestId('project-drag-handle')).toHaveCount(0)
  await expect(page.locator('.v-pg-h .lucide-grip-vertical')).toHaveCount(0)
  expect((await heading(page, a.project_id).getByTestId('agent-group-name').boundingBox())!.x).toBe(before.x)
  await shot(page, 'desktop-flush')
  // Folded: the lines still separate the headings.
  await heading(page, d.project_id).getByTestId('project-fold').click()
  await expect(group(page, d.project_id)).toHaveAttribute('data-collapsed', 'true')
  await expectDividers(page)
  await page.mouse.move(400, 600)
  await shot(page, 'desktop-folded')
  // Mid-drag.
  const fb = (await heading(page, a.project_id).getByTestId('agent-group-name').boundingBox())!
  const lb = (await page.getByTestId('agent-group-head').last().boundingBox())!
  await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2)
  await page.mouse.down()
  await page.mouse.move(fb.x + fb.width / 2, fb.y + 20, { steps: 4 })
  await page.mouse.move(lb.x + 40, lb.y + lb.height + 6, { steps: 8 })
  await expect(page.getByTestId('agent-groups')).toHaveAttribute('data-dragging', /.+/)
  await shot(page, 'desktop-dragging')
  await page.mouse.up()
})

test.describe('tablet', () => {
  test.use({ viewport: { width: 1024, height: 768 } })
  test('the ☰ is in the agent header; the sidebar lists the projects', async ({ page, minbox }) => {
    const { a } = await three(minbox)
    await page.goto(minbox.url)
    await expect(page.getByTestId('rail-column')).toHaveCount(0)
    await expect(page.getByTestId('agent-group-head')).toHaveCount(3)
    await shot(page, 'tablet-board')
    await page.getByTestId('agent-row').filter({ hasText: 'api-main' }).click()
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    const toggle = page.getByTestId('stream-view').getByTestId('sidebar-toggle')
    await expect(toggle).toBeVisible()
    await shot(page, 'tablet-agent')
    await toggle.click()
    await expect(page.getByTestId('sidebar')).toBeVisible()
    void a
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('Agents tab: headings and their agents flush left with All agents, a line between projects; no grip, … last; Move down from the menu', async ({ page, minbox }) => {
    const { a, d } = await three(minbox)
    await page.goto(minbox.url)
    await page.getByTestId('tab-agents').tap()
    await expect(heading(page, a.project_id)).toBeVisible()
    const top = [page.getByTestId('all-agents-row').locator('.v-ag-all-i')]
    await expectFlush(page, a.project_id, top)
    await expectFlush(page, d.project_id, top)
    await expectDividers(page)
    // No drag handle: … is the last thing at the right of the heading.
    const head = heading(page, a.project_id)
    await expect(page.getByTestId('project-drag-handle')).toHaveCount(0)
    await expect(page.locator('.v-pg-h .lucide-grip-vertical')).toHaveCount(0)
    const more = (await head.getByTestId('project-menu').boundingBox())!
    const hb = (await head.boundingBox())!
    expect(hb.x + hb.width - (more.x + more.width)).toBeLessThan(12)
    await shot(page, 'phone-flush')
    // Touch reorders from the heading's menu: Move down.
    const before = await headingNames(page)
    await page.getByTestId('agent-group-head').first().getByTestId('project-menu').tap()
    await page.getByTestId('project-move-down').tap()
    await expect.poll(() => headingNames(page)).toEqual([before[1], before[0], ...before.slice(2)])
  })

  test('Agents tab: headings, no project sheet; ⋯ reaches Settings and Slack', async ({ page, minbox }) => {
    const { e } = await three(minbox)
    // Slack connected, so its entry is in ⋯.
    await page.goto(`${minbox.url}/#v=settings&ss=integrations`)
    await page.getByTestId('slack-token').fill(FAKE_USER_TOKEN)
    await page.getByTestId('slack-connect').click()
    await expect(page.getByTestId('slack-status')).toHaveText('Connected')
    await page.goto(minbox.url)
    await page.getByTestId('tab-agents').tap()
    await expect(page.getByTestId('agents-view')).toBeVisible()
    await expect(page.getByTestId('project-switch')).toHaveCount(0)
    await expect(page.getByTestId('agent-group-head')).toHaveCount(3)
    await expect(group(page, e.id).getByTestId('project-empty')).toBeVisible()
    await expect(heading(page, e.id).getByTestId('project-menu')).toBeVisible()
    await expect(heading(page, e.id).getByTestId('project-drag-handle')).toHaveCount(0)
    await shot(page, 'phone-agents')
    await page.getByTestId('phone-more').tap()
    await expect(page.getByTestId('phone-more-menu')).toBeVisible()
    await shot(page, 'phone-more')
    await page.getByTestId('phone-more-menu').getByTestId('slack-entry').tap()
    await expect(page.getByTestId('slack-screen')).toBeVisible()
    await page.goBack()
    await expect(page.getByTestId('agents-view')).toBeVisible()
    await page.getByTestId('phone-more').tap()
    await page.getByTestId('phone-more-menu').getByTestId('open-settings').tap()
    await expect(page.getByTestId('settings')).toBeVisible()
    // Settings › Projects lists them (and would restore archived ones).
    await page.goto(`${minbox.url}/#v=settings&ss=projects`)
    await expect(page.getByTestId('settings-project')).toHaveCount(3)
  })
})

test('onboarding on an empty instance: one step picks a folder and starts the agent (no project step)', async ({ page, freshMinbox }) => {
  const repo = join(freshMinbox.dataDir, 'my-app')
  mkdirSync(repo)
  await page.goto(freshMinbox.url)
  const onb = page.getByTestId('onboarding')
  await expect(onb).toBeVisible()
  await expect(onb.locator('.v-onb-steps li')).toHaveCount(3)
  await onb.getByTestId('onboarding-next').click()
  await expect(onb.getByRole('heading', { name: 'Start your first agent' })).toBeVisible()
  await onb.getByTestId('new-session-cwd').fill(repo)
  await expect(onb.getByTestId('new-session-missing')).toBeHidden()
  await shot(page, 'onboarding-agent')
  await onb.getByTestId('new-session-start').click()
  await expect(onb).toBeHidden()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  const projects = await api(freshMinbox, 'GET', '/api/projects')
  expect(projects.map((p: any) => p.name)).toEqual(['my-app'])
})
