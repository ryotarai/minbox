// The Inbox is the one place for tasks (the Tasks screen, #v=alltasks, is gone):
// - the selected task's agent: its headline (state, name, ⋯ menu) in the detail bar, and its terminal /
//   shell / files beside the Inbox (the list / detail edge still drags);
// - WORKING folds its quiet tasks (read, no blocking request, nothing new for 24 hours) into "Quiet for
//   24h+ · N", folded by default and kept; j / k skip it while it is folded;
// - DONE's scope: Today or This week (kept), older ones through Search;
// - a row's right-click menu: rename, done, its agent's page;
// - the sidebar's Agents row opens the Agents screen, a switcher (type, Enter) onto an agent's page;
// - old #v=alltasks links land on the Inbox; a phone's tabs are Inbox · Agents · Chief.
import type { Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'
import type { Minbox } from './fixtures'
import { api, bindKeys, board, say, startAgent, taskNamed } from './v3'

const SHOTS = process.env.INBOX_A_SHOTS // a folder: the screenshots (dark theme)

/** Puts the tasks' last activity (their times and their messages') two days back. */
function age(m: Minbox, ids: string[]) {
  const db = readdirSync(m.dataDir).find((f) => f.endsWith('.db'))
  if (!db) throw new Error('no database in ' + m.dataDir)
  const at = Date.now() - 2 * 24 * 3600 * 1000
  const list = ids.map((id) => `'${id}'`).join(',')
  execFileSync('sqlite3', [join(m.dataDir, db)], {
    input: `.timeout 5000
UPDATE tasks SET created_at=${at}, updated_at=${at}, status_at=CASE WHEN status_at IS NULL THEN NULL ELSE ${at} END, done_at=CASE WHEN done_at IS NULL THEN NULL ELSE ${at} END WHERE id IN (${list});
UPDATE messages SET created_at=${at} WHERE id IN (SELECT message_id FROM message_tasks WHERE task_id IN (${list}));
`,
  })
}

async function setup(m: Minbox) {
  const a = await startAgent(m, 'api')
  await say(m, a, 'please fix the gauge reading')
  const gauge = await taskNamed(m, /Fix the gauge reading/)
  const mk = async (title: string, status?: string) => {
    const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
    if (status) await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, { status })
    return t
  }
  const quiet1 = await mk('Old read chore one')
  const quiet2 = await mk('Old read chore two')
  const fresh = await mk('Fresh read chore')
  const oldDone = await mk('Finished two days ago', 'done')
  const justDone = await mk('Finished just now', 'done')
  age(m, [quiet1.id, quiet2.id, oldDone.id])
  const b = await board(m)
  const of = (id: string) => b.tasks.find((t: any) => t.id === id)
  for (const t of [quiet1, quiet2]) expect(of(t.id).unread).toBe(0)
  return { a, gauge, quiet1, quiet2, fresh, oldDone, justDone }
}

const row = (page: Page, id: string) => page.locator(`[data-testid="inbox-card"][data-task="${id}"]`)
const selected = (page: Page) => page.getByTestId('inbox-detail').getAttribute('data-task')

