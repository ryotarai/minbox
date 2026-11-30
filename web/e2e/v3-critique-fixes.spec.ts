// Four fixes from a design critique of the desktop agent screen (web/src/v3):
//  1. "Needs you" is counted in one unit everywhere (needsYou.ts): each open request, plus each task set
//     to Needs you with none. A task with two questions is 2 in the sidebar's summary, on its agent's
//     badge, in the Actions view's summary, in the pane's head and on the phone's Now tab.
//  2. A status has four names (Needs you, Working, Blocked, Done); Blocked is coral wherever it shows; a
//     row's right-hand note is its checklist's progress, never the status again.
//  3. The recommended choice is marked only by its tag (not pre-selected); a one-click answer is held 5 s
//     with "Sent · Undo" (nothing is sent before), then sent; leaving the screen sends it at once. An
//     optional note goes with an answer (a pick-one choice then waits for Send). Approvals show their body
//     and Reject / Approve (held as well); the sidebar opens them instead of a "Got it".
//  4. Text roles reach 4.5:1 on bg, surface and the selected row in both themes; no text under 11 px and
//     no small control under 24 px tall in the sidebar's switch.
// CRITIQUE_SHOTS=<dir> saves screenshots (light and dark).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const SHOTS = process.env.CRITIQUE_SHOTS
async function shot(page: Page, name: string, themes: ('light' | 'dark')[] = ['light', 'dark']) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const th of themes) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), th)
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(SHOTS, `${name}-${th}.png`) })
  }
}

async function task(m: Minbox, a: Agent, title: string, steps?: string[]) {
  const t = (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string; title: string }
  if (steps) await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, { steps: steps.map((text, i) => ({ text, done: i === 0 })) })
  return t
}

async function ask(m: Minbox, a: Agent, taskId: string, requests: unknown[], body = 'Before I go on.') {
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: taskId, task_status: 'needs_you', body, requests })
  let out: any[] = []
  await expect.poll(async () => (out = ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).filter((r) => r.task_id === taskId)).length).toBe(requests.length)
  return out
}

async function mockCatchup(page: Page) {
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets: [], status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
}

/** Counts the answers POSTed from the page. */
function answers(page: Page) {
  const sent: any[] = []
  page.on('request', (rq) => {
    if (rq.method() === 'POST' && rq.url().endsWith('/api/v3/requests/answer')) sent.push(rq.postDataJSON())
  })
  return sent
}

const all = async (m: Minbox) => (await api(m, 'GET', '/api/v3/requests?status=all')).requests as any[]

const QUESTION = (title: string, rec = 'Lax') => ({
  kind: 'question',
  title,
  choices: [
    { label: 'Lax', recommended: rec === 'Lax', pros: ['Fixes the loop'], cons: ['Sent on top-level links'] },
    { label: 'Strict', recommended: rec === 'Strict' },
  ],
})

test('one unit: a task with two questions plus a Needs-you task with none is 3 everywhere (summary, agent badge, Actions, pane, phone Now)', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t1 = await task(minbox, a, 'Fix the Safari login loop')
  const t2 = await task(minbox, a, 'Pick a staging window')
  await ask(minbox, a, t1.id, [QUESTION('Which SameSite policy?'), QUESTION('Which cookie lifetime?', 'Strict')])
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t2.id, task_status: 'needs_you', reason: 'Say when staging is free', body: 'Tell me when staging is free.' })
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t2.id}`)).task.status).toBe('needs_you')
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const summary = page.getByTestId('sb-summary')
  await expect(summary.getByTestId('sb-summary-needs')).toHaveAttribute('data-n', '3')
  await expect(summary).toHaveAttribute('aria-label', /^3 need you: 2 questions, 1 task waiting on you/)
  const badge = page.locator(`[data-testid="sb-agent"][data-session="${a.id}"]`).getByTestId('sb-agent-needs')
  await expect(badge).toHaveText('? 3')
  await expect(badge).toHaveAttribute('aria-label', '3 need you: 2 questions, 1 task waiting on you')
  // The pane on the agent: 3; on the task with the two questions: 2.
  await expect(page.getByTestId('cu-actions-count')).toHaveText('3')
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t1.id}`)
  await expect(page.getByTestId('catchup-pane')).toHaveAttribute('data-target', t1.id)
  await expect(page.getByTestId('cu-actions-count')).toHaveText('2')
  // The Actions view's summary: the same 3.
  await page.getByTestId('sb-group').locator('[data-value="actions"]').click()
  await expect(page.getByTestId('sb-summary').getByTestId('sb-summary-needs')).toHaveAttribute('data-n', '3')
  // The phone: the Now tab's badge and its line.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/#')
  await expect(page.getByTestId('tab-home-badge')).toHaveText('3')
  await expect(page.getByTestId('now-summary')).toHaveText(/^3 need you/)
})

