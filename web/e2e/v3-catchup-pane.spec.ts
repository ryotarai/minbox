// The Task view as the Agent stream's screen (web/src/v3/TaskView.tsx, StreamView.tsx) and the Catch up /
// Actions pane between the sidebar and the conversation (CatchupPane.tsx), on a desktop:
//  - a task's header is one line, "agent › task", with no ‹; under it a thin bar (38 px, one line):
//    status, the checklist's progress (a click unfolds the steps), now, Fold all, ⋯ (Ask for status is on
//    the working line at the chat's bottom, not here);
//  - the screen keeps to the window: only the messages scroll, the reply box stays in view;
//  - the pane: Catch up (the server's bullets; every state mocked with page.route, so no helper runs)
//    and Actions (the target's open requests, answered there with their version; a stale answer is
//    refused with 409 and the list loads again; an auto question counts down, Wait for me stops it).
// CATCHUP_SHOTS=<dir> saves screenshots (light and dark).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, board, startAgent, type Agent } from './v3'

const SHOTS = process.env.CATCHUP_SHOTS

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}

/** A task of the agent with a checklist (3 of 6 done) and what it is doing now. */
async function seedTask(m: Minbox, a: Agent, title = 'Retry failed webhook deliveries with backoff') {
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, {
    summary: 'Writing the backoff schedule and its tests',
    steps: ['Find the delivery queue', 'Read the failure log', 'Pick the schedule', 'Write the backoff', 'Test it', 'Ship it'].map((text, i) => ({ text, done: i < 3 })),
  })
  return t as { id: string; title: string }
}

/** The agent asks, about the task: a question with a recommendation and pros and cons, an action, an approval. */
async function ask(m: Minbox, a: Agent, taskId: string) {
  await asAgent(m, a, 'POST', '/api/agent/messages', {
    task_id: taskId,
    task_status: 'needs_you',
    body: 'Two things before I go on.',
    requests: [
      {
        kind: 'question',
        title: 'Which SameSite policy should the session cookie use?',
        body: 'Login loops on Safari because the session cookie is **SameSite=Strict**. The agent is stopped until this is picked.',
        choices: [
          { label: 'Lax', recommended: true, pros: ['Fixes the loop and still blocks cross-site POSTs'], cons: ['Sent when someone follows a link from another site'] },
          { label: 'None; Secure', pros: ['Works in every cross-site context'], cons: ['No cookie-level CSRF protection'] },
        ],
      },
      { kind: 'action', title: 'Rotate the staging API key' },
      { kind: 'approval', title: 'Ship the backoff to production today?' },
    ],
  })
  let reqs: any[] = []
  await expect.poll(async () => (reqs = (await api(m, 'GET', '/api/v3/requests?status=open')).requests).length).toBe(3)
  const by = (kind: string) => reqs.find((r) => r.kind === kind)
  return { question: by('question'), action: by('action'), approval: by('approval') }
}

/** Catch up answered by the test (no helper agent runs): its state, counted requests by path. */
async function mockCatchup(page: Page, initial: Record<string, unknown>) {
  const calls = { get: 0, watch: 0, refresh: 0 }
  let state: Record<string, unknown> = initial
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    if (u.pathname.endsWith('/watch')) calls.watch++
    else if (u.pathname.endsWith('/refresh')) calls.refresh++
    else calls.get++
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets: [], stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null, ...state } })
  })
  return { calls, set: (s: Record<string, unknown>) => (state = s) }
}

const pane = (page: Page) => page.getByTestId('catchup-pane')
/** The Actions show one request at a time: this one, picked from the list when another is shown. */
async function show(acts: Locator, id: string) {
  const card = acts.locator(`.cu-card[data-request="${id}"]`)
  await expect(acts.locator('.cu-card')).toHaveCount(1)
  if (await card.count()) return
  await acts.getByTestId('cu-list').click()
  await acts.locator(`[data-testid="cu-list-item"][data-request="${id}"]`).click()
  await expect(card).toBeVisible()
}