test('the Inbox: quiet tasks fold inside WORKING (j / k skip them folded); Done is Today or This week, older in Search', async ({ page, minbox }) => {
  const { quiet1, quiet2, fresh, oldDone, justDone } = await setup(minbox)
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto(minbox.url + '/')
  const work = page.getByTestId('inbox-group-work')
  const quiet = work.getByTestId('inbox-quiet')
  const toggle = quiet.getByTestId('inbox-quiet-toggle')

  // Folded by default, with its count; its rows are not in the list.
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle).toContainText('Quiet for 24h+ · 2')
  await expect(row(page, quiet1.id)).toHaveCount(0)
  await expect(row(page, fresh.id)).toBeVisible()
  // The group's count is every working task, the quiet ones too.
  await expect(work.getByTestId('inbox-group-count')).toHaveText(/^[34]$/)

  // j / k step over the folded rows: j to the end never selects a quiet task.
  const quietIds = [quiet1.id, quiet2.id]
  const n = await page.locator('[data-testid="inbox-card"], [data-testid="inbox-request-card"]').count()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  const seen: (string | null)[] = []
  for (let i = 0; i < n + 2; i++) {
    await page.keyboard.press('j')
    await expect(page.getByTestId('inbox-detail')).toBeVisible()
    seen.push(await selected(page))
  }
  for (const id of quietIds) expect(seen).not.toContain(id)

  // Opened (kept across a reload): its rows show and j reaches them.
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(row(page, quiet1.id)).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('inbox-quiet-toggle')).toHaveAttribute('aria-expanded', 'true')
  await row(page, fresh.id).click()
  await expect.poll(() => selected(page)).toBe(fresh.id)
  const reached: (string | null)[] = []
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('j')
    reached.push(await selected(page))
  }
  expect(reached.some((id) => id && quietIds.includes(id))).toBe(true)
  // Folded again for the rest.
  await page.getByTestId('inbox-quiet-toggle').click()
  await expect(row(page, quiet1.id)).toHaveCount(0)

  // Done: Today by default (the one done just now, not the one two days ago).
  const done = page.getByTestId('inbox-group-done')
  await expect(done.getByTestId('inbox-done-scope-today')).toHaveAttribute('aria-checked', 'true')
  await expect(row(page, justDone.id)).toBeVisible()
  await expect(row(page, oldDone.id)).toHaveCount(0)
  await expect(page.getByTestId('inbox-summary')).toContainText('done today')
  // This week: both, kept across a reload.
  await done.getByTestId('inbox-done-scope-week').click()
  await expect(done.getByTestId('inbox-done-scope-week')).toHaveAttribute('aria-checked', 'true')
  await expect(row(page, oldDone.id)).toBeVisible()
  await expect(row(page, justDone.id)).toBeVisible()
  await expect(page.getByTestId('inbox-summary')).toContainText('done this week')
  await page.reload()
  await expect(page.getByTestId('inbox-done-scope-week')).toHaveAttribute('aria-checked', 'true')
  await expect(row(page, oldDone.id)).toBeVisible()
  await page.getByTestId('inbox-done-scope-today').click()
  await expect(row(page, oldDone.id)).toHaveCount(0)
  // Older than that: Search.
  await page.getByTestId('inbox-done-search').click()
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-view', 'search')
})

