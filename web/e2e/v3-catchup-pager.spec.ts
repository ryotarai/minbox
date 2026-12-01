// The Catch up / Actions pane is height-locked (CatchupPane.tsx): the Catch up stays put at the top
// (whole, clamped with More only when the pane is short); the Actions below show one open request at a
// time: ‹ / › (and [ / ], ← / →) step through them, "2 of 5" says where, the list button jumps to any.
// An answer moves on to the next; one closed elsewhere moves to its neighbour and says so; a new one
// does not move the one shown.
import type { Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

test.use({ viewport: { width: 1500, height: 720 } })

async function mockCatchup(page: Page, bullets = ['**Three tasks** wait on you.', 'The webhook retries are half done.']) {
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets, status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
}

/** A task of the agent asking one question (each task its own, so they add up in the agent's pane). */
async function asks(m: Minbox, a: Agent, title: string) {
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  await asAgent(m, a, 'POST', '/api/agent/messages', {
    task_id: t.id,
    task_status: 'needs_you',
    body: 'One thing first.',
    requests: [{ kind: 'question', title: `${title}: which way?`, body: 'Some background on it.', choices: [{ label: 'This way' }, { label: 'That way' }] }],
  })
  let id = ''
  await expect.poll(async () => (id = ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).find((r) => r.task_id === t.id)?.id ?? '')).not.toBe('')
  return id
}

test('one request at a time: ‹ › step and stop at the ends, the list jumps, the keys page, an answer moves on', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const ids: string[] = []
  for (let i = 1; i <= 4; i++) ids.push(await asks(minbox, a, `Task ${i}`))
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const pane = page.getByTestId('catchup-pane')
  const card = pane.getByTestId('cu-question')
  const pos = pane.getByTestId('cu-pos')
  const prev = pane.getByTestId('cu-prev')
  const next = pane.getByTestId('cu-next')
  // One card, the oldest first; no "Live" label any more.
  await expect(card).toHaveCount(1)
  await expect(card).toContainText('Task 1: which way?')
  await expect(pos).toHaveText('1 of 4')
  await expect(pane.getByText('Live', { exact: true })).toHaveCount(0)
  await expect(prev).toHaveAttribute('aria-disabled', 'true')
  await expect(next).toHaveAttribute('aria-disabled', 'false')
  // The pane does not scroll as a whole.
  expect(await pane.evaluate((e) => getComputedStyle(e).overflowY)).toBe('hidden')

  // › / ‹.
  await next.click()
  await expect(pos).toHaveText('2 of 4')
  await expect(card).toContainText('Task 2: which way?')
  await prev.click()
  await expect(pos).toHaveText('1 of 4')
  await prev.click({ force: true }) // off at the first: no wrap
  await expect(pos).toHaveText('1 of 4')

  // The list: all four, the one shown checked; picking one jumps to it; Esc closes it.
  await pane.getByTestId('cu-list').click()
  const menu = pane.getByTestId('cu-list-menu')
  await expect(menu.getByTestId('cu-list-item')).toHaveCount(4)
  await expect(menu.getByTestId('cu-list-item').first()).toHaveAttribute('aria-checked', 'true')
  await expect(menu.getByTestId('cu-list-item').first()).toBeFocused()
  // The row: the request's title (its button) over the meta line (the kind, the task as a link).
  await expect(menu.getByTestId('cu-list-row').nth(2)).toContainText('Question')
  await expect(menu.getByTestId('cu-list-row').nth(2).getByTestId('request-task-link')).toHaveText('Task 3')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(pane.getByTestId('cu-list')).toBeFocused()
  await pane.getByTestId('cu-list').click()
  await menu.getByTestId('cu-list-item').nth(3).click()
  await expect(menu).toHaveCount(0)
  await expect(pos).toHaveText('4 of 4')
  await expect(card).toContainText('Task 4: which way?')
  await expect(next).toHaveAttribute('aria-disabled', 'true')

  // Keys while the pane has focus: [ and ← back, ] and → on; not while typing in a field.
  await pane.getByTestId('cu-list').focus()
  await page.keyboard.press('[')
  await expect(pos).toHaveText('3 of 4')
  await page.keyboard.press('ArrowLeft')
  await expect(pos).toHaveText('2 of 4')
  await page.keyboard.press(']')
  await expect(pos).toHaveText('3 of 4')
  await page.keyboard.press('ArrowRight')
  await expect(pos).toHaveText('4 of 4')
  await card.getByTestId('cu-add-note').click()
  await expect(card.getByTestId('cu-note')).toBeFocused()
  await page.keyboard.type('[x')
  await page.keyboard.press('ArrowLeft')
  await expect(pos).toHaveText('4 of 4')
  await expect(card.getByTestId('cu-note')).toHaveValue('[x')

  // Answered here (a pick-one choice: held 5 s, then sent): on to the next; at the last, the one before.
  await prev.click()
  await prev.click()
  await expect(pos).toHaveText('2 of 4')
  await card.locator('[data-testid="cu-choice"][data-label="This way"]').click()
  await expect(card.getByTestId('cu-sent')).toBeVisible()
  await expect(pos).toHaveText('2 of 3', { timeout: 15_000 })
  await expect(card).toContainText('Task 3: which way?')
  await expect(pane.getByTestId('cu-gone')).toHaveCount(0)
})

