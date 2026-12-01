// The read rule (docs/v3/usecases.md UC12): an agent message is read only once the person has seen it:
// its row on screen in the open view (the agent's stream or the task), the page visible and focused, and
// (Chief's floating panel) the pointer or the focus in the view. Opening an agent no longer reads the
// messages below the screen; a window left open in the background reads nothing; hovering a row, the
// Chief panel coming back open after a reload, and answering a request do not read.
// And the sidebar keeps what the person is looking at: the open task (and the tasks of the open agent's
// stream) stay listed once read, though the filter (Working + Needs you + Unread) would hide them; they
// go once the person moves elsewhere.
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import type { Minbox } from './fixtures'
import { api, asAgent, board, sidebarRecentOff, startAgent, type Agent } from './v3'

const unread = async (m: Minbox, id: string): Promise<number> => (await board(m)).tasks.find((t: any) => t.id === id)?.unread ?? -1

async function task(m: Minbox, a: Agent, title: string): Promise<string> {
  return (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })).id
}

/** A long agent message about the task (taller than half the screen). */
async function long(m: Minbox, a: Agent, taskId: string, label: string, status = 'working') {
  const body = `${label}\n\n` + Array.from({ length: 24 }, (_, i) => `- step ${i + 1}: the backoff schedule grows and the retry waits longer.`).join('\n')
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: taskId, task_status: status, body })
}

const sbRow = (page: Page, id: string) => page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${id}"]`)

/** Sets whether the page is focused, as a window switched away from (it stays visible). */
async function setFocused(page: Page, on: boolean) {
  await page.evaluate((on) => {
    ;(window as any).__focused = on
    Document.prototype.hasFocus = function () {
      return (window as any).__focused
    }
    window.dispatchEvent(new Event(on ? 'focus' : 'blur'))
  }, on)
}

test("opening an agent reads only the messages on screen; a done task's report below stays unread until scrolled to", async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const busy = await task(minbox, a, 'Tune the retry backoff')
  const report = await task(minbox, a, 'Ship the weekly report')
  for (let i = 0; i < 6; i++) await long(minbox, a, busy, `Backoff note ${i}`)
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: report, task_status: 'done', body: 'The weekly report is out.' })
  expect(await unread(minbox, report)).toBe(1)
  expect(await unread(minbox, busy)).toBe(6)

  await sidebarRecentOff(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const box = page.locator(`[data-scroll="agent-${a.id}"]`)
  // It opens at the first message not yet read ("New"), on screen.
  await expect(box.getByTestId('new-divider')).toBeInViewport()
  await expect(box.getByText('Backoff note 0')).toBeInViewport()
  // The first unread (on screen) is read; the report far below is not.
  await expect.poll(() => unread(minbox, busy)).toBeLessThan(6)
  await page.waitForTimeout(1500)
  expect(await unread(minbox, busy)).toBeGreaterThan(0)
  expect(await unread(minbox, report)).toBe(1)
  await expect(sbRow(page, report)).toHaveAttribute('data-unread', 'true')

  // Scrolled to it: read. Its row stays in the sidebar while the agent's stream is open (the filter
  // would hide a done and read task)...
  await box.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await expect.poll(() => unread(minbox, report)).toBe(0)
  await expect(sbRow(page, report)).not.toHaveAttribute('data-unread', /.*/)
  await page.waitForTimeout(500)
  await expect(sbRow(page, report)).toBeVisible()
  // ...and goes once the person moves elsewhere.
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await expect(sbRow(page, report)).toHaveCount(0)
})

test('a window left open but not focused reads nothing; focused again, what is on screen is read', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await task(minbox, a, 'Watch the deploy')
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t, task_status: 'working', body: 'Deploy started.' })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t}`)
  await expect(page.getByTestId('agent-task-detail').getByTestId('v3-message').getByText('Deploy started.')).toBeVisible()
  await expect.poll(() => unread(minbox, t)).toBe(0)

  // The person switches to another window: minbox stays visible beside it.
  await setFocused(page, false)
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t, task_status: 'done', body: 'Deploy finished.' })
  await expect(page.getByTestId('agent-task-detail').getByTestId('v3-message').getByText('Deploy finished.')).toBeVisible()
  await page.waitForTimeout(1500)
  expect(await unread(minbox, t)).toBe(1)
  // Back to it: read.
  await setFocused(page, true)
  await expect.poll(() => unread(minbox, t)).toBe(0)
})

test('a hidden page reads nothing until it shows again', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await task(minbox, a, 'Watch the build')
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t}`)
  await expect(page.getByTestId('agent-task-detail')).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t, task_status: 'done', body: 'Build is green.' })
  await expect(page.getByTestId('agent-task-detail').getByTestId('v3-message').getByText('Build is green.')).toBeVisible()
  await page.waitForTimeout(1500)
  expect(await unread(minbox, t)).toBe(1)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => unread(minbox, t)).toBe(0)
})

