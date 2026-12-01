// The phone, design option A "Now" (web/src/v3/PhoneNow.tsx):
//  - Home ("Now") is a list of rows (apart by whitespace, no cards) for every open request across the
//    agents (the first one's answers unfolded under it; a tap on a row unfolds its own; a question
//    answered by one tap on a choice, with the version it saw; an action Got it), and the tasks set to
//    Needs you with nothing to answer; more than four fold behind "+N more"; under them the tasks in progress.
//  - In a task (or a stream) the open request sits in a dock above the reply box; answered, the dock moves
//    on to the next one waiting, also of another task ("Next · agent › task", a tap opens it).
//  - Nothing stale: a request withdrawn shows no more (the "requests" events); an answer to a request
//    that changed meanwhile (409) reloads and says so.
//  - There is no answer bar in the conversation; the Catch up shows as a card at its top.
// PHONE_SHOTS=<dir> saves screenshots of Now, the Agents tab and a task with its dock.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

const SHOTS = process.env.PHONE_SHOTS
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(200)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function task(m: Minbox, a: Agent, title: string) {
  return (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string; title: string }
}

/** The agent asks about the task; the open requests of that message once the server has them. */
async function ask(m: Minbox, a: Agent, taskId: string, requests: unknown[], body = 'Before I go on.') {
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: taskId, task_status: 'needs_you', body, requests })
  let out: any[] = []
  await expect.poll(async () => (out = ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).filter((r) => r.task_id === taskId)).length).toBe(requests.length)
  return out
}

async function mockCatchup(page: Page, bullets: string[]) {
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets, status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
}

/** A Now row's answers: unfolded (a tap on the row when folded). */
async function unfold(page: Page, id: string) {
  const row = page.getByTestId('now-cards').locator(`[data-for-request="${id}"]`)
  if ((await row.getByTestId('now-row').getAttribute('aria-expanded')) !== 'true') await row.getByTestId('now-row').tap()
  await expect(row.getByTestId('now-row')).toHaveAttribute('aria-expanded', 'true')
  return row
}

const allReqs = async (m: Minbox) => (await api(m, 'GET', '/api/v3/requests?status=all')).requests as any[]