test('closed elsewhere: its neighbour shows with "Answered elsewhere"; a new one does not move the one shown; the last answered leaves the empty state', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const ids: string[] = []
  for (let i = 1; i <= 3; i++) ids.push(await asks(minbox, a, `Task ${i}`))
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const pane = page.getByTestId('catchup-pane')
  const card = pane.getByTestId('cu-question')
  const pos = pane.getByTestId('cu-pos')
  await expect(pos).toHaveText('1 of 3')
  await pane.getByTestId('cu-next').click()
  await expect(pos).toHaveText('2 of 3')

  // A new one: joins the end, the one shown stays.
  await asks(minbox, a, 'Task 4')
  await expect(pos).toHaveText('2 of 4')
  await expect(card).toContainText('Task 2: which way?')

  // The one shown answered elsewhere (the server's event): its neighbour, said once.
  await api(minbox, 'POST', '/api/v3/requests/answer', { answers: [{ id: ids[1], selected: ['That way'] }] })
  await expect(pos).toHaveText('2 of 3')
  await expect(card).toContainText('Task 3: which way?')
  await expect(pane.getByTestId('cu-gone')).toHaveText('Answered elsewhere')
  // Another one closed elsewhere (not the one shown): it stays, no note.
  await pane.getByTestId('cu-next').click()
  await expect(pane.getByTestId('cu-gone')).toHaveCount(0)
  await expect(card).toContainText('Task 4: which way?')
  await api(minbox, 'POST', '/api/v3/requests/answer', { answers: [{ id: ids[0], selected: ['That way'] }] })
  await expect(pos).toHaveText('2 of 2')
  await expect(card).toContainText('Task 4: which way?')
  await expect(pane.getByTestId('cu-gone')).toHaveCount(0)

  // Down to one: no pager. Answered here: the empty state.
  await api(minbox, 'POST', '/api/v3/requests/answer', { answers: [{ id: ids[2], selected: ['That way'] }] })
  await expect(card).toContainText('Task 4: which way?')
  await expect(pos).toHaveCount(0)
  await card.locator('[data-testid="cu-choice"][data-label="This way"]').click()
  await expect(pane.getByTestId('cu-actions-empty')).toBeVisible({ timeout: 15_000 })
  await expect(card).toHaveCount(0)
})

const LONG = Array.from({ length: 4 }, (_, i) => `Point ${i + 1}: ` + 'the webhook retries are half done and the queue drains slowly. '.repeat(3))

