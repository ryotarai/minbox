// The sidebar's list (web/src/v3/SidebarTree.tsx): a view switch (Agent | Status | Actions; Compact |
// Rich; the filter of task states), then the agents with their tasks, the tasks under status headings, or
// every agent's open requests (Questions, To confirm with Got it). The choices are kept in this browser;
// the open agent's or task's row is the selected one. SIDEBAR_TREE_SHOTS=<dir> saves screenshots.
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, sidebarRecentOff, startAgent, type Agent } from './v3'

const shots = process.env.SIDEBAR_TREE_SHOTS

async function shot(page: Page, name: string) {
  if (!shots) return
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
    await page.waitForTimeout(100)
    await page.getByTestId('sidebar').screenshot({ path: join(shots, `${name}-${theme}.png`) })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

/** A task of the agent, in a status (working: as made), with what it is doing now and a checklist. */
async function task(m: Minbox, a: Agent, title: string, status: 'working' | 'needs_you' | 'blocked' | 'done' = 'working', extra: Record<string, unknown> = {}) {
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  const patch: Record<string, unknown> = { ...extra }
  if (status !== 'working') patch.status = status
  if (Object.keys(patch).length) await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, patch)
  return t as { id: string; title: string }
}

/** Three agents: busy (a working task with a checklist and an unread report), asks (a task that needs
 *  the person), idle (only a task waiting on others: folded, "1 hidden"); and quiet with no task. */
async function seed(m: Minbox) {
  const quiet = await startAgent(m, 'quiet')
  const idle = await startAgent(m, 'idle')
  const asks = await startAgent(m, 'asks')
  const busy = await startAgent(m, 'busy')
  const work = await task(m, busy, 'Retry failed webhooks', 'working', { summary: 'Adding the backoff', steps: [{ text: 'Find the queue', done: true }, { text: 'Add backoff', done: false }, { text: 'Ship', done: false }] })
  const report = await task(m, busy, 'Write the guide')
  await asAgent(m, busy, 'POST', '/api/agent/messages', { task_id: report.id, task_status: 'done', body: 'The guide is written.' })
  const need = await task(m, asks, 'Fix the login loop', 'needs_you', { summary: 'Which browser first?' })
  const wait = await task(m, idle, 'Wait for CI', 'blocked')
  const done = await task(m, quiet, 'Old cleanup', 'done')
  return { quiet, idle, asks, busy, work, report, need, wait, done }
}

const sb = (page: Page) => page.getByTestId('sidebar')
const taskRow = (page: Page, id: string) => sb(page).locator(`[data-testid="sb-task"][data-task="${id}"]`)
const agentRow = (page: Page, id: string) => sb(page).locator(`[data-testid="sb-agent"][data-session="${id}"]`)
const pick = (page: Page, group: string, value: string) => sb(page).getByTestId(group).locator(`button[data-value="${value}"]`)