test('Now: a card for every open request across the agents; a question answers in one tap, an action with Got it; a Needs-you task opens', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const b = await startAgent(minbox, 'web-ui')
  const login = await task(minbox, a, 'Login redirect loop')
  const flaky = await task(minbox, b, 'Flaky e2e on CI')
  const copy = await task(minbox, b, 'Pricing page copy')
  const working = await task(minbox, a, 'Retry failed webhooks')
  const [q] = await ask(minbox, a, login.id, [
    { kind: 'question', title: 'Which session store should the fix use?', body: 'Sessions must survive the /callback redirect.', choices: [{ label: 'Redis', recommended: true, pros: ['Already in staging'] }, { label: 'Postgres', cons: ['Slower lookups'] }] },
  ])
  const [act] = await ask(minbox, b, flaky.id, [{ kind: 'action', title: 'Clear the CI cache' }])
  // Set to Needs you with nothing to answer.
  await asAgent(minbox, b, 'POST', '/api/agent/messages', { task_id: copy.id, task_status: 'needs_you', reason: 'Check /pricing on mobile', body: 'Deployed to staging. Check /pricing on mobile.' })
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: working.id, task_status: 'working', body: 'Writing the backoff tests.' })
  await page.goto(minbox.url)
  await expect(page.getByTestId('tab-home')).toContainText('Now')
  const now = page.getByTestId('phone-home')
  await expect(now.locator('h1')).toHaveText('Now')
  const cards = now.getByTestId('now-cards')
  await expect(cards.getByTestId('now-card')).toHaveCount(3)
  await expect(now.getByTestId('now-summary')).toContainText('3 need you')
  // A row: no border, no background; its state in a word and where it is from.
  const row = cards.locator(`[data-for-request="${q.id}"]`)
  await expect(row.getByTestId('now-row')).toContainText('Which session store should the fix use?')
  // The mark alone says it (its accessible name), no word on the row.
  await expect(row.getByTestId('now-row').getByRole('img', { name: 'Needs you', exact: true })).toHaveAttribute('title', 'Needs you')
  await expect(row.getByTestId('now-row')).not.toContainText('Needs you')
  await expect(row.getByTestId('now-row')).toContainText('api-server › Login redirect loop')
  const look = await row.getByTestId('now-row').evaluate((e) => ({ b: getComputedStyle(e).borderTopWidth, bg: getComputedStyle(e).backgroundColor }))
  expect(look.b).toBe('0px')
  expect(look.bg).toBe('rgba(0, 0, 0, 0)')
  const qc = (await unfold(page, q.id)).locator(`[data-request="${q.id}"]`)
  // The answers: full width, a thumb's height.
  const redis = qc.locator('[data-testid="cu-choice"][data-label="Redis"]')
  const box = (await redis.boundingBox())!
  expect(box.height).toBeGreaterThanOrEqual(44)
  expect(box.width).toBeGreaterThan(300)
  // The pros and cons behind Why?.
  await expect(qc).not.toContainText('Already in staging')
  await qc.getByTestId('cu-why').tap()
  await expect(qc).toContainText('Already in staging')
  await expect(qc).toContainText('Sessions must survive the /callback redirect.')
  await expect(cards.locator(`[data-task="${copy.id}"]`)).toContainText('Pricing page copy')
  // The task in progress under the cards.
  await expect(now.getByTestId('now-list').locator(`[data-testid="sb-task"][data-task="${working.id}"]`)).toBeVisible()
  // No answer bar anywhere.
  await expect(page.getByTestId('request-tray')).toHaveCount(0)
  await shot(page, 'now-home')

  // One tap answers, with the version the card showed.
  const sent: any[] = []
  page.on('request', (rq) => {
    if (rq.url().endsWith('/api/v3/requests/answer')) sent.push(rq.postDataJSON())
  })
  await redis.tap()
  await expect(qc).toHaveCount(0)
  expect(sent[0].answers[0]).toMatchObject({ id: q.id, selected: ['Redis'], version: q.version })
  expect((await allReqs(minbox)).find((x) => x.id === q.id)).toMatchObject({ status: 'answered', answer: { selected: ['Redis'] } })
  // Got it on the action.
  await (await unfold(page, act.id)).getByTestId('cu-gotit').tap()
  await expect(cards.locator(`[data-for-request="${act.id}"]`)).toHaveCount(0)
  expect((await allReqs(minbox)).find((x) => x.id === act.id)).toMatchObject({ status: 'answered' })
  // The Needs-you task opens in its agent's page.
  await cards.locator(`[data-for-task="${copy.id}"]`).getByTestId('now-task-open').tap()
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', copy.id)
})

test('Now: more than four cards fold behind "+N more"; nothing waiting says so', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await task(minbox, a, 'Many questions')
  await ask(
    minbox,
    a,
    t.id,
    [1, 2, 3, 4, 5, 6].map((i) => ({ kind: 'question', title: `Question ${i}?`, choices: [{ label: 'Yes' }, { label: 'No' }] })),
  )
  await page.goto(minbox.url)
  const cards = page.getByTestId('now-cards')
  await expect(cards).toHaveAttribute('data-count', '6')
  await expect(cards.getByTestId('now-card')).toHaveCount(4)
  await expect(page.getByTestId('now-more')).toHaveText('+2 more')
  await page.getByTestId('now-more').tap()
  await expect(cards.getByTestId('now-card')).toHaveCount(6)
  await page.getByTestId('now-less').tap()
  await expect(cards.getByTestId('now-card')).toHaveCount(4)
  // All answered elsewhere: the cards go on the server's events, and Now says nothing waits.
  const open = (await api(minbox, 'GET', '/api/v3/requests?status=open')).requests as any[]
  await api(minbox, 'POST', '/api/v3/requests/answer', { answers: open.map((r) => ({ id: r.id, selected: ['Yes'] })) })
  await expect(page.getByTestId('now-cards')).toHaveCount(0, { timeout: 5_000 })
  await expect(page.getByTestId('now-empty')).toHaveText('Nothing waiting on you')
})