test('a task: one header line with no ‹, the thin bar (38 px, one line), steps unfold from its progress', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await seedTask(minbox, a)
  await mockCatchup(page, { status: 'fresh', bullets: ['**Webhook retries**: **3 of 6** steps done.'] })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  const head = page.getByTestId('task-head')
  await expect(head.getByTestId('task-title')).toHaveText(t.title)
  await expect(head.getByTestId('agent-open-stream')).toHaveText('api-server')
  await expect(head).toContainText('›')
  await expect(page.getByTestId('back')).toHaveCount(0)
  await expect(page.getByTestId('task-card')).toHaveCount(0)
  await expect(page.getByTestId('tasks-pane')).toHaveCount(0)
  // One line: the header row is one line high, the agent's buttons on it.
  const r1 = (await head.getByTestId('task-card-title').boundingBox())!
  expect(r1.height).toBeLessThanOrEqual(34)
  for (const id of ['terminal-toggle', 'shell-toggle', 'files-toggle', 'task-menu']) {
    const b = (await head.getByTestId(id).boundingBox())!
    expect(Math.abs(b.y + b.height / 2 - (r1.y + r1.height / 2))).toBeLessThanOrEqual(3)
  }
  const bar = page.getByTestId('task-bar')
  const bb = (await bar.boundingBox())!
  expect(Math.round(bb.height)).toBe(38)
  expect(await bar.evaluate((e) => getComputedStyle(e).whiteSpace)).toBe('nowrap')
  await expect(bar.getByTestId('task-status')).toHaveValue('working')
  await expect(bar.getByTestId('task-progress')).toContainText('3/6')
  await expect(bar.getByTestId('column-subtitle')).toHaveText('Writing the backoff schedule and its tests')
  await expect(bar.getByTestId('ask-status')).toHaveCount(0)
  await expect(page.getByTestId('working-line').getByTestId('ask-status')).toBeVisible()
  await expect(bar.getByTestId('fold-all')).toBeVisible()
  // Still one line at the narrowest the conversation gets beside the pane.
  await page.setViewportSize({ width: 1120, height: 800 })
  expect(Math.round((await bar.boundingBox())!.height)).toBe(38)
  await page.setViewportSize({ width: 1500, height: 900 })
  // The progress unfolds the steps, and folds them again.
  await expect(page.getByTestId('task-steps')).toHaveCount(0)
  await bar.getByTestId('task-progress').click()
  await expect(bar.getByTestId('task-progress')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('task-steps').getByTestId('step')).toHaveCount(6)
  await page.getByTestId('task-steps').getByTestId('step').nth(3).click()
  await expect(bar.getByTestId('task-progress')).toContainText('4/6')
  await bar.getByTestId('task-progress').click()
  await expect(page.getByTestId('task-steps')).toHaveCount(0)
  // Status from the bar.
  await bar.getByTestId('task-status').selectOption('blocked')
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)).task.status).toBe('blocked')
  // ⋯: Later.
  await bar.getByTestId('task-bar-more').click()
  await page.getByTestId('menu-later').click()
  await expect.poll(async () => !!(await board(minbox)).tasks.find((x: any) => x.id === t.id)?.later_at).toBe(true)
  // The agent's name opens its stream; its header has no ‹ either.
  await head.getByTestId('agent-open-stream').click()
  await expect(page.getByTestId('stream-view')).not.toHaveAttribute('data-detail', /.+/)
  await expect(page.getByTestId('agent-name')).toContainText('api-server')
  await expect(page.getByTestId('back')).toHaveCount(0)
  // Search's header too.
  await page.getByTestId('nav-search').click()
  await expect(page.getByTestId('search-view')).toBeVisible()
  await expect(page.getByTestId('back')).toHaveCount(0)
})