test('the switch: Agent × Rich by default; grouping and density are kept across a reload', async ({ page, minbox }) => {
  await seed(minbox)
  await page.goto(minbox.url)
  await expect(pick(page, 'sb-group', 'agent')).toHaveAttribute('aria-checked', 'true')
  await expect(pick(page, 'sb-density', 'rich')).toHaveAttribute('aria-checked', 'true')
  const summary = sb(page).getByTestId('sb-summary')
  // One unit for what needs the person (needsYou.ts), its breakdown in the title; unread done tasks beside it.
  await expect(summary).toHaveAttribute('title', '1 needs you: 1 task waiting on you · 1 done, unread')
  // One line, beside Compact | Rich and the filter, also at the narrowest sidebar.
  for (const w of [236, 200]) {
    await page.evaluate((w) => {
      const l = JSON.parse(localStorage.getItem('minbox:layout') ?? '{}')
      localStorage.setItem('minbox:layout', JSON.stringify({ ...l, v3SidebarW: w }))
    }, w)
    await page.reload()
    await expect(summary).toHaveText('? 1● 1')
    const box = (await summary.boundingBox())!
    expect(box.height).toBeLessThanOrEqual(16)
    expect(await summary.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
    const f = (await sb(page).getByTestId('sb-filter').boundingBox())!
    expect(Math.abs(f.y + f.height / 2 - (box.y + box.height / 2))).toBeLessThanOrEqual(3)
  }
  await pick(page, 'sb-group', 'status').click()
  await pick(page, 'sb-density', 'compact').click()
  await expect(sb(page).getByTestId('sb-status-group').first()).toBeVisible()
  await page.reload()
  await expect(pick(page, 'sb-group', 'status')).toHaveAttribute('aria-checked', 'true')
  await expect(pick(page, 'sb-density', 'compact')).toHaveAttribute('aria-checked', 'true')
  await expect(sb(page).getByTestId('sb-agent')).toHaveCount(0)
  // Independent: back to Agent, still Compact.
  await pick(page, 'sb-group', 'agent').click()
  await expect(pick(page, 'sb-density', 'compact')).toHaveAttribute('aria-checked', 'true')
  await expect(sb(page).getByTestId('sb-agent').first()).toBeVisible()
})

test('Agent view: agents in the person\'s order (before any, most recently active first), tasks beneath; an agent with nothing shown is folded with "N hidden"', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await sidebarRecentOff(page)
  await page.goto(minbox.url)
  const rows = sb(page).getByTestId('sb-agent')
  await expect(rows).toHaveCount(4)
  const shown = () => rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-session')))
  // Never reordered: most recently active first (attention does not move an agent: its badges say it).
  const recent = async () =>
    ((await api(minbox, 'GET', '/api/sessions')) as { id: string; last_activity: string; role?: string }[])
      .filter((x) => !x.role)
      .sort((a, b) => (a.last_activity < b.last_activity ? 1 : -1))
      .map((x) => x.id)
  await expect.poll(async () => JSON.stringify(await shown()) === JSON.stringify(await recent())).toBe(true)
  // The person's order (agentOrder.ts), whatever needs them.
  const order = [s.quiet.id, s.busy.id, s.idle.id, s.asks.id]
  await api(minbox, 'PUT', '/api/v3/agents/order', { ids: order })
  await expect.poll(shown).toEqual(order)
  // Its tasks beneath, the one that needs you tinted and bold; the unread report bold with a dot.
  const need = taskRow(page, s.need.id)
  await expect(need).toHaveAttribute('data-state', 'needs')
  await expect(need).toHaveClass(/\bneeds\b/)
  expect(await need.evaluate((e) => getComputedStyle(e).fontWeight)).toBe('600')
  const report = taskRow(page, s.report.id)
  await expect(report).toHaveAttribute('data-state', 'read')
  await expect(report.getByTestId('sb-task-icon')).toHaveText('●')
  expect(await report.evaluate((e) => getComputedStyle(e).fontWeight)).toBe('600')
  await expect(taskRow(page, s.work.id)).toBeVisible()
  // One indent step: the task's status icon sits under the agent's name, its title further in.
  const nameX = (await agentRow(page, s.asks.id).locator('.sb-nm').boundingBox())!.x
  const iconX = (await need.getByTestId('sb-task-icon').boundingBox())!.x
  const titleX = (await need.locator('.sb-tt').boundingBox())!.x
  expect(Math.abs(iconX - nameX)).toBeLessThanOrEqual(2)
  expect(titleX).toBeGreaterThan(nameX + 12)
  // idle: its only task is Blocked (not shown by default): nothing beneath, no hidden count, no fold;
  // quiet: the same. The filter's Show all brings it back.
  await expect(taskRow(page, s.wait.id)).toHaveCount(0)
  for (const id of [s.idle.id, s.quiet.id]) {
    await expect(agentRow(page, id).getByTestId('sb-agent-fold')).toHaveCount(0)
    await expect(agentRow(page, id)).not.toContainText('hidden')
  }
  await expect(sb(page).getByTestId('sb-agent-hidden')).toHaveCount(0)
  await sb(page).getByTestId('sb-filter').click()
  await page.getByTestId('sb-filter-all').click()
  await page.keyboard.press('Escape')
  await expect(taskRow(page, s.wait.id)).toBeVisible()
  await expect(agentRow(page, s.idle.id).getByTestId('sb-agent-fold')).toHaveCount(1)
  await page.reload()
  await expect(taskRow(page, s.wait.id)).toBeVisible()
  await sb(page).getByTestId('sb-filter').click()
  await page.getByTestId('sb-filter-reset').click()
  await page.keyboard.press('Escape')
  await shot(page, 'agent-rich')
  // The new-message button: the New message dialog to that agent.
  await agentRow(page, s.busy.id).getByTestId('sb-agent-new').click()
  await expect(page.getByTestId('new-message-dialog')).toBeVisible()
  await expect(page.getByTestId('new-to')).toHaveAttribute('data-to', s.busy.id)
  await expect(page.getByTestId('new-to')).toHaveAttribute('data-state', 'manual')
})