test('a task: the dock above the reply box answers, then moves on to the next one elsewhere; Skip passes it; no answer bar', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const b = await startAgent(minbox, 'web-ui')
  const login = await task(minbox, a, 'Login redirect loop')
  const flaky = await task(minbox, b, 'Flaky e2e on CI')
  const docs = await task(minbox, b, 'Docs typo')
  const [q] = await ask(minbox, a, login.id, [{ kind: 'question', title: 'Which session store should the fix use?', choices: [{ label: 'Redis', recommended: true }, { label: 'Postgres' }, { label: 'In-memory' }] }])
  const [ap] = await ask(minbox, b, flaky.id, [{ kind: 'approval', title: 'Ship the CI fix today?' }])
  const [ac] = await ask(minbox, b, docs.id, [{ kind: 'action', title: 'Read the new docs page' }])
  await mockCatchup(page, ['Loop comes from the cookie being **dropped** on the /callback redirect.', 'Fix is ready; needs a session store.'])
  // Opened as a notification does: the request's link.
  await page.goto(minbox.url + `/#r=${q.id}`)
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', login.id)
  const dock = page.getByTestId('action-dock')
  await expect(dock).toHaveAttribute('data-request', q.id)
  await expect(dock.getByTestId('dock-count')).toHaveText('1 here · 2 more elsewhere')
  // Just above the reply box.
  const d = (await dock.boundingBox())!
  const c = (await page.getByTestId('task-composer').boundingBox())!
  expect(Math.abs(d.y + d.height - c.y)).toBeLessThanOrEqual(2)
  // No answer bar in the conversation.
  await expect(page.getByTestId('request-tray')).toHaveCount(0)
  await expect(page.getByTestId('answer-bar')).toHaveCount(0)
  // The Catch up card at the top: one line until tapped (then its points), folding again.
  const cu = page.getByTestId('phone-catchup')
  await expect(cu.getByTestId('cu-bullet')).toHaveCount(0)
  await expect(cu.getByTestId('phone-catchup-line')).toContainText('Loop comes from the cookie')
  await shot(page, 'task-dock')
  await cu.getByTestId('phone-catchup-toggle').tap()
  await expect(cu.getByTestId('cu-bullet')).toHaveCount(2)
  await cu.getByTestId('phone-catchup-toggle').tap()
  await expect(cu.getByTestId('cu-bullet')).toHaveCount(0)

  // Answered: the dock shows the next one waiting, of another task, answerable here.
  await dock.locator('[data-testid="cu-choice"][data-label="Redis"]').tap()
  await expect(dock).toHaveAttribute('data-next', 'true')
  await expect.poll(async () => (await allReqs(minbox)).find((x) => x.id === q.id)?.status).toBe('answered')
  const first = await dock.getAttribute('data-request')
  expect([ap.id, ac.id]).toContain(first)
  const other = first === ap.id ? ac.id : ap.id
  await expect(dock.getByTestId('dock-jump')).toContainText('web-ui ›')
  await shot(page, 'task-dock-next')
  // Skip: the one after it.
  await dock.getByTestId('dock-skip').tap()
  await expect(dock).toHaveAttribute('data-request', other)
  // A tap on "Next · …" opens its task, the dock showing it.
  const otherTask = other === ap.id ? flaky.id : docs.id
  await dock.getByTestId('dock-jump').tap()
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', otherTask)
  await expect(page.getByTestId('action-dock')).toHaveAttribute('data-request', other)
  await expect(page.getByTestId('action-dock')).not.toHaveAttribute('data-next', 'true')
  await page.getByTestId('action-dock').getByTestId(other === ap.id ? 'cu-approve' : 'cu-gotit').tap()
  await expect.poll(async () => (await allReqs(minbox)).find((x) => x.id === other)?.status).toBe('answered')
})