test('the Inbox: the selected task’s agent (headline, ⋯, terminal beside), a row’s menu renames and sets done', async ({ page, minbox }) => {
  const { a, fresh, quiet1 } = await setup(minbox)
  await page.setViewportSize({ width: 1600, height: 900 })
  // The terminal docked as a pane (not floating), so it stands beside the Inbox.
  await page.addInitScript(() => localStorage.setItem('minbox:agent-terminal-mode', 'pane'))
  await page.goto(minbox.url + '/')
  await row(page, fresh.id).click()
  const bar = page.getByTestId('inbox-detail-bar')

  // M2: the agent's headline: its state and name (the name opens its stream), its ⋯ menu.
  const hl = bar.getByTestId('inbox-agent-headline')
  await expect(hl).toHaveAttribute('data-session', a.id)
  await expect(hl.getByTestId('agent-name')).toContainText('api')
  await expect(hl.getByTestId('agent-state')).toBeVisible()
  await hl.getByTestId('agent-menu').click()
  await expect(page.getByTestId('menu-restart')).toBeVisible()
  await expect(page.getByTestId('agent-info')).toContainText('Folder')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('menu-restart')).toHaveCount(0)

  // M1: Terminal / Shell / Files for that agent; the terminal opens beside the Inbox.
  const toggles = bar.getByTestId('inbox-pane-toggles')
  await expect(toggles.getByTestId('terminal-toggle')).toHaveAttribute('data-session', a.id)
  await expect(toggles.getByTestId('shell-toggle')).toBeVisible()
  await expect(toggles.getByTestId('files-toggle')).toBeVisible()
  await toggles.getByTestId('terminal-toggle').click()
  const term = page.getByTestId('side-terminal')
  await expect(term).toBeVisible()
  await expect(term).toHaveAttribute('data-session', a.id)
  await expect(toggles.getByTestId('terminal-toggle')).toHaveAttribute('aria-pressed', 'true')
  // To the right of the task.
  const det = (await page.getByTestId('inbox-detail').boundingBox())!
  const tb = (await term.boundingBox())!
  expect(tb.x).toBeGreaterThanOrEqual(det.x + det.width - 2)
  // The list / detail edge still drags.
  const list = page.getByTestId('inbox-list')
  const w0 = (await list.boundingBox())!.width
  const rz = (await page.getByTestId('inbox-resizer').boundingBox())!
  await page.mouse.move(rz.x + rz.width / 2, rz.y + rz.height / 2)
  await page.mouse.down()
  await page.mouse.move(rz.x + rz.width / 2 + 60, rz.y + rz.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await list.boundingBox())!.width).toBeGreaterThan(w0 + 40)
  await expect(term).toBeVisible()
  if (SHOTS) {
    await page.getByTestId('inbox-quiet-toggle').click()
    await expect(row(page, quiet1.id)).toBeVisible()
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await page.screenshot({ path: `${SHOTS}/inbox-a-desktop.png` })
    await page.evaluate(() => delete document.documentElement.dataset.theme)
    await page.getByTestId('inbox-quiet-toggle').click()
  }
  // Hidden again from its button.
  await toggles.getByTestId('terminal-toggle').click()
  await expect(term).toHaveCount(0)

  // M5: a row's right-click menu: rename…
  await row(page, quiet1.id).waitFor({ state: 'detached' })
  await row(page, fresh.id).click({ button: 'right' })
  const menu = page.getByTestId('task-row-menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByTestId('menu-open-agent')).toContainText('api')
  await menu.getByTestId('menu-rename-task').click()
  await page.getByTestId('rename-task-input').fill('Fresh chore, renamed')
  await page.getByTestId('rename-task-save').click()
  await expect(row(page, fresh.id).getByTestId('inbox-card-title')).toHaveText('Fresh chore, renamed')
  // … and done: the row moves to DONE.
  await row(page, fresh.id).click({ button: 'right' })
  await page.getByTestId('task-row-menu').getByTestId('menu-done-task').click()
  await expect(page.getByTestId('inbox-group-done').locator(`[data-testid="inbox-card"][data-task="${fresh.id}"]`)).toBeVisible()
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${fresh.id}`)).task.status).toBe('done')
  // Its agent's page from the menu.
  await row(page, fresh.id).click({ button: 'right' })
  await page.getByTestId('task-row-menu').getByTestId('menu-open-agent').click()
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-view', 'agent')
  expect(page.url()).toContain('s=' + a.id)
})

test('the Inbox: the panes’ keys act on the selected task’s agent; another agent’s task rebinds them; a tablet has them too', async ({ page, minbox }) => {
  // The panes' keys, picked in Settings › Keyboard (they have none by default: no single keys).
  await bindKeys(page, { terminal: { code: 'KeyT', alt: true }, files: { code: 'KeyF', alt: true } })
  await page.addInitScript(() => {
    localStorage.setItem('minbox:agent-terminal-mode', 'pane')
    localStorage.setItem('minbox:files-pane-mode', 'pane')
  })
  const { a, fresh } = await setup(minbox)
  const b = await startAgent(minbox, 'web', 'site')
  const other = await api(minbox, 'POST', '/api/v3/tasks', { project_id: b.project_id, title: 'Restyle the login page', session_id: b.id })
  await page.setViewportSize({ width: 1900, height: 1000 })
  await page.goto(minbox.url + '/')
  const term = page.getByTestId('side-terminal')
  // Nothing selected: no agent, the key opens nothing.
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Alt+KeyT')
  await expect(term).toHaveCount(0)

  await row(page, other.id).click()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Alt+KeyT')
  await expect(term).toHaveAttribute('data-session', b.id)
  await expect(term.getByTestId('terminal-session-name')).toHaveText('web')
  // (Out of the terminal, which took the keys.)
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Alt+KeyF')
  await expect(page.getByTestId('side-files').getByTestId('files-pane')).toHaveAttribute('data-session-id', b.id)
  // Another agent's task: the panes are that agent's now; the Inbox stays.
  await row(page, fresh.id).click()
  await expect(term).toHaveAttribute('data-session', a.id)
  await expect(page.getByTestId('side-files').getByTestId('files-pane')).toHaveAttribute('data-session-id', a.id)
  await expect(page.getByTestId('inbox-agent-headline')).toHaveAttribute('data-session', a.id)
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-view', 'inbox')
  // Ctrl+`: its shell, floating.
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+`')
  await expect(page.getByTestId('shell-float')).toHaveAttribute('data-session', a.id)
  await page.keyboard.press('Control+`')
  await expect(page.getByTestId('shell-float')).toBeHidden()
  // Nothing selected again (Esc in the list): the panes go.
  await page.goto(minbox.url + '/')
  await expect(page.getByTestId('inbox-detail-empty')).toBeVisible()
  await expect(term).toHaveCount(0)

  // A tablet: the terminal beside the task, no page-wide scroll.
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto(minbox.url + `/#k=${other.id}`)
  await expect(page.getByTestId('inbox-agent-headline')).toHaveAttribute('data-session', b.id)
  if (!(await term.isVisible())) await page.getByTestId('inbox-pane-toggles').getByTestId('terminal-toggle').click()
  await expect(term).toHaveAttribute('data-session', b.id)
  await expect(page.getByTestId('inbox-detail').getByTestId('task-title')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024)
})