test('Status view: Needs you, Working, Done · unread open; Blocked and Done folded; a fold is kept', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  await pick(page, 'sb-group', 'status').click()
  // Everything shown, so every heading is there.
  await sb(page).getByTestId('sb-filter').click()
  await page.getByTestId('sb-filter-all').click()
  await page.keyboard.press('Escape')
  const head = (col: string) => sb(page).locator(`[data-testid="sb-status-head"][data-col="${col}"]`)
  await expect(sb(page).getByTestId('sb-status-head')).toHaveText(['Needs you · 1', 'Working · 1', 'Done · unread · 1', 'Blocked · 1', 'Done · 1'])
  for (const c of ['needs', 'work', 'read']) await expect(head(c)).toHaveAttribute('aria-expanded', 'true')
  for (const c of ['wait', 'done']) await expect(head(c)).toHaveAttribute('aria-expanded', 'false')
  await expect(taskRow(page, s.need.id)).toBeVisible()
  await expect(taskRow(page, s.wait.id)).toHaveCount(0)
  await expect(taskRow(page, s.done.id)).toHaveCount(0)
  await head('wait').click()
  await expect(taskRow(page, s.wait.id)).toBeVisible()
  await head('needs').click()
  await expect(taskRow(page, s.need.id)).toHaveCount(0)
  await page.reload()
  await expect(taskRow(page, s.wait.id)).toBeVisible()
  await expect(taskRow(page, s.need.id)).toHaveCount(0)
  await expect(head('needs')).toHaveAttribute('aria-expanded', 'false')
})

test('Compact is one line; Rich adds "agent · doing now" (no agent in Agent view); the checklist is only its count', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  const work = taskRow(page, s.work.id)
  // Rich, Agent view: the second line is what it is doing now, without the agent's name.
  await expect(work.getByTestId('sb-task-sub')).toHaveText('Adding the backoff')
  await expect(work.getByTestId('sb-task-ring')).toHaveAttribute('aria-label', '1 of 3 steps')
  // Selected: still only the count, no "Checklist 1/3" chip beside it.
  await work.click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', s.busy.id)
  await expect(work.getByTestId('sb-task-ring')).toHaveAttribute('aria-label', '1 of 3 steps')
  await expect(work.locator('.sb-chip')).toHaveCount(0)
  // Status view: the agent's name first.
  await pick(page, 'sb-group', 'status').click()
  await expect(work.getByTestId('sb-task-sub')).toContainText('busy · Adding the backoff')
  await shot(page, 'status-rich')
  // Compact: one line (state icon, title, note), no second line.
  await pick(page, 'sb-density', 'compact').click()
  await expect(work.getByTestId('sb-task-sub')).toHaveCount(0)
  await expect(work.getByTestId('sb-task-ring')).toHaveAttribute('aria-label', '1 of 3 steps')
  const h = (await work.boundingBox())!.height
  expect(h).toBeLessThan(30)
  await pick(page, 'sb-group', 'agent').click()
  await shot(page, 'agent-compact')
})

