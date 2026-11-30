// Requests: what an agent asks the person (a question, an approval, an action, a command) shows in a
// tray above the agent's composer and as cards on the Inbox (blocking ones in Needs you, the others in To read; the Inbox's detail answers them), answerable in place, one at a
// time (a pager ‹ 2/3 ›); the history keeps one short line per asking message. A task is needs you
// while a blocking request is open, and back to working once they are answered or withdrawn.
// REQUESTS_SHOTS=<dir> also saves screenshots (desktop light and dark, phone).
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { agentReply, api, asAgent, board, say, startAgent, taskNamed } from './v3'
import type { Page } from '@playwright/test'

// Most of these drive the tray above the composer; the pane on the right (the default on a wide
// window) has its own tests below, without this.
// The answer bar (tray / right pane) shows below a desktop's width: a desktop answers in the Catch up /
// Actions pane (v3-catchup-pane), so these run on a window just narrower than a desktop.
test.use({ requestsPlace: 'bottom', viewport: { width: 1050, height: 900 } })

const shots = process.env.REQUESTS_SHOTS

/** Saves the page (REQUESTS_SHOTS): light and dark on a desktop, light on a phone. */
async function shot(page: Page, name: string) {
  if (!shots) return
  const phone = page.viewportSize()!.width < 600
  for (const theme of phone ? (['light', 'dark'] as const) : (['light', 'dark'] as const)) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
    await page.waitForTimeout(100)
    await page.screenshot({ path: join(shots, `${name}-${phone ? 'phone' : 'desktop'}-${theme}.png`) })
  }
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
}

async function asked(minbox: any) {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the cache warmup')
  const t = await taskNamed(minbox, /Fix the cache warmup/i)
  await agentReply(minbox, a, /created a task/)
  await say(minbox, a, 'REQUESTS for the cache warmup')
  const m = await agentReply(minbox, a, /A few things before I ship/)
  await expect.poll(async () => (await board(minbox)).tasks.find((x: any) => x.id === t.id)?.status).toBe('needs_you')
  return { a, t, m }
}