test('Catch up shows whole on a tall pane; on a short one it is clamped with More', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await asks(minbox, a, 'Task 1')
  await mockCatchup(page, LONG)
  await page.setViewportSize({ width: 1500, height: 1000 })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const pane = page.getByTestId('catchup-pane')
  const bullets = pane.getByTestId('cu-bullets')
  await expect(pane.getByTestId('cu-bullet')).toHaveCount(4)
  await expect(pane.getByTestId('cu-question')).toBeVisible()
  await expect(pane.getByTestId('cu-more')).toHaveCount(0)
  expect(await bullets.evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true)

  // Short: clamped to 40% of the pane, More shows it all; the request keeps the rest.
  await page.setViewportSize({ width: 1500, height: 520 })
  await expect(pane.getByTestId('cu-more')).toBeVisible()
  const ph = (await pane.boundingBox())!.height
  expect((await bullets.boundingBox())!.height).toBeLessThanOrEqual(ph * 0.4 + 1)
  await expect(pane.getByTestId('cu-question').getByRole('heading')).toBeInViewport()
  await pane.getByTestId('cu-more').click()
  expect(await bullets.evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true)
  await expect(pane.getByTestId('cu-more')).toHaveText('Less')

  // Tall again: whole, More gone.
  await pane.getByTestId('cu-more').click()
  await page.setViewportSize({ width: 1500, height: 1000 })
  await expect(pane.getByTestId('cu-more')).toHaveCount(0)
})

const LONG_BODY = Array.from({ length: 14 }, (_, i) => `- Step ${i + 1}: ` + 'migrate the table, check the replica lag, then flip the flag. '.repeat(2)).join('\n') + '\n\nThe **last line** of the body.'

test('an approval with a long body shows it whole (no More); the item scrolls and Approve / Reject stay reachable', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Migrate orders', session_id: a.id })
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'needs_you', body: 'Sign-off first.', requests: [{ kind: 'approval', title: 'Run the orders migration on production?', body: LONG_BODY }] })
  await mockCatchup(page)
  await page.setViewportSize({ width: 1500, height: 620 })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const pane = page.getByTestId('catchup-pane')
  const card = pane.getByTestId('cu-confirm')
  const body = card.getByTestId('cu-confirm-body')
  await expect(body.locator('li')).toHaveCount(14)
  // Whole: nothing cut inside the body, no More / Less.
  expect(await body.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && getComputedStyle(e).maxHeight === 'none')).toBe(true)
  await expect(card.getByTestId('cu-confirm-more')).toHaveCount(0)
  await expect(card.getByRole('button', { name: /^(More|Less)$/ })).toHaveCount(0)
  // Longer than the pane: the item scrolls (not the pane), the answers follow the body and come into reach.
  const scroller = pane.locator('.cu-scroll')
  expect(await scroller.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
  expect(await pane.evaluate((e) => getComputedStyle(e).overflowY)).toBe('hidden')
  const bodyBox = (await body.boundingBox())!
  const approve = card.getByTestId('cu-approve')
  expect((await approve.boundingBox())!.y).toBeGreaterThan(bodyBox.y + bodyBox.height - 1)
  await approve.scrollIntoViewIfNeeded()
  await expect(body.locator('strong', { hasText: 'last line' })).toBeAttached()
  await expect(approve).toBeInViewport()
  await expect(card.getByTestId('cu-reject')).toBeInViewport()
  await approve.click()
  await expect(card.getByTestId('cu-sent')).toBeVisible()
})

test("the pane's edge drags its width (kept across a reload; a double-click resets it)", async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await asks(minbox, a, 'Task 1')
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const width = async () => Math.round((await page.getByTestId('catchup-pane').boundingBox())!.width)
  await expect(page.getByTestId('catchup-pane')).toBeVisible()
  expect(await width()).toBe(360)
  const drag = async (dx: number) => {
    const e = (await page.getByTestId('catchup-resizer').boundingBox())!
    const x = e.x + e.width / 2
    await page.mouse.move(x, e.y + 200)
    await page.mouse.down()
    await page.mouse.move(x + dx / 2, e.y + 200, { steps: 4 })
    await page.mouse.move(x + dx, e.y + 200, { steps: 4 })
    await page.mouse.up()
  }
  await drag(100)
  await expect.poll(width).toBe(460)
  // Kept in this browser.
  await page.reload()
  await expect(page.getByTestId('catchup-pane')).toBeVisible()
  await expect.poll(width).toBe(460)
  // Never narrower than its minimum.
  await drag(-400)
  await expect.poll(width).toBe(280)
  // A double-click: back to the default.
  await page.getByTestId('catchup-resizer').dblclick()
  await expect.poll(width).toBe(360)
})