test('the screen keeps to the window: many messages scroll inside, the reply box stays in view', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await seedTask(minbox, a)
  await mockCatchup(page, { status: 'fresh', bullets: [] })
  for (let i = 0; i < 40; i++) await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'working', body: `Progress note ${i}: ` + 'the backoff schedule grows. '.repeat(4) })
  for (const url of [`/#v=agent&s=${a.id}&k=${t.id}`, `/#v=agent&s=${a.id}`]) {
    await page.goto(minbox.url + url)
    await expect(page.getByText('Progress note 39').first()).toBeVisible()
    const composer = page.locator('.v-main textarea[data-composer]')
    await expect(composer).toBeInViewport()
    const box = (await composer.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(900)
    // The page itself does not scroll; the messages do.
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight <= window.innerHeight + 1)).toBe(true)
    const sc = page.locator('.v-main .v-scroll').first()
    expect(await sc.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
    await sc.evaluate((e) => (e.scrollTop = 0))
    await expect(composer).toBeInViewport()
    if (url.includes('k=')) await expect(page.getByTestId('task-bar')).toBeInViewport()
  }
  // Fold all (the bar's): the messages fold to one line each, but the newest.
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  await page.getByTestId('task-bar').getByTestId('fold-all').click()
  await expect(page.locator('.v-main .v-compact').first()).toBeVisible()
})

test('the pane on an agent and on a task; Catch up states: bullets, generating, stale, unavailable, error, empty; refresh and watch', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await seedTask(minbox, a)
  await ask(minbox, a, t.id)
  const cu = await mockCatchup(page, { status: 'fresh', bullets: ['**Stopped on 1 question**: the Safari login fix needs a cookie policy from you.', '**Webhook retries**: **3 of 6** steps done. Writing the backoff schedule now.'] })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  await expect(pane(page)).toHaveAttribute('data-target-kind', 'session')
  await expect(pane(page)).toHaveAttribute('data-target', a.id)
  const catchup = pane(page).getByTestId('cu-catchup')
  await expect(catchup.getByTestId('cu-bullet')).toHaveCount(2)
  await expect(catchup.getByTestId('cu-bullet').first().locator('b')).toHaveText('Stopped on 1 question')
  await expect(catchup.getByTestId('cu-bullet').first()).not.toContainText('**')
  await expect(catchup.getByTestId('cu-updated')).toContainText('api-server · updated just now')
  await expect.poll(() => cu.calls.watch).toBeGreaterThanOrEqual(1)
  // Between the sidebar and the conversation.
  const sb = (await page.getByTestId('sidebar').boundingBox())!
  const pb = (await pane(page).boundingBox())!
  const main = (await page.locator('.v-main').boundingBox())!
  expect(pb.x).toBeGreaterThanOrEqual(sb.x + sb.width - 1)
  expect(pb.x + pb.width).toBeLessThanOrEqual(main.x + 1)
  expect(pb.width).toBeGreaterThanOrEqual(340)
  expect(pb.width).toBeLessThanOrEqual(381)
  // The agent's tasks pane is gone (the sidebar lists them).
  await expect(page.getByTestId('tasks-pane')).toHaveCount(0)
  await shot(page, 'agent-stream')
  // Generating: a spinner, the old bullets kept.
  cu.set({ status: 'generating', generating: true, bullets: ['**Old** bullet'] })
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('minbox:catchup', { detail: { session_id: location.hash.match(/s=([^&]+)/)![1], thread_id: '' } })))
  await expect(catchup.getByTestId('cu-generating')).toBeVisible()
  await expect(catchup.getByTestId('cu-bullet')).toHaveText(['Old bullet'])
  // An event for another target changes nothing.
  cu.set({ status: 'unavailable', bullets: [] })
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('minbox:catchup', { detail: { session_id: 'sess_other', thread_id: '' } })))
  await page.waitForTimeout(300)
  await expect(catchup.getByTestId('cu-generating')).toBeVisible()
  // Refresh: asked at once.
  cu.set({ status: 'stale', stale: true, bullets: ['**Older** news'] })
  await expect(catchup.getByTestId('cu-refresh')).toBeDisabled()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('minbox:catchup', { detail: { session_id: location.hash.match(/s=([^&]+)/)![1], thread_id: '' } })))
  await expect(catchup.getByTestId('cu-stale')).toBeVisible()
  await catchup.getByTestId('cu-refresh').click()
  await expect.poll(() => cu.calls.refresh).toBe(1)
  // Error: the bullets stay, a small error.
  cu.set({ status: 'error', error: 'the coding agent took too long', bullets: ['**Kept** bullet'] })
  await catchup.getByTestId('cu-refresh').click()
  await expect(catchup.getByTestId('cu-error')).toContainText('the coding agent took too long')
  await expect(catchup.getByTestId('cu-bullet')).toHaveText(['Kept bullet'])
  // Unavailable.
  cu.set({ status: 'unavailable', bullets: [] })
  await catchup.getByTestId('cu-refresh').click()
  await expect(catchup.getByTestId('cu-unavailable')).toContainText('claude CLI')
  // A task: the pane is the task's, watched on its own.
  cu.set({ status: 'fresh', bullets: [] })
  const watched = cu.calls.watch
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  await expect(pane(page)).toHaveAttribute('data-target-kind', 'task')
  await expect(pane(page)).toHaveAttribute('data-target', t.id)
  await expect(pane(page).getByTestId('cu-empty')).toBeVisible()
  await expect.poll(() => cu.calls.watch).toBeGreaterThan(watched)
  // The task's events reload it.
  cu.set({ status: 'fresh', bullets: ['**Task** news'] })
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent('minbox:catchup', { detail: { session_id: '', thread_id: 'task:' + id } })), t.id)
  await expect(pane(page).getByTestId('cu-bullet')).toHaveText(['Task news'])
  // Watched again every 30 s while shown.
  const before = cu.calls.watch
  await page.clock.install()
  await page.reload()
  await expect(pane(page)).toBeVisible()
  await expect.poll(() => cu.calls.watch).toBeGreaterThan(before)
  const once = cu.calls.watch
  await page.clock.runFor(31_000)
  await expect.poll(() => cu.calls.watch).toBeGreaterThan(once)
})