test('the filter: Needs you, Working, Unread and Recent by default; its count; Reset to default and Show all', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  const btn = sb(page).getByTestId('sb-filter')
  await expect(btn.getByTestId('sb-filter-count')).toHaveText('4')
  await btn.click()
  const box = (id: string) => page.getByTestId('sb-filter-' + id)
  for (const id of ['needs', 'working', 'unread', 'recent']) await expect(box(id)).toBeChecked()
  for (const id of ['waiting', 'later', 'done']) await expect(box(id)).not.toBeChecked()
  // Recent on: the week's blocked and done tasks are listed too; off, they go.
  await expect(taskRow(page, s.wait.id)).toBeVisible()
  await box('recent').uncheck()
  await expect(btn.getByTestId('sb-filter-count')).toHaveText('3')
  await expect(taskRow(page, s.wait.id)).toHaveCount(0)
  await expect(taskRow(page, s.done.id)).toHaveCount(0)
  // Working off: the working task goes; the unread report stays (Unread).
  await box('working').uncheck()
  await expect(btn.getByTestId('sb-filter-count')).toHaveText('2')
  await expect(taskRow(page, s.work.id)).toHaveCount(0)
  await expect(taskRow(page, s.report.id)).toBeVisible()
  // Show all: every state, the done and waiting ones too.
  await page.getByTestId('sb-filter-all').click()
  await expect(btn.getByTestId('sb-filter-count')).toHaveText('7')
  await expect(taskRow(page, s.done.id)).toBeVisible()
  await expect(taskRow(page, s.wait.id)).toBeVisible()
  await expect(taskRow(page, s.work.id)).toBeVisible()
  // Kept across a reload.
  await page.reload()
  await expect(btn.getByTestId('sb-filter-count')).toHaveText('7')
  // Reset to default.
  await btn.click()
  await page.getByTestId('sb-filter-reset').click()
  await expect(btn.getByTestId('sb-filter-count')).toHaveText('4')
  await expect(box('recent')).toBeChecked()
  await expect(box('done')).not.toBeChecked()
  await expect(box('waiting')).not.toBeChecked()
  await page.keyboard.press('Escape')
  // No filter in Actions.
  await pick(page, 'sb-group', 'actions').click()
  await expect(sb(page).getByTestId('sb-filter')).toHaveCount(0)
})

/** The agent asks: two questions, an approval, an action and a command (its task needs the person). */
async function asked(m: Minbox) {
  const a = await startAgent(m, 'api')
  const t = await task(m, a, 'Ship the cache')
  await asAgent(m, a, 'POST', '/api/agent/messages', {
    task_id: t.id,
    task_status: 'needs_you',
    body: 'A few things before I ship.',
    requests: [
      { kind: 'question', title: 'Which database should the cache use?', choices: [{ label: 'SQLite' }, { label: 'Postgres' }] },
      { kind: 'question', title: 'Which region?', choices: [{ label: 'Tokyo' }, { label: 'Oregon' }] },
      { kind: 'approval', title: 'Ship v2 to production today?' },
      { kind: 'action', title: 'Rotate the staging API key' },
      { kind: 'command', command: 'echo cache-ready', description: 'Warm the cache' },
    ],
  })
  let reqs: any[] = []
  await expect.poll(async () => (reqs = (await api(m, 'GET', '/api/v3/requests?status=open')).requests).length).toBe(5)
  const by = (kind: string, re?: RegExp) => reqs.find((r) => r.kind === kind && (!re || re.test(r.title)))
  return { a, t, question: by('question', /database/), region: by('question', /region/), approval: by('approval'), action: by('action'), command: by('command') }
}

test('Actions view: every open request, Questions and To confirm; Got it answers an action from the list, an approval opens its card', async ({ page, minbox }) => {
  const r = await asked(minbox)
  await page.goto(minbox.url)
  await pick(page, 'sb-group', 'actions').click()
  const qs = sb(page).getByTestId('sb-actions-questions')
  const cf = sb(page).getByTestId('sb-actions-confirm')
  await expect(qs.getByTestId('sb-action')).toHaveCount(2)
  await expect(cf.getByTestId('sb-action')).toHaveCount(3)
  await expect(sb(page).getByTestId('sb-summary')).toHaveAttribute('title', '5 need you: 2 questions, 3 to confirm')
  // No countdown without auto_at.
  await expect(qs.getByTestId('sb-action-countdown')).toHaveCount(0)
  // A question has no Got it; a command opens its card instead.
  await expect(qs.getByTestId('sb-action-gotit')).toHaveCount(0)
  const row = (id: string) => sb(page).locator(`[data-testid="sb-action"][data-request="${id}"]`)
  await expect(row(r.command.id).getByTestId('sb-action-gotit')).toHaveCount(0)
  await expect(row(r.command.id).getByTestId('sb-action-card')).toBeVisible()
  // An approval is read and decided on its card (Reject / Approve): no Got it here either.
  await expect(row(r.approval.id).getByTestId('sb-action-gotit')).toHaveCount(0)
  await expect(row(r.approval.id).getByTestId('sb-action-card')).toBeVisible()
  await shot(page, 'actions')
  // Got it on the action: Done; it leaves the list.
  await row(r.action.id).getByTestId('sb-action-gotit').click()
  await expect(row(r.action.id)).toHaveCount(0)
  const all = (await api(minbox, 'GET', '/api/v3/requests?status=all')).requests
  expect(all.find((x: any) => x.id === r.action.id)).toMatchObject({ status: 'answered', answer: { selected: ['Done'] } })
  await expect(cf.getByTestId('sb-action')).toHaveCount(2)
  // Kept across a reload.
  await page.reload()
  await expect(pick(page, 'sb-group', 'actions')).toHaveAttribute('aria-checked', 'true')
  await expect(qs.getByTestId('sb-action')).toHaveCount(2)
})