test('the Agents row opens the switcher, then an agent’s page; #v=alltasks lands on the Inbox; a phone has three tabs', async ({ page, minbox }) => {
  const { a, fresh } = await setup(minbox)
  const b = await startAgent(minbox, 'web', 'site')
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto(minbox.url + '/')

  // The sidebar: Inbox, Agents, Search, …, Chief; no Tasks.
  const sb = page.getByTestId('sidebar')
  await expect(sb.getByTestId('nav-tasks')).toHaveCount(0)
  const order = await sb.locator('.v-sb-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(order.indexOf('nav-inbox')).toBeLessThan(order.indexOf('nav-agents'))
  expect(order.indexOf('nav-agents')).toBeLessThan(order.indexOf('nav-search'))

  // Agents: every agent to pick from, the keys in its filter.
  await sb.getByTestId('nav-agents').click()
  const view = page.getByTestId('agents-view')
  await expect(view).toBeVisible()
  await expect(sb.getByTestId('nav-agents')).toHaveAttribute('aria-current', 'true')
  await expect(view.locator(`[data-testid="agent-row"][data-session="${a.id}"]`)).toBeVisible()
  await expect(view.locator(`[data-testid="agent-row"][data-session="${b.id}"]`)).toBeVisible()
  await expect(page.getByTestId('agents-filter')).toBeFocused()
  // Typed: the matching ones only (a switcher).
  await page.keyboard.type('web')
  await expect(view.getByTestId('agents-matches').getByTestId('agent-row')).toHaveCount(1)
  await expect(view.getByTestId('agents-matches').getByTestId('agent-row')).toHaveAttribute('data-session', b.id)
  if (SHOTS) {
    await page.getByTestId('agents-filter').fill('')
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await page.screenshot({ path: `${SHOTS}/inbox-a-agents.png` })
    await page.evaluate(() => delete document.documentElement.dataset.theme)
    await page.getByTestId('agents-filter').fill('web')
  }
  // ↓ to the row, ↑ back to the filter; Enter opens the first match.
  await page.keyboard.press('ArrowDown')
  await expect(view.getByTestId('agents-matches').getByTestId('agent-row')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByTestId('agents-filter')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-view', 'agent')
  expect(page.url()).toContain('s=' + b.id)
  // Back: the Agents screen again; a click on a row opens that agent.
  await page.goBack()
  await expect(view).toBeVisible()
  await view.locator(`[data-testid="agent-row"][data-session="${a.id}"]`).click()
  expect(page.url()).toContain('s=' + a.id)

  // An old Tasks link: the Inbox (a task in it selected there), the address rewritten.
  await page.goto(minbox.url + '/#v=alltasks')
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-view', 'inbox')
  await expect.poll(() => page.evaluate(() => location.hash)).not.toContain('alltasks')
  await page.goto(minbox.url + `/#v=alltasks&k=${fresh.id}`)
  await expect(page.getByTestId('inbox-detail')).toHaveAttribute('data-task', fresh.id)
  expect(await page.evaluate(() => location.hash)).not.toContain('alltasks')

  // A phone: Inbox · Agents · Chief, Search a button in the header.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/')
  const tabs = page.getByTestId('phone-tabs')
  await expect(tabs.locator('button')).toHaveCount(3)
  await expect(tabs.locator('button').nth(0)).toHaveAttribute('data-testid', 'tab-inbox')
  await expect(tabs.locator('button').nth(1)).toHaveAttribute('data-testid', 'tab-agents')
  await expect(tabs.locator('button').nth(2)).toHaveAttribute('data-testid', 'tab-chief')
  await expect(page.getByTestId('tab-tasks')).toHaveCount(0)
  await expect(page.getByTestId('phone-search')).toBeVisible()
  if (SHOTS) {
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await page.screenshot({ path: `${SHOTS}/inbox-a-phone.png` })
  }
  await page.getByTestId('tab-agents').click()
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await expect(page.getByTestId('phone-search')).toBeVisible()
})