test('no pane on a narrow window, nor on a phone: the dock above the reply box answers (no answer bar)', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await seedTask(minbox, a)
  await ask(minbox, a, t.id)
  await mockCatchup(page, { status: 'fresh', bullets: [] })
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await expect(pane(page)).toHaveCount(0)
  await expect(page.getByTestId('action-dock')).toBeVisible()
  await expect(page.getByTestId('request-tray')).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 800 })
  await expect(pane(page)).toHaveCount(0)
  await expect(page.getByTestId('action-dock')).toBeVisible()
  await expect(page.getByTestId('request-tray')).toHaveCount(0)
  // A desktop: the pane, and no answer bar in the conversation.
  await page.setViewportSize({ width: 1500, height: 900 })
  await expect(pane(page)).toBeVisible()
  await expect(page.getByTestId('request-tray')).toHaveCount(0)
  await expect(page.getByTestId('request-side')).toHaveCount(0)
  await expect(page.getByTestId('action-dock')).toHaveCount(0)
  // The history's line still says what was asked, and Open shows the card in the pane.
  const ref = page.getByTestId('request-ref').first()
  await expect(ref).toContainText('Asked')
  await ref.getByTestId('request-ref-open').click()
  await expect(pane(page).locator('.cu-flash')).toHaveCount(1)
})