/** Catch up's summary, a stand-in (no model). */
async function mockCatchup(page: Page) {
  await page.route(/\/api\/v3\/catchup/, (route) => {
    const u = new URL(route.request().url())
    return route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets: ['Nothing new.'], status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
}

test("hovering a sidebar row (its hover card) does not read the task", async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const other = await task(minbox, a, 'Plain open chore')
  const done = await task(minbox, a, 'Ship the weekly report')
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: done, task_status: 'done', body: 'The weekly report is out.' })
  await mockCatchup(page)
  // Another task of the agent open (its view reads only its own messages).
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${other}`)
  await expect(page.getByTestId('agent-task-detail')).toBeVisible()
  await expect(sbRow(page, done)).toBeVisible()
  await sbRow(page, done).hover()
  await expect(page.getByTestId('task-hovercard')).toBeVisible()
  await page.waitForTimeout(1200)
  expect(await unread(minbox, done)).toBe(1)
  await expect(sbRow(page, done)).toHaveAttribute('data-unread', 'true')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test("answering a request on the phone's Now answers it; the message that asked stays unread", async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    const asks = await task(minbox, a, 'Pick the cache store')
    await asAgent(minbox, a, 'POST', '/api/agent/messages', {
      task_id: asks,
      task_status: 'needs_you',
      body: 'Which cache store should I use?',
      requests: [{ kind: 'question', title: 'Which cache store?', body: 'Pick one.', choices: [{ label: 'Redis' }, { label: 'Memcached' }] }],
    })
    let req: any = null
    await expect.poll(async () => !!(req = (await api(minbox, 'GET', '/api/v3/requests?status=open')).requests.find((r: any) => r.task_id === asks))).toBe(true)
    await mockCatchup(page)
    await page.goto(minbox.url)
    const row = page.getByTestId('now-cards').locator(`[data-for-request="${req.id}"]`)
    if ((await row.getByTestId('now-row').getAttribute('aria-expanded')) !== 'true') await row.getByTestId('now-row').tap()
    await row.locator('[data-testid="cu-choice"][data-label="Redis"]').tap()
    await expect.poll(async () => (await api(minbox, 'GET', '/api/v3/requests?status=open')).requests.length, { timeout: 15_000 }).toBe(0)
    await page.waitForTimeout(800)
    const asked = (await api(minbox, 'GET', `/api/v3/tasks/${asks}`)).messages.find((m: any) => m.author === 'agent' && /Which cache store/.test(m.body))
    expect(asked.read_at).toBeNull()
  })
})

test('the open task stays listed in the sidebar once read; it goes when another is opened', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const other = await task(minbox, a, 'Plain open chore')
  const done = await task(minbox, a, 'Ship the weekly report')
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: done, task_status: 'done', body: 'The weekly report is out.' })
  await sidebarRecentOff(page)
  for (const group of ['agents', 'status'] as const) {
    if (group === 'status') {
      await api(minbox, 'POST', '/api/v3/unread', { message_ids: (await api(minbox, 'GET', `/api/v3/tasks/${done}`)).messages.filter((m: any) => m.author === 'agent').map((m: any) => m.id) })
      await page.getByTestId('sb-group').locator('[data-value="status"]').click()
    } else await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${other}`)
    await expect(sbRow(page, done)).toHaveAttribute('data-unread', 'true')
    await sbRow(page, done).click()
    await expect(page.getByTestId('agent-task-detail').getByTestId('v3-message').getByText('The weekly report is out.')).toBeVisible()
    await expect.poll(() => unread(minbox, done)).toBe(0)
    // Read and done: the filter would hide it, but it is the open one.
    await expect(sbRow(page, done)).not.toHaveAttribute('data-unread', /.*/)
    await page.waitForTimeout(500)
    await expect(sbRow(page, done)).toBeVisible()
    await expect(sbRow(page, done)).toHaveClass(/\bsel\b/)
    // Another task opened: it goes.
    await sbRow(page, other).click()
    await expect(sbRow(page, done)).toHaveCount(0)
  }
})

test("Chief's floating panel, back open after a reload, reads nothing until the person turns to it", async ({ page, minbox }) => {
  await startAgent(minbox, 'worker')
  await api(minbox, 'POST', '/api/chief/start')
  let st: any = null
  await expect.poll(async () => (st = await api(minbox, 'GET', '/api/chief')).session?.status, { timeout: 15_000 }).toBe('idle')
  const chief: Agent = { id: st.session_id, name: 'Chief', project_id: st.session.project_id }
  const t = await task(minbox, chief, 'Check the login page')
  await page.goto(minbox.url + '/#v=agents')
  await page.locator(`[data-testid="chief-float-chip"][data-task="${t}"]`).click()
  const panel = page.getByTestId('chief-float-panel')
  await expect(panel).toHaveAttribute('data-task', t)
  // Reloaded: the panel is back open on the task; the person works on the Agents screen.
  await page.reload()
  await expect(panel).toHaveAttribute('data-task', t)
  await page.mouse.move(5, 300)
  await page.mouse.click(5, 300)
  await asAgent(minbox, chief, 'POST', '/api/agent/messages', { task_id: t, task_status: 'done', body: 'The login page works.' })
  const msg = panel.getByTestId('v3-message').getByText('The login page works.')
  await expect(msg).toBeVisible()
  await page.waitForTimeout(1500)
  expect(await unread(minbox, t)).toBe(1)
  // The pointer over the panel: read.
  await msg.hover()
  await expect.poll(() => unread(minbox, t)).toBe(0)
})