test('four status names; Blocked is coral; the right-hand note is the checklist, never the status', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const blocked = await task(minbox, a, 'Wait for the staging deploy', ['Open the PR', 'Deploy to staging', 'Verify'])
  const working = await task(minbox, a, 'Write the backoff', ['Find the queue', 'Write it'])
  const done = await task(minbox, a, 'Rotate the logs')
  await api(minbox, 'PATCH', `/api/v3/tasks/${blocked.id}`, { status: 'blocked' })
  await api(minbox, 'PATCH', `/api/v3/tasks/${done.id}`, { status: 'done' })
  void working
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  // Show every status (the default filter folds Blocked and Done away).
  await page.getByTestId('sb-filter').click()
  await page.getByTestId('sb-filter-all').click()
  await page.keyboard.press('Escape')
  const words = ['Needs you', 'Working', 'Blocked', 'Done']
  const rows = page.locator('[data-testid="sb-task"]')
  await expect(rows).toHaveCount(3)
  // The row says its status by its mark alone (its name for screen readers and its tooltip): one of the four.
  await expect(rows.getByTestId('sb-task-state')).toHaveCount(0)
  for (const w of await rows.getByTestId('sb-task-icon').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))) expect(words).toContain(w)
  for (const n of await rows.getByTestId('sb-task-ring').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))) expect(n).toMatch(/^\d+ of \d+ steps?$/)
  const brow = page.locator(`[data-testid="sb-task"][data-task="${blocked.id}"]`)
  await expect(brow.getByRole('img', { name: 'Blocked', exact: true })).toHaveAttribute('title', 'Blocked')
  await expect(brow.getByTestId('sb-task-ring')).toHaveAttribute('aria-label', '1 of 3 steps')
  await shot(page, 'sidebar-statuses')
  // Coral: its mark is --mb-danger, in both themes.
  for (const th of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), th)
    const [mark, danger] = await brow.evaluate((el) => {
      const p = document.createElement('span')
      p.style.color = 'var(--mb-danger)'
      document.body.appendChild(p)
      const d = getComputedStyle(p).color
      p.remove()
      return [getComputedStyle(el.querySelector('[data-testid="sb-task-icon"]')!).color, d]
    })
    expect(mark).toBe(danger)
  }
  // The filter's statuses and the Status view's heads use the same four (Unread and Later apart).
  await page.getByTestId('sb-filter').click()
  const opts = await page.getByTestId('sb-filter-menu').locator('.sb-fopt > span:last-child').allTextContents()
  expect(opts.slice(0, 4)).toEqual(words)
  await page.keyboard.press('Escape')
  await page.getByTestId('sb-group').locator('[data-value="status"]').click()
  for (const h of await page.getByTestId('sb-status-head').allTextContents()) expect(h.replace(/ · \d+$/, '')).toMatch(/^(Needs you|Working|Blocked|Done|Done · unread|Later)$/)
  await expect(page.locator('body')).not.toContainText('Waiting on others')
})