test('a long approval body in the dock folds to its first line; Details shows it whole (the dock scrolls), Approve stays reachable, the reply box stays', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await task(minbox, a, 'Migrate orders')
  const body = Array.from({ length: 12 }, (_, i) => `- Step ${i + 1}: ` + 'migrate the table, check the replica lag, then flip the flag. '.repeat(2)).join('\n') + '\n\nThe **last line** of the body.'
  const [ap] = await ask(minbox, a, t.id, [{ kind: 'approval', title: 'Run the orders migration on production?', body }])
  await mockCatchup(page, ['The migration waits on your sign-off.'])
  await page.goto(minbox.url + `/#v=task&k=${t.id}`)
  const dock = page.getByTestId('action-dock')
  await expect(dock).toHaveAttribute('data-request', ap.id)
  // Folded: the first line (no Markdown marks) and Details; Approve shows without a scroll.
  const peek = dock.getByTestId('cu-body-peek')
  await expect(peek).toContainText('Step 1: migrate the table')
  await expect(peek).not.toContainText('- Step')
  await expect(peek).toContainText('Details')
  await expect(dock.getByTestId('cu-confirm-body')).toHaveCount(0)
  await expect(dock.getByTestId('cu-approve')).toBeInViewport()
  expect((await dock.boundingBox())!.height).toBeLessThanOrEqual(844 * 0.35)
  // Details: the whole body (never clamped), the dock scrolling inside itself (35% of the screen at most).
  await peek.tap()
  const b = dock.getByTestId('cu-confirm-body')
  await expect(b.locator('li')).toHaveCount(12)
  expect(await b.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && getComputedStyle(e).maxHeight === 'none')).toBe(true)
  await expect(dock.getByTestId('cu-confirm-more')).toHaveCount(0)
  expect(await dock.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
  expect((await dock.boundingBox())!.height).toBeLessThanOrEqual(844 * 0.35 + 1)
  await expect(page.getByTestId('task-composer')).toBeInViewport()
  const approve = dock.getByTestId('cu-approve')
  await approve.scrollIntoViewIfNeeded()
  await expect(approve).toBeInViewport()
  await expect(b.locator('strong', { hasText: 'last line' })).toBeAttached()
  await shot(page, 'task-dock-long-body')
  await approve.tap()
  await expect(dock.getByTestId('cu-sent')).toBeVisible()
})

test('nothing stale: a request withdrawn goes from Now and the dock; an answer to a changed request (409) reloads and says so', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await task(minbox, a, 'Cookie policy')
  const [q, act] = await ask(minbox, a, t.id, [
    { kind: 'question', title: 'Which SameSite policy?', choices: [{ label: 'Lax' }, { label: 'Strict' }] },
    { kind: 'action', title: 'Rotate the staging key' },
  ])
  // The card's version is behind the server's (changed meanwhile, e.g. in another tab): the answer names
  // a version the server no longer has, which it refuses (409).
  let sent = 0
  await page.route(/\/api\/v3\/requests\/answer$/, async (route) => {
    const body = route.request().postDataJSON()
    sent++
    await route.continue({ postData: JSON.stringify({ ...body, answers: body.answers.map((x: any) => ({ ...x, version: (x.version ?? 1) + 50 })) }) })
  })
  await page.goto(minbox.url)
  const cards = page.getByTestId('now-cards')
  const qc = (await unfold(page, q.id)).locator(`[data-request="${q.id}"]`)
  await expect(qc).toHaveAttribute('data-version', String(q.version))
  await qc.locator('[data-testid="cu-choice"][data-label="Lax"]').tap()
  await expect(page.getByTestId('cu-changed')).toHaveText('This changed — refreshed')
  expect(sent).toBe(1)
  // Reloaded, still open (nothing was answered).
  await expect(qc).toHaveAttribute('data-version', String(q.version))
  expect((await allReqs(minbox)).find((x) => x.id === q.id)?.status).toBe('open')
  await page.unroute(/\/api\/v3\/requests\/answer$/)

  // The task: its dock shows the question; withdrawn by the agent, it goes (no stale card).
  await page.goto(minbox.url + `/#v=task&k=${t.id}`)
  const dock = page.getByTestId('action-dock')
  await expect(dock).toBeVisible()
  await expect(dock.getByTestId('dock-count')).toHaveText('1 of 2 here')
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'working', body: 'Never mind, I picked Lax.', requests: [] })
  await expect.poll(async () => (await allReqs(minbox)).find((x) => x.id === act.id)?.status).toBe('withdrawn')
  await expect(page.getByTestId('action-dock')).toHaveCount(0, { timeout: 5_000 })
  await page.getByTestId('tab-home').tap()
  await expect(page.getByTestId('now-cards')).toHaveCount(0)
  await expect(page.getByTestId('now-empty')).toBeVisible()
})