test('Actions view: a request answered elsewhere leaves the list on its own', async ({ page, minbox }) => {
  const r = await asked(minbox)
  await page.goto(minbox.url)
  await pick(page, 'sb-group', 'actions').click()
  const row = (id: string) => sb(page).locator(`[data-testid="sb-action"][data-request="${id}"]`)
  await expect(row(r.question.id)).toBeVisible()
  await api(minbox, 'POST', '/api/v3/requests/answer', { answers: [{ id: r.question.id, selected: ['SQLite'] }] })
  await expect(row(r.question.id)).toHaveCount(0, { timeout: 5_000 })
  await expect(row(r.region.id)).toBeVisible()
  await expect(sb(page).getByTestId('sb-summary')).toHaveAttribute('title', '4 need you: 1 question, 3 to confirm')
})

test('selection: the open agent\'s row, or the open task\'s; the Agents row only on the Agents screen', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(minbox.url)
  const nav = sb(page).getByTestId('nav-agents')
  await agentRow(page, s.busy.id).getByTestId('sb-agent-open').click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', s.busy.id)
  await expect(agentRow(page, s.busy.id)).toHaveAttribute('aria-current', 'true')
  await expect(sb(page).locator('[data-testid="sb-task"][aria-current="true"]')).toHaveCount(0)
  await expect(nav).not.toHaveClass(/\bsel\b/)
  // A task: its row, not its agent's.
  await taskRow(page, s.work.id).click()
  await expect(page).toHaveURL(new RegExp(`k=${s.work.id}`))
  await expect(taskRow(page, s.work.id)).toHaveAttribute('aria-current', 'true')
  await expect(sb(page).locator('[data-testid="sb-agent"][aria-current="true"]')).toHaveCount(0)
  await expect(nav).not.toHaveClass(/\bsel\b/)
  // Another agent's task.
  await taskRow(page, s.need.id).click()
  await expect(taskRow(page, s.need.id)).toHaveAttribute('aria-current', 'true')
  await expect(taskRow(page, s.work.id)).not.toHaveAttribute('aria-current', 'true')
  // The Agents screen: its row, no agent or task row.
  await nav.click()
  await expect(nav).toHaveClass(/\bsel\b/)
  await expect(sb(page).locator('[data-testid="sb-agent"][aria-current="true"], [data-testid="sb-task"][aria-current="true"]')).toHaveCount(0)
})

test('the sidebar\'s order: the switch and the list, then Inbox, Agents, Search at the bottom, then Quick actions and Settings; no Chief row', async ({ page, minbox }) => {
  await seed(minbox)
  await page.goto(minbox.url)
  await expect(sb(page).getByTestId('sb-agent').first()).toBeVisible()
  await expect(sb(page).getByTestId('nav-chief')).toHaveCount(0)
  const y = async (id: string) => (await sb(page).getByTestId(id).first().boundingBox())!.y
  expect(await y('sb-group')).toBeLessThan(await y('sb-density'))
  expect(await y('sb-density')).toBeLessThan(await y('sb-tree'))
  expect(await y('sb-tree')).toBeLessThan(await y('nav-agents'))
  expect(await y('nav-agents')).toBeLessThan(await y('nav-search'))
  expect(await y('nav-search')).toBeLessThan(await y('open-palette'))
  expect(await y('open-palette')).toBeLessThan(await y('open-settings'))
  // Agents and Search sit at the bottom (just above the foot), not under the list.
  const foot = (await sb(page).getByTestId('sidebar-foot').boundingBox())!
  const search = (await sb(page).getByTestId('nav-search').boundingBox())!
  expect(foot.y - (search.y + search.height)).toBeLessThanOrEqual(4)
})