test('recommended is only a tag; one click holds the answer 5 s (Sent · Undo, nothing POSTed), Undo restores, then it goes after 5 s', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await task(minbox, a, 'Fix the Safari login loop')
  const [q] = await ask(minbox, a, t.id, [QUESTION('Which SameSite policy?')])
  await mockCatchup(page)
  const sent = answers(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  const card = page.getByTestId('catchup-pane').locator(`[data-request="${q.id}"]`)
  const lax = card.locator('[data-testid="cu-choice"][data-label="Lax"]')
  const strict = card.locator('[data-testid="cu-choice"][data-label="Strict"]')
  await expect(lax.getByTestId('cu-recommended')).toHaveText('Recommended')
  // Not pre-selected: the same border and fill as the other choice, not pressed.
  const look = (l: typeof lax) => l.evaluate((e) => [getComputedStyle(e).borderTopColor, getComputedStyle(e).backgroundColor].join('|'))
  expect(await look(lax)).toBe(await look(strict))
  await expect(lax).toHaveAttribute('aria-pressed', 'false')
  await shot(page, 'pane-question', ['light'])
  // One click: picked, "Sent · Undo", nothing POSTed for 4.5 s.
  const clicked = Date.now()
  await lax.click()
  await expect(lax).toHaveAttribute('aria-pressed', 'true')
  await expect(card.getByTestId('cu-sent')).toContainText('Sent')
  await expect(card.getByTestId('cu-undo')).toBeFocused()
  await expect(strict).toBeDisabled()
  await page.waitForTimeout(Math.max(0, 4_300 - (Date.now() - clicked)))
  expect(sent).toHaveLength(0)
  // Undo: back as it was, still open.
  await card.getByTestId('cu-undo').click()
  await expect(card.getByTestId('cu-sent')).toHaveCount(0)
  await expect(lax).toHaveAttribute('aria-pressed', 'false')
  await expect(lax).toBeFocused()
  await page.waitForTimeout(1_000)
  expect(sent).toHaveLength(0)
  expect((await all(minbox)).find((x) => x.id === q.id).status).toBe('open')
  // Again, and wait: it goes after 5 s (not before).
  const at = Date.now()
  await strict.click()
  await expect(card.getByTestId('cu-sent')).toBeVisible()
  await shot(page, 'pane-sent-undo')
  await expect.poll(() => sent.length, { timeout: 9_000 }).toBe(1)
  expect(Date.now() - at).toBeGreaterThanOrEqual(4_900)
  expect(sent[0].answers[0]).toMatchObject({ id: q.id, selected: ['Strict'], version: q.version })
  await expect(card).toHaveCount(0)
  expect((await all(minbox)).find((x) => x.id === q.id)).toMatchObject({ status: 'answered', answer: { selected: ['Strict'] } })
})

test('a held answer is sent at once when the person leaves; a request changed meanwhile is refused and reloaded', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const b = await startAgent(minbox, 'web-ui', 'other')
  const t = await task(minbox, a, 'Fix the Safari login loop')
  const [q1, q2] = await ask(minbox, a, t.id, [QUESTION('Which SameSite policy?'), QUESTION('Which cookie lifetime?')])
  await mockCatchup(page)
  const sent = answers(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  const pane = page.getByTestId('catchup-pane')
  await pane.locator(`[data-request="${q1.id}"] [data-testid="cu-choice"][data-label="Lax"]`).click()
  await expect(pane.getByTestId('cu-sent')).toBeVisible()
  // Leaves for another agent: sent at once, not lost.
  const at = Date.now()
  await page.goto(minbox.url + `/#v=agent&s=${b.id}`)
  await expect.poll(() => sent.length, { timeout: 4_000 }).toBe(1)
  expect(Date.now() - at).toBeLessThan(4_000)
  await expect.poll(async () => (await all(minbox)).find((x) => x.id === q1.id).status).toBe('answered')
  // Back: the other question, held; the agent restates it meanwhile (a new version): refused, reloaded.
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  await pane.locator(`[data-request="${q2.id}"] [data-testid="cu-choice"][data-label="Lax"]`).click()
  await expect(pane.getByTestId('cu-sent')).toBeVisible()
  await api(minbox, 'POST', '/api/v3/requests/answer', { answers: [{ id: q2.id, selected: ['Strict'] }] })
  await expect(pane.getByTestId('cu-changed')).toHaveText('This changed — refreshed', { timeout: 10_000 })
  expect((await all(minbox)).find((x) => x.id === q2.id).answer.selected).toEqual(['Strict'])
})