test('Other…: an answer of your own, sent with Send (pick-one: instead of a choice; multi: beside the ticks); the agent reads it', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const t = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Cache layer', session_id: a.id })
  await asAgent(minbox, a, 'POST', '/api/agent/messages', {
    task_id: t.id,
    task_status: 'needs_you',
    body: 'Two things.',
    requests: [
      { kind: 'question', title: 'Which cache?', choices: [{ label: 'In memory' }, { label: 'SQLite' }] },
      { kind: 'question', style: 'multi', title: 'Which queues?', choices: [{ label: 'email' }, { label: 'sms' }] },
    ],
  })
  let reqs: any[] = []
  await expect.poll(async () => (reqs = (await api(minbox, 'GET', '/api/v3/requests?status=open')).requests).length).toBe(2)
  const single = reqs.find((x) => /cache/.test(x.title))
  const multi = reqs.find((x) => /queues/.test(x.title))
  await mockCatchup(page)
  const sent: any[] = []
  page.on('request', (rq) => {
    if (rq.url().endsWith('/api/v3/requests/answer')) sent.push(rq.postDataJSON())
  })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const pane = page.getByTestId('catchup-pane')
  await expect(pane.getByTestId('cu-pos')).toHaveText(/ of 2$/)
  await pane.getByTestId('cu-list').click()
  await pane.locator(`[data-testid="cu-list-item"][data-request="${single.id}"]`).click()
  const q = pane.locator(`.cu-card[data-request="${single.id}"]`)
  // Pick-one: Other… opens a labelled field (focused); no choice looks picked; Send waits for text; no 5 s hold.
  await q.getByTestId('cu-other-open').click()
  await expect(q.getByTestId('cu-other-open')).toHaveAttribute('aria-pressed', 'true')
  const own = q.getByRole('textbox', { name: 'Your own answer' })
  await expect(own).toBeFocused()
  await expect(q.locator('[data-testid="cu-choice"][aria-pressed="true"]')).toHaveCount(0)
  await expect(q.getByTestId('cu-send')).toBeDisabled()
  await own.fill('Redis, we already run it')
  await own.press('ControlOrMeta+Enter')
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0].answers[0]).toMatchObject({ id: single.id, other: 'Redis, we already run it' })
  expect(sent[0].answers[0].selected ?? []).toEqual([])
  await expect(q.getByTestId('cu-sent')).toHaveCount(0)
  await expect
    .poll(async () => ((await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)).messages as any[]).some((m) => m.author === 'user' && /## Answers to your questions[\s\S]*Redis, we already run it/.test(m.body)))
    .toBe(true)

  // Multi (the one left): a tick and an own answer, together.
  const m = pane.locator(`.cu-card[data-request="${multi.id}"]`)
  await expect(m).toBeVisible()
  await m.locator('[data-label="email"]').click()
  await m.getByTestId('cu-other-open').click()
  await expect(m.getByTestId('cu-other-open')).toHaveAttribute('aria-checked', 'true')
  await expect(m.getByTestId('cu-other')).toBeFocused()
  await m.getByTestId('cu-other').fill('webhooks')
  await m.getByTestId('cu-send').click()
  await expect.poll(() => sent.length).toBe(2)
  expect(sent[1].answers[0]).toMatchObject({ id: multi.id, selected: ['email'], other: 'webhooks' })
  await expect(pane.getByTestId('cu-actions-empty')).toBeVisible()
})