test('an auto question counts down on the card and in the dock; Wait for me stops it; the dock folds to a pill while typing', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await task(minbox, a, 'Retry cap')
  const [q] = await ask(minbox, a, t.id, [{ kind: 'question', title: 'Which retry cap?', auto: true, recommended_reason: 'Five covers a minute of outage', choices: [{ label: '5 tries', recommended: true }, { label: '10 tries' }] }])
  expect(q.auto_at).toBeTruthy()
  await page.goto(minbox.url)
  // The only one: its answers unfolded under its row.
  const card = page.getByTestId('now-cards').locator(`[data-for-request="${q.id}"]`)
  await expect(card.getByTestId('now-row')).toHaveAttribute('aria-expanded', 'true')
  await expect(card.getByTestId('cu-auto')).toContainText('5 tries')
  await expect(card.getByTestId('cu-countdown')).toHaveText(/^[0-5]:\d\d$/)
  await card.getByTestId('now-open').tap()
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', t.id)
  const dock = page.getByTestId('action-dock')
  await expect(dock.getByTestId('cu-auto')).toBeVisible()
  // Typing: a pill; a tap on it brings the card back.
  await page.getByTestId('task-composer').locator('textarea').tap()
  await expect(dock.getByTestId('dock-pill')).toBeVisible()
  await expect(dock.getByTestId('cu-question')).toHaveCount(0)
  await dock.getByTestId('dock-pill').tap()
  await expect(dock.getByTestId('cu-question')).toBeVisible()
  await dock.getByTestId('cu-wait').tap()
  await expect(dock.getByTestId('cu-auto')).toHaveCount(0)
  expect((await allReqs(minbox)).find((x) => x.id === q.id)).toMatchObject({ auto_stopped: true, status: 'open' })
})

test('Agents tab: the sidebar list (Agent / Status / Actions) above the agents by project', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await task(minbox, a, 'Login redirect loop')
  await ask(minbox, a, t.id, [{ kind: 'question', title: 'Which store?', choices: [{ label: 'Redis' }, { label: 'Postgres' }] }])
  await page.goto(minbox.url)
  await page.getByTestId('tab-agents').tap()
  const tree = page.getByTestId('phone-agents-tree')
  await expect(tree.getByTestId('sb-group')).toBeVisible()
  await expect(tree.locator(`[data-testid="sb-task"][data-task="${t.id}"]`)).toBeVisible()
  await expect(page.getByTestId('agents-by-project')).toBeVisible()
  await expect(page.locator(`[data-testid="agent-row"][data-session="${a.id}"]`)).toHaveCount(1)
  await shot(page, 'agents-tab')
  await tree.getByTestId('sb-group').locator('[data-value="actions"]').tap()
  await expect(tree.getByTestId('sb-action')).toHaveCount(1)
})