test('Add note: a pick-one choice then waits for Send (⌘↵ too); the note goes to the agent with the answer', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await task(minbox, a, 'Fix the Safari login loop')
  const [q, act] = await ask(minbox, a, t.id, [QUESTION('Which SameSite policy?'), { kind: 'action', title: 'Rotate the staging API key' }])
  await mockCatchup(page)
  const sent = answers(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  const card = page.getByTestId('catchup-pane').locator(`[data-request="${q.id}"]`)
  await card.getByTestId('cu-add-note').click()
  const note = card.getByTestId('cu-note')
  await expect(note).toBeFocused()
  await expect(card.getByText('Note for the agent')).toBeVisible()
  await note.fill('Keep the session short on Safari.')
  await card.locator('[data-testid="cu-choice"][data-label="Lax"]').click()
  await expect(card.locator('[data-testid="cu-choice"][data-label="Lax"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(card.getByTestId('cu-sent')).toHaveCount(0)
  await page.waitForTimeout(5_500)
  expect(sent).toHaveLength(0)
  await card.getByTestId('cu-send').click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0].answers[0]).toMatchObject({ id: q.id, selected: ['Lax'], note: 'Keep the session short on Safari.' })
  await expect.poll(async () => (await all(minbox)).find((x) => x.id === q.id).status).toBe('answered')
  // The agent reads it under its answer.
  await expect
    .poll(async () => ((await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)).messages as any[]).some((m) => m.author === 'user' && /## Answers to your questions[\s\S]*Note: Keep the session short on Safari\./.test(m.body)))
    .toBe(true)
  // An action's note, sent with ⌘↵ / Ctrl+↵.
  const ac = page.getByTestId('catchup-pane').locator(`[data-request="${act.id}"]`)
  await ac.getByTestId('cu-add-note').click()
  await ac.getByTestId('cu-note').fill('Rotated, new key in 1Password.')
  await ac.getByTestId('cu-note').press('ControlOrMeta+Enter')
  await expect.poll(() => sent.length).toBe(2)
  expect(sent[1].answers[0]).toMatchObject({ id: act.id, selected: ['Done'], note: 'Rotated, new key in 1Password.' })
})

test('an approval shows its body and Reject / Approve (held, Undo); the sidebar opens it instead of Got it', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await task(minbox, a, 'Ship the backoff')
  const [ap, act] = await ask(minbox, a, t.id, [
    { kind: 'approval', title: 'Ship the backoff to production today?', body: 'It retries **3 times** with jitter.\n\nRollback is one revert.' },
    { kind: 'action', title: 'Rotate the staging API key' },
  ])
  await mockCatchup(page)
  const sent = answers(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  const card = page.getByTestId('catchup-pane').locator(`[data-request="${ap.id}"]`)
  await expect(card.getByTestId('cu-confirm-body').locator('strong')).toHaveText('3 times')
  // Shown whole: the card scrolls in the pane, so no More / Less.
  await expect(card.getByTestId('cu-confirm-more')).toHaveCount(0)
  await expect(card.getByTestId('cu-reject')).toHaveText('Reject')
  await expect(card.getByTestId('cu-approve')).toHaveText('Approve')
  await expect(card.getByTestId('cu-gotit')).toHaveCount(0)
  // The sidebar's Actions view: no Got it on the approval (it opens the card), Got it on the action.
  await page.getByTestId('sb-group').locator('[data-value="actions"]').click()
  const line = page.locator(`[data-testid="sb-action"][data-request="${ap.id}"]`)
  await expect(line.getByTestId('sb-action-gotit')).toHaveCount(0)
  await expect(page.locator(`[data-testid="sb-action"][data-request="${act.id}"]`).getByTestId('sb-action-gotit')).toBeVisible()
  await line.getByTestId('sb-action-card').click()
  await expect(card).toBeVisible()
  // Reject: held, then ['Reject'] after the window.
  await card.getByTestId('cu-reject').click()
  await expect(card.getByTestId('cu-sent')).toBeVisible()
  await page.waitForTimeout(4_000)
  expect(sent).toHaveLength(0)
  await shot(page, 'pane-approval-held', ['light'])
  await expect.poll(() => sent.length, { timeout: 5_000 }).toBe(1)
  expect(sent[0].answers[0]).toMatchObject({ id: ap.id, selected: ['Reject'] })
  await expect.poll(async () => (await all(minbox)).find((x) => x.id === ap.id).answer?.selected).toEqual(['Reject'])
})

/** WCAG contrast of the token roles, computed in the page from the live CSS. */
async function ratios(page: Page) {
  return page.evaluate(() => {
    const probe = (prop: string, v: string) => {
      const p = document.createElement('div')
      p.style.setProperty(prop, v)
      document.body.appendChild(p)
      const c = getComputedStyle(p).getPropertyValue(prop)
      p.remove()
      return c.match(/[\d.]+/g)!.map(Number)
    }
    const over = (fg: number[], bg: number[]) => {
      const a = fg[3] ?? 1
      return [0, 1, 2].map((i) => fg[i]! * a + bg[i]! * (1 - a))
    }
    const lum = (c: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!)
    }
    const cr = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)]
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
    }
    const bg = probe('background-color', 'var(--mb-bg)')
    const surface = probe('background-color', 'var(--mb-surface)')
    const cur = probe('background-color', 'var(--mb-rowcur)')
    const grounds: Record<string, number[]> = { bg, surface, 'rowcur/surface': over(cur, surface), 'rowcur/bg': over(cur, bg) }
    const out: Record<string, number> = {}
    for (const role of ['fg', 'body', 'fg2', 'muted', 'subtle', 'faint', 'waitfg']) {
      const c = probe('color', `var(--mb-${role})`)
      for (const [g, v] of Object.entries(grounds)) out[`${role} on ${g}`] = cr(c, v)
    }
    const fill = (fg: string, b: string) => cr(probe('color', fg), probe('background-color', b))
    out['onwork on work (unread badge)'] = fill('var(--mb-onwork)', 'var(--mb-work)')
    out['onaccent on accent'] = fill('var(--mb-onaccent)', 'var(--mb-accent)')
    out['waitfg on 14% wait wash'] = cr(probe('color', 'var(--mb-waitfg)'), over(probe('background-color', 'color-mix(in srgb, var(--mb-wait) 14%, transparent)'), surface))
    out['danger on surface (Blocked)'] = fill('var(--mb-danger)', 'var(--mb-surface)')
    out['s-new on surface (New divider)'] = fill('var(--s-new)', 'var(--mb-surface)')
    return out
  })
}