test('Actions: answered from the pane with the version; answered elsewhere or withdrawn, the card goes; a stale answer reloads', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await seedTask(minbox, a)
  const r = await ask(minbox, a, t.id)
  await mockCatchup(page, { status: 'fresh', bullets: ['**Stopped on 1 question**: the Safari login fix needs a cookie policy from you.'] })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  const acts = pane(page).getByTestId('cu-actions')
  const card = (id: string) => acts.locator(`[data-request="${id}"]`)
  await expect(acts.getByTestId('cu-actions-count')).toHaveText('3')
  await expect(acts.getByTestId('cu-pos')).toHaveText(/ of 3$/)
  await show(acts, r.action.id)
  await expect(card(r.action.id).getByTestId('cu-gotit')).toBeVisible()
  await show(acts, r.question.id)
  const q = card(r.question.id)
  await expect(q.locator('h3')).toHaveText('Which SameSite policy should the session cookie use?')
  await expect(q.locator('.cu-body b')).toHaveText('SameSite=Strict')
  const lax = q.locator('[data-testid="cu-choice"][data-label="Lax"]')
  await expect(lax.getByTestId('cu-recommended')).toHaveText('Recommended')
  await expect(lax).toContainText('Fixes the loop and still blocks cross-site POSTs')
  await expect(lax).toContainText('Sent when someone follows a link from another site')
  await expect(q.getByTestId('cu-auto')).toHaveCount(0)
  // No answer bar in the conversation while the pane shows.
  await expect(page.getByTestId('request-tray')).toHaveCount(0)
  await shot(page, 'task-view')
  // The answer names the version the card shows.
  const sent: any[] = []
  page.on('request', (rq) => {
    if (rq.url().endsWith('/api/v3/requests/answer')) sent.push(rq.postDataJSON())
  })
  await lax.click()
  await expect(q).toHaveCount(0)
  expect(sent[0].answers[0]).toMatchObject({ id: r.question.id, selected: ['Lax'], version: r.question.version })
  const all = async () => (await api(minbox, 'GET', '/api/v3/requests?status=all')).requests as any[]
  expect((await all()).find((x) => x.id === r.question.id)).toMatchObject({ status: 'answered', answer: { selected: ['Lax'] } })
  // Answered elsewhere: the card goes on the server's event.
  await api(minbox, 'POST', '/api/v3/requests/answer', { answers: [{ id: r.approval.id, selected: ['Approve'] }] })
  await expect(card(r.approval.id)).toHaveCount(0, { timeout: 5_000 })
  // Withdrawn by the agent (its requests restated without it): the card goes.
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'working', body: 'Never mind the key.', requests: [] })
  await expect.poll(async () => (await all()).find((x) => x.id === r.action.id)?.status).toBe('withdrawn')
  await expect(card(r.action.id)).toHaveCount(0, { timeout: 5_000 })
  await expect(acts.getByTestId('cu-actions-empty')).toBeVisible()
})

test('Actions: a version mismatch is refused (409), the list reloads with a note; Got it sends the version', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await seedTask(minbox, a)
  const r = await ask(minbox, a, t.id)
  await mockCatchup(page, { status: 'fresh', bullets: [] })
  // The list as this page saw it a moment ago: the question at an older version (another tab changed it).
  let stale = true
  await page.route(/\/api\/v3\/requests\?status=open/, async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    if (stale) for (const x of body.requests) if (x.id === r.question.id) x.version = (x.version ?? 1) - 1 + 100
    await route.fulfill({ response: res, json: body })
  })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const acts = pane(page).getByTestId('cu-actions')
  const q = acts.locator(`.cu-card[data-request="${r.question.id}"]`)
  await show(acts, r.question.id)
  await expect(q).toHaveAttribute('data-version', String(r.question.version + 99))
  stale = false
  await q.locator('[data-testid="cu-choice"][data-label="Lax"]').click()
  await expect(acts.getByTestId('cu-changed')).toHaveText('This changed — refreshed')
  // Reloaded: the card at the server's version, still open (nothing was answered).
  await expect(q).toHaveAttribute('data-version', String(r.question.version))
  expect((await api(minbox, 'GET', '/api/v3/requests?status=open')).requests.find((x: any) => x.id === r.question.id)).toBeTruthy()
  // Got it on the action: Done, with its version.
  const sent: any[] = []
  page.on('request', (rq) => {
    if (rq.url().endsWith('/api/v3/requests/answer')) sent.push(rq.postDataJSON())
  })
  await show(acts, r.action.id)
  await acts.locator(`.cu-card[data-request="${r.action.id}"]`).getByTestId('cu-gotit').click()
  await expect(acts.locator(`[data-request="${r.action.id}"]`)).toHaveCount(0)
  expect(sent[0].answers[0]).toMatchObject({ id: r.action.id, selected: ['Done'], version: r.action.version })
})