test('the tray shows one request at a time; a pick moves on, ‹ goes back, the review sends', async ({ page, minbox }) => {
  const { a, t, m } = await asked(minbox)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const tray = page.getByTestId('request-tray')
  await expect(tray).toBeVisible()
  await expect(tray.getByTestId('request-tray-count')).toHaveText('5')
  // One request at a time: the pager says which, a dot per request.
  await expect(tray.getByTestId('request')).toHaveCount(1)
  await expect(tray.getByTestId('request-pos')).toHaveText('1/5')
  await expect(tray.getByTestId('request-dot')).toHaveCount(5)
  await expect(tray.getByTestId('request-meta')).toContainText('Question')
  await expect(tray.getByTestId('request-meta')).toContainText('Fix the cache warmup')
  // The tray sits just above the composer, compact, never more than 40% of the screen.
  const tb = (await tray.boundingBox())!
  const cb = (await page.getByTestId('composer').boundingBox())!
  expect(tb.y + tb.height).toBeLessThanOrEqual(cb.y + 1)
  expect(tb.height).toBeLessThanOrEqual(page.viewportSize()!.height * 0.4 + 1)
  // The message itself has no cards: one short line says what it asked.
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${m.id}"]`)
  await expect(msg.getByTestId('question')).toHaveCount(0)
  await expect(msg.getByTestId('run-commands')).toHaveCount(0)
  await expect(msg.getByTestId('request-ref')).toContainText('Asked 2 questions, 1 command, 1 action, 1 approval')
  await expect(msg.getByTestId('request-ref-open')).toBeVisible()
  await shot(page, 'tray-1of5')

  // A pick on a pick-one question moves on to the next request.
  await tray.getByTestId('choice').filter({ hasText: 'Postgres' }).click()
  await expect(tray.getByTestId('request-pos')).toHaveText('2/5')
  await expect(tray.getByTestId('request')).toHaveAttribute('data-kind', 'approval')
  await expect(tray.locator('[data-testid="request-dot"][data-answered="true"]')).toHaveCount(1)
  await expect(tray.getByTestId('answer-bar')).toContainText('1 of 4 answered')
  await shot(page, 'tray-2of5')
  // Approve moves on; Done on the last open action moves on (to the free-text one, then the command).
  await tray.getByText('Approve', { exact: true }).click()
  await expect(tray.getByTestId('request')).toHaveAttribute('data-kind', 'action')
  await tray.getByTestId('action-done').click()
  await expect(tray.getByTestId('request-pos')).toHaveText('4/5')
  await expect(tray.getByTestId('question-text-input')).toBeVisible()
  await expect(tray.getByTestId('request-meta')).toContainText('not blocking')
  await expect(tray.getByTestId('request')).toHaveAttribute('data-blocking', 'false')
  // ‹ goes back: the picks are kept; ←/→ page too.
  for (let i = 0; i < 3; i++) await tray.getByTestId('request-prev').click()
  await expect(tray.getByTestId('request-pos')).toHaveText('1/5')
  await expect(tray.getByRole('radio', { name: 'Postgres' })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(tray.getByTestId('request-pos')).toHaveText('2/5')
  await page.keyboard.press('ArrowLeft')
  await expect(tray.getByTestId('request-pos')).toHaveText('1/5')
  // Changing an answer (the key 1 picks the first choice) moves on to the next unanswered one.
  await page.keyboard.press('1')
  await expect(tray.getByTestId('request-pos')).toHaveText('4/5')
  // A free-text one moves on with Enter.
  await tray.getByTestId('question-text-input').fill('mention the cache')
  await tray.getByTestId('question-text-input').press('Enter')
  await expect(tray.getByTestId('request-pos')).toHaveText('5/5')
  await expect(tray.getByTestId('request')).toHaveAttribute('data-kind', 'command')
  // The command: Allow runs it at once, and moves on: nothing is left, the review, its Send focused.
  await tray.getByTestId('run-command-allow').click()
  await expect(tray.getByTestId('request-review')).toBeVisible()
  await expect(tray.getByTestId('request-pos')).toHaveText('Review')
  await expect(tray.getByTestId('request-review-item').first()).toContainText('SQLite')
  await expect(tray.getByTestId('request-review-item').nth(3)).toContainText('mention the cache')
  await expect(tray.getByTestId('answer-bar')).toContainText('4 of 4 answered')
  await expect(tray.getByTestId('requests-send')).toBeFocused()
  await shot(page, 'tray-review')
  // A review line goes back to its request; Send there sends them all.
  await tray.getByTestId('request-review-item').nth(1).click()
  await expect(tray.getByTestId('request-pos')).toHaveText(/^2\/[45]$/)
  await tray.getByTestId('requests-send').click()
  await expect(page.getByTestId('request-tray')).toHaveCount(0, { timeout: 15_000 })
  await agentReply(minbox, a, /carrying on/)
  const s = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
  const ans = s.messages.find((x: any) => x.author === 'user' && x.answers_for === m.id)
  expect(ans.body).toContain('## Answers to your questions')
  expect(ans.body).toContain('SQLite')
  expect(ans.body).toContain('mention the cache')
  expect(ans.body).toContain('- Done: Rotate the staging API key')
  await expect.poll(async () => (await board(minbox)).tasks.find((x: any) => x.id === t.id)?.status).toBe('working')
  await expect(msg.getByTestId('request-ref')).toHaveAttribute('data-open', '0')
  await expect(msg.getByTestId('request-ref-state')).toHaveText('all answered')
  await msg.getByTestId('request-ref-more').click()
  await expect(msg.getByTestId('request-ref-item')).toHaveCount(5)
})

test('Skip closes a request at once and the next one shows; withdrawn ones leave the tray', async ({ page, minbox }) => {
  const { a, t, m } = await asked(minbox)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const tray = page.getByTestId('request-tray')
  // Go to the free-text one (a dot) and skip it: the next one shows in its place, of 4.
  await tray.getByTestId('request-dot').nth(3).click()
  await expect(tray.getByTestId('request-pos')).toHaveText('4/5')
  await tray.getByTestId('skip-question').click()
  await expect(tray.getByTestId('request-dot')).toHaveCount(4)
  await expect(tray.getByTestId('request-pos')).toHaveText('4/4')
  await expect(tray.getByTestId('request')).toHaveAttribute('data-kind', 'command')
  for (let i = 0; i < 3; i++) await tray.getByTestId('request-prev').click()
  await expect(tray.getByTestId('request-pos')).toHaveText('1/4')
  // Accept recommended moves on; the agent withdraws the rest meanwhile: the tray goes.
  await tray.getByTestId('accept-recommended').click()
  await expect(tray.getByTestId('request-pos')).toHaveText('2/4')
  await say(minbox, a, 'WITHDRAW the cache warmup asks', [t.id])
  await expect(page.getByTestId('request-tray')).toHaveCount(0)
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${m.id}"]`)
  await msg.getByTestId('request-ref-more').click()
  await expect(msg.locator('[data-testid="request-ref-item"][data-status="skipped"]')).toContainText('release notes')
})

test('the Inbox shows each open request as a card (blocking in Needs you, the others in To read), with badges; one selected opens on the right and is answered there', async ({ page, minbox }) => {
  const { a, t } = await asked(minbox)
  await page.goto(`${minbox.url}/`)
  const needs = page.getByTestId('inbox-group-needs')
  const cards = needs.getByTestId('inbox-request-card')
  // No Requests section: a card per request, the blocking ones in Needs you (in the order asked), the
  // one the agent does not wait on in To read.
  await expect(cards).toHaveCount(4)
  await expect(page.getByTestId('inbox-requests')).toHaveCount(0)
  await expect(needs.getByTestId('inbox-group-count')).toHaveText('4')
  await expect(page.getByTestId('inbox-summary')).toContainText('4 need you · 1 to read')
  expect(await cards.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.kind + ':' + (e as HTMLElement).dataset.blocking))).toEqual(['question:true', 'approval:true', 'action:true', 'command:true'])
  const nb = page.getByTestId('inbox-group-read').getByTestId('inbox-request-card')
  await expect(nb).toHaveCount(1)
  await expect(nb).toHaveAttribute('data-blocking', 'false')
  await expect(nb.getByTestId('inbox-request-card-title')).toHaveText('Anything to add to the release notes?')
  await expect(nb.getByTestId('inbox-request-card-nb')).toHaveText('not blocking')
  await expect(page.getByTestId('inbox-group-read').getByTestId('inbox-group-count')).toHaveText('1')
  await expect(cards.nth(0).getByTestId('inbox-request-card-nb')).toHaveCount(0)
  // A card: the kind, the title, the agent and the task; a recommended answer is one tap away.
  const q = cards.nth(0)
  await expect(q.getByTestId('inbox-request-card-title')).toHaveText('Which database should the cache use?')
  await expect(q).toContainText('api')
  await expect(q.getByTestId('inbox-request-card-task')).toHaveText(t.title)
  await expect(q.getByRole('img', { name: 'Question' })).toBeVisible()
  await expect(q.getByTestId('inbox-request-accept')).toHaveText('SQLite')
  await expect(cards.nth(3).getByTestId('inbox-request-card-title')).toHaveText('echo cache-ready')
  // The task is here only for its requests: no card of its own.
  await expect(page.locator(`[data-testid="inbox-card"][data-task="${t.id}"]`)).toHaveCount(0)
  // The Inbox's badge (the agent's is on its row in the phone's Agents tab).
  await expect(page.getByTestId('inbox-badge-requests')).toHaveText('5')
  // A click selects that request (#k=<task>&r=<request>): its task on the right, that request open in its
  // requests (the recommendation picked), the reply box under them.
  const id0 = (await q.getAttribute('data-request'))!
  const id1 = (await cards.nth(1).getAttribute('data-request'))!
  await q.click()
  const d = page.getByTestId('inbox-detail')
  await expect(d).toHaveAttribute('data-request', id0)
  await expect(d).toHaveAttribute('data-task', t.id)
  await expect(page).toHaveURL(new RegExp(`k=${t.id}.*r=${id0}|r=${id0}.*k=${t.id}`))
  await expect(q).toHaveClass(/sel/)
  const rq = d.getByTestId('request-tray')
  await expect(rq.getByTestId('request')).toHaveCount(1)
  await expect(rq.getByTestId('request')).toHaveAttribute('data-kind', 'question')
  await expect(rq.getByTestId('question-card')).toHaveAttribute('data-state', 'Open')
  await expect(d.getByTestId('task-composer')).toBeVisible()
  await expect(d.getByTestId('inbox-open-task')).toBeVisible()
  await shot(page, 'inbox')
  // j / k step across the request rows; the requests show the one picked.
  await page.keyboard.press('j')
  await expect(d).toHaveAttribute('data-request', id1)
  await expect(rq.getByTestId('request')).toHaveAttribute('data-kind', 'approval')
  await page.keyboard.press('k')
  await expect(d).toHaveAttribute('data-request', id0)
  await expect(rq.getByTestId('request')).toHaveAttribute('data-kind', 'question')
  // Answered there: its row goes at once; the selection stays on the task.
  await rq.getByRole('radio', { name: 'Postgres' }).click()
  await rq.getByTestId('requests-send').click()
  await expect(cards).toHaveCount(3)
  await expect(page.locator(`[data-testid="inbox-request-card"][data-request="${id0}"]`)).toHaveCount(0)
  await expect(needs.getByTestId('inbox-group-count')).toHaveText('3')
  await expect(page.getByTestId('inbox-badge-requests')).toHaveText('4')
  await expect(d).toHaveAttribute('data-task', t.id)
  await expect(d).not.toHaveAttribute('data-request', /./)
  await expect(page).not.toHaveURL(/[#&]r=/)
  await expect(rq.getByTestId('request')).toHaveCount(1)
  // The agent withdraws the rest (its set is empty now): the cards go, and so does needs you.
  await say(minbox, a, 'WITHDRAW the cache warmup asks', [t.id])
  await expect(cards).toHaveCount(0)
  await expect(nb).toHaveCount(0)
  await expect(page.getByTestId('inbox-badge-requests')).toHaveCount(0)
  await expect.poll(async () => (await board(minbox)).tasks.find((x: any) => x.id === t.id)?.status).toBe('working')
  const rs = await api(minbox, 'GET', `/api/v3/requests?task=${t.id}&status=all`)
  expect(rs.requests.filter((r: any) => r.status === 'withdrawn')).toHaveLength(4)
})

test("the history's Open shows the request in the tray", async ({ page, minbox }) => {
  const { a, m } = await asked(minbox)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const tray = page.getByTestId('request-tray')
  await tray.getByTestId('request-tray-toggle').click()
  await expect(tray.getByTestId('request')).toHaveCount(0)
  await page.locator(`[data-testid="v3-message"][data-message-id="${m.id}"]`).getByTestId('request-ref-open').click()
  await expect(tray.getByTestId('request')).toHaveCount(1)
  await expect(tray.getByTestId('request-pos')).toHaveText('1/5')
})

/** An agent whose task asks n pick-one questions at once (the pane's list with many rows). */
async function askedMany(minbox: any, n: number) {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the cache warmup')
  const t = await taskNamed(minbox, /Fix the cache warmup/i)
  await agentReply(minbox, a, /created a task/)
  const requests = Array.from({ length: n }, (_, i) => ({ kind: 'question', title: `Cache setting ${i + 1}: which size should it use?`, choices: [{ label: 'Small' }, { label: 'Large' }] }))
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'needs_you', body: 'A few settings first.', requests })
  return { a, t }
}