test('contrast: every text role reaches 4.5:1 on bg, surface and a selected row (light and dark); small text and controls are big enough', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const t = await task(minbox, a, 'Fix the Safari login loop', ['One', 'Two'])
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
  await expect(page.getByTestId('sb-tree')).toBeVisible()
  const report: Record<string, Record<string, number>> = {}
  for (const th of ['light', 'dark'] as const) {
    await page.evaluate((x) => (document.documentElement.dataset.theme = x), th)
    const r = await ratios(page)
    report[th] = r
    for (const [k, v] of Object.entries(r)) expect.soft(v, `${th}: ${k} = ${v.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
  }
  console.log(JSON.stringify(report, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v), 1))
  await shot(page, 'sidebar')
  // No text under 11 px in the sidebar, the pane and the header; the sidebar's small controls are 24 px tall.
  const small = await page.evaluate(() => {
    const out: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('.v-sidebar *, .cu-pane *, .v-head *')) {
      if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue
      if (el.closest('[aria-hidden="true"]') || el.offsetParent === null) continue
      const fs = parseFloat(getComputedStyle(el).fontSize)
      if (fs < 11) out.push(`${el.className || el.tagName} ${fs}px`)
    }
    return out
  })
  expect(small).toEqual([])
  for (const id of ['sb-density', 'sb-group']) for (const b of await page.getByTestId(id).locator('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(24)
  expect((await page.getByTestId('sb-filter').boundingBox())!.height).toBeGreaterThanOrEqual(24)
})