test('Actions: an auto question counts down; Wait for me stops it (with its version); multi and text questions; a command is allowed only by a press', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await seedTask(minbox, a)
  await asAgent(minbox, a, 'POST', '/api/agent/messages', {
    task_id: t.id,
    task_status: 'needs_you',
    body: 'Some choices.',
    requests: [
      { kind: 'question', title: 'Which retry cap?', auto: true, recommended_reason: 'Five covers a minute of outage', choices: [{ label: '5 tries', recommended: true }, { label: '10 tries' }] },
      { kind: 'question', style: 'multi', title: 'Which queues?', choices: [{ label: 'email' }, { label: 'sms' }, { label: 'push' }] },
      { kind: 'question', style: 'text', title: 'What should the alert say?' },
      { kind: 'command', command: 'echo warm', description: 'Warm the cache' },
    ],
  })
  let reqs: any[] = []
  await expect.poll(async () => (reqs = (await api(minbox, 'GET', '/api/v3/requests?status=open')).requests).length).toBe(4)
  const cap = reqs.find((x) => /retry cap/.test(x.title))
  const multi = reqs.find((x) => /queues/.test(x.title))
  const text = reqs.find((x) => /alert/.test(x.title))
  const cmd = reqs.find((x) => x.kind === 'command')
  await mockCatchup(page, { status: 'fresh', bullets: [] })
  // auto-advance (the server's): minbox answers it with 5 tries 5 minutes after it was asked.
  expect(cap.auto).toBe(true)
  expect(cap.auto_at).toBeTruthy()
  const waits: any[] = []
  page.on('request', (rq) => {
    if (/\/api\/v3\/requests\/[^/]+\/wait$/.test(rq.url())) waits.push({ url: rq.url(), body: rq.postDataJSON() })
  })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const acts = pane(page).getByTestId('cu-actions')
  const q = acts.locator(`[data-request="${cap.id}"]`)
  await show(acts, cap.id)
  await expect(q.getByTestId('cu-recommended-reason')).toHaveText('Why: Five covers a minute of outage')
  await expect(q.getByTestId('cu-auto')).toContainText('Goes ahead with 5 tries in')
  await expect(q.getByTestId('cu-countdown')).toHaveText(/^4:[0-5]\d$/)
  const first = await q.getByTestId('cu-countdown').textContent()
  await expect(q.getByTestId('cu-countdown')).not.toHaveText(first!, { timeout: 3_000 })
  await shot(page, 'auto')
  await q.getByTestId('cu-wait').click()
  await expect(q.getByTestId('cu-auto')).toHaveCount(0)
  expect(waits[0].url).toContain(`/api/v3/requests/${cap.id}/wait`)
  expect(waits[0].body).toEqual({ version: cap.version })
  await expect(q).toBeVisible()
  const after = (await api(minbox, 'GET', '/api/v3/requests?status=open')).requests.find((x: any) => x.id === cap.id)
  expect(after).toMatchObject({ auto_stopped: true, auto_at: null, status: 'open' })
  // Multi: ticks, then Send.
  const m = acts.locator(`[data-request="${multi.id}"]`)
  await show(acts, multi.id)
  await expect(m.getByTestId('cu-send')).toBeDisabled()
  await m.locator('[data-label="email"]').click()
  await m.locator('[data-label="push"]').click()
  await expect(m.locator('[data-label="push"]')).toHaveAttribute('aria-checked', 'true')
  await m.getByTestId('cu-send').click()
  await expect(m).toHaveCount(0)
  // Text: a box, then Send.
  const tx = acts.locator(`[data-request="${text.id}"]`)
  await show(acts, text.id)
  await tx.getByTestId('cu-text').fill('Webhooks are failing')
  await tx.getByTestId('cu-send').click()
  await expect(tx).toHaveCount(0)
  const all = (await api(minbox, 'GET', '/api/v3/requests?status=all')).requests as any[]
  expect(all.find((x) => x.id === multi.id)).toMatchObject({ status: 'answered', answer: { selected: ['email', 'push'] } })
  expect(all.find((x) => x.id === text.id)).toMatchObject({ status: 'answered', answer: { text: 'Webhooks are failing' } })
  // A command: Allow / Deny, never a Got it; denied here.
  const c = acts.locator(`[data-request="${cmd.id}"]`)
  await show(acts, cmd.id)
  await expect(c.getByTestId('cu-command')).toHaveText('echo warm')
  await expect(c.getByTestId('cu-gotit')).toHaveCount(0)
  await expect(c.getByTestId('cu-allow')).toBeVisible()
  await c.getByTestId('cu-deny').click()
  await expect(c).toHaveCount(0)
})