test.describe('the pane on the right', () => {
  test.use({ requestsPlace: 'default' })

  test('the default on a wide window: the list on top, the request below; switched to the tray and kept; the checklist stays in the header', async ({ page, minbox }) => {
    const { a, t } = await asked(minbox)
    await api(minbox, 'PATCH', `/api/v3/tasks/${t.id}`, { steps: [{ text: 'Find the slow query', done: true }, { text: 'Warm the cache on boot', done: false }, { text: 'Ship it', done: false }] })
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    // Nothing chosen: the pane, not the tray.
    const side = page.getByTestId('request-side')
    await expect(side).toHaveAttribute('data-state', 'open')
    await expect(page.getByTestId('request-tray')).toHaveCount(0)
    await expect(side.getByTestId('request-tray-count')).toHaveText('5')
    await expect(side.getByTestId('request-pos')).toHaveText('1/5')
    await expect(side.getByTestId('task-checklist')).toHaveCount(0)
    // The header, then the list of all, then the pager and the current request.
    const rows = side.getByTestId('request-side-row')
    await expect(rows).toHaveCount(5)
    await expect(rows.nth(0)).toHaveAttribute('aria-current', 'step')
    const hb = (await side.locator('.rq-side-h').boundingBox())!
    const lb = (await side.getByTestId('request-side-all').boundingBox())!
    const cur = (await side.getByTestId('request-side-current').boundingBox())!
    expect(hb.y + hb.height).toBeLessThanOrEqual(lb.y + 1)
    expect(lb.y + lb.height).toBeLessThanOrEqual(cur.y + 1)
    expect((await side.getByTestId('request').boundingBox())!.y).toBeGreaterThan(lb.y + lb.height - 1)
    // Full height, on the right of the stream, beside the composer.
    const sb = (await side.boundingBox())!
    const cb = (await page.getByTestId('composer').boundingBox())!
    expect(sb.x).toBeGreaterThanOrEqual(cb.x + cb.width - 1)
    expect(sb.y + sb.height).toBeGreaterThan(cb.y + cb.height - 2)
    // A pick moves on: the next row is the selected one, the answered one has its dot.
    await side.getByRole('radio', { name: 'Postgres' }).click()
    await expect(side.getByTestId('request-pos')).toHaveText('2/5')
    await expect(rows.nth(1)).toHaveAttribute('aria-current', 'step')
    await expect(rows.nth(0)).toHaveAttribute('data-answered', 'true')
    await expect(rows.nth(0).locator('.rq-dot.on')).toHaveCount(1)
    // A row selects its page.
    await rows.nth(3).click()
    await expect(side.getByTestId('request-pos')).toHaveText('4/5')
    await expect(rows.nth(3)).toHaveAttribute('aria-current', 'step')
    await expect(side.getByTestId('question-text-input')).toBeVisible()
    await rows.nth(1).click()
    await expect(side.getByTestId('request-pos')).toHaveText('2/5')
    await shot(page, 'right-agent')
    // The task's own page: the checklist stays under the task's bar (its progress unfolds it), not in the pane.
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}&k=${t.id}`)
    await page.getByTestId('task-bar').getByTestId('task-progress').click()
    const card = page.getByTestId('task-steps')
    await expect(card).toBeVisible()
    await expect(card.getByTestId('task-checklist')).toBeVisible()
    await expect(card.getByTestId('task-checklist')).toContainText('Warm the cache on boot')
    await expect(side.getByTestId('task-checklist')).toHaveCount(0)
    await expect(side.getByTestId('request-pos')).toHaveText('2/5')
    await shot(page, 'right-task')
    // Collapse to a rail and back.
    await side.getByTestId('request-side-close').click()
    await expect(side).toHaveAttribute('data-state', 'rail')
    await side.getByTestId('request-side-open').click()
    await expect(side).toHaveAttribute('data-state', 'open')
    // To the bottom: the tray; a chosen bottom is kept across a reload; and back to the right.
    await side.getByTestId('requests-place').click()
    await expect(page.getByTestId('request-side')).toHaveCount(0)
    await expect(page.getByTestId('request-tray').getByTestId('request-pos')).toHaveText('2/5')
    await expect(card.getByTestId('task-checklist')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('request-tray')).toBeVisible()
    await expect(page.getByTestId('request-side')).toHaveCount(0)
    await page.getByTestId('request-tray').getByTestId('requests-place').click()
    await expect(page.getByTestId('request-side')).toHaveAttribute('data-state', 'open')
    await expect(page.getByTestId('request-tray')).toHaveCount(0)
  })

  test('many requests: the list scrolls in itself, and its selected row follows a pick that moves on', async ({ page, minbox }) => {
    const { a } = await askedMany(minbox, 12)
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    const side = page.getByTestId('request-side')
    await expect(side.getByTestId('request-tray-count')).toHaveText('12')
    await expect(side.getByTestId('request-pos')).toHaveText('1/12')
    const list = side.getByTestId('request-side-all')
    const rows = side.getByTestId('request-side-row')
    await expect(rows).toHaveCount(12)
    // A short list: at most ~40% of the pane, scrolling inside; the request below it.
    const sb = (await side.boundingBox())!
    const lb = (await list.boundingBox())!
    expect(lb.height).toBeLessThanOrEqual(sb.height * 0.4 + 1)
    const m = await list.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight, top: el.scrollTop }))
    expect(m.sh).toBeGreaterThan(m.ch)
    expect(m.top).toBe(0)
    expect((await side.getByTestId('request-side-current').boundingBox())!.y).toBeGreaterThanOrEqual(lb.y + lb.height - 1)
    // The pane itself does not scroll: only the list (and the request, when it is long).
    expect(await side.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
    // A pick moves on; the selected row follows and stays in view, the list scrolling to it.
    const inView = async (i: number) => {
      const r = (await rows.nth(i).boundingBox())!
      const l = (await list.boundingBox())!
      return r.y >= l.y - 1 && r.y + r.height <= l.y + l.height + 1
    }
    for (let i = 0; i < 10; i++) {
      await side.getByRole('radio', { name: 'Large' }).click()
      await expect(side.getByTestId('request-pos')).toHaveText(`${i + 2}/12`)
      await expect(rows.nth(i + 1)).toHaveAttribute('aria-current', 'step')
      await expect(rows.nth(i)).toHaveAttribute('data-answered', 'true')
      await expect.poll(() => inView(i + 1)).toBe(true)
    }
    expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await shot(page, 'right-many')
    // A row far up selects its page and scrolls back to it.
    await list.evaluate((el) => (el.scrollTop = 0))
    await rows.nth(0).click()
    await expect(side.getByTestId('request-pos')).toHaveText('1/12')
    await expect.poll(() => inView(0)).toBe(true)
  })

  test('a few requests: the whole list shows, no scrolling', async ({ page, minbox }) => {
    const { a } = await askedMany(minbox, 3)
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    const side = page.getByTestId('request-side')
    await expect(side.getByTestId('request-side-row')).toHaveCount(3)
    const list = side.getByTestId('request-side-all')
    expect(await list.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
    await shot(page, 'right-3')
  })

  test('a narrow window shows the tray, without the switch', async ({ page, minbox }) => {
    const { a } = await asked(minbox)
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    await expect(page.getByTestId('request-side')).toBeVisible()
    await page.setViewportSize({ width: 800, height: 800 })
    await expect(page.getByTestId('request-side')).toHaveCount(0)
    await expect(page.getByTestId('request-tray')).toBeVisible()
    await expect(page.getByTestId('request-tray').getByTestId('requests-place')).toHaveCount(0)
    // Wide enough for the switch, but the column has no room for the pane beside it: the tray too.
    await page.setViewportSize({ width: 1000, height: 800 })
    await expect(page.getByTestId('request-tray')).toBeVisible()
    await expect(page.getByTestId('request-side')).toHaveCount(0)
    await expect(page.getByTestId('request-tray').getByTestId('requests-place')).toHaveCount(0)
    // Back to its width: the pane again (nothing was chosen). (A desktop answers in the Actions pane.)
    await page.setViewportSize({ width: 1050, height: 900 })
    await expect(page.getByTestId('request-side')).toHaveAttribute('data-state', 'open')
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('the tray and the Inbox request rows on a phone', async ({ page, minbox }) => {
    const { a } = await asked(minbox)
    const noSideways = async (box: any) => {
      const s = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }))
      expect(s.s, 'no horizontal page scroll').toBeLessThanOrEqual(s.c)
      const b = (await box.boundingBox())!
      expect(b.x + b.width).toBeLessThanOrEqual(390)
    }
    // The Inbox: a row per request; a tap opens it full screen, answerable there.
    await page.goto(`${minbox.url}/`)
    const cards = page.getByTestId('inbox-group-needs').getByTestId('inbox-request-card')
    await expect(cards).toHaveCount(4)
    await noSideways(cards.first())
    await shot(page, 'inbox')
    await cards.first().tap()
    const rq = page.getByTestId('inbox-detail').getByTestId('request-tray')
    await expect(rq.getByTestId('request')).toHaveCount(1)
    await expect.poll(async () => Math.round((await page.getByTestId('inbox-detail').boundingBox())!.x)).toBe(0)
    await noSideways(page.getByTestId('inbox-detail'))
    await shot(page, 'inbox-detail')
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    const tray = page.getByTestId('request-tray')
    // Opening it in the Inbox picked nothing: the tray starts on the first question, still open.
    await expect(tray.getByTestId('request-pos')).toHaveText('1/5')
    await expect(tray.getByTestId('question-card').first()).toHaveAttribute('data-state', 'Open')
    await noSideways(tray)
    expect((await tray.boundingBox())!.height).toBeLessThanOrEqual(844 * 0.4 + 1)
    await shot(page, 'tray-1of5')
    await tray.getByRole('radio', { name: 'Postgres' }).tap()
    await expect(tray.getByTestId('request-pos')).toHaveText('2/5')
    await noSideways(tray)
    await shot(page, 'tray-2of5')
    await tray.getByText('Reject', { exact: true }).tap()
    await expect(tray.getByTestId('request-pos')).toHaveText('3/5')
    await tray.getByTestId('action-done').tap()
    await expect(tray.getByTestId('request-pos')).toHaveText('4/5')
    await tray.getByTestId('question-text-input').fill('nothing')
    await tray.getByTestId('request-next-page').tap()
    await expect(tray.getByTestId('request-pos')).toHaveText('5/5')
    await tray.getByTestId('run-command-deny').tap()
    await expect(tray.getByTestId('request-review')).toBeVisible()
    await noSideways(tray)
    await shot(page, 'tray-review')
    await tray.getByTestId('requests-send').tap()
    await expect(page.getByTestId('request-tray')).toHaveCount(0)
  })
})
