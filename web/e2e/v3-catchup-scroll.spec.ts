// The Catch up / Actions pane is height-locked and reads like the conversation (CatchupPane.tsx): the
// Catch up stays put at the top; only the Actions list scrolls; it opens at its bottom (the newest
// request last), stays pinned there as requests come and go while the person is at the bottom, and
// leaves a person who scrolled up where they are ("↓ N new" brings them down).
import type { Locator, Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

test.use({ viewport: { width: 1500, height: 720 } })

async function mockCatchup(page: Page) {
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets: ['**Three tasks** wait on you.', 'The webhook retries are half done.'], status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
}

/** A task of the agent asking one question (each task its own, so they add up in the agent's pane). */
async function asks(m: Minbox, a: Agent, title: string) {
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  await asAgent(m, a, 'POST', '/api/agent/messages', {
    task_id: t.id,
    task_status: 'needs_you',
    body: 'One thing first.',
    requests: [{ kind: 'question', title: `${title}: which way?`, body: 'Some background on it. '.repeat(6), choices: [{ label: 'This way' }, { label: 'That way' }] }],
  })
  let id = ''
  await expect.poll(async () => (id = ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).find((r) => r.task_id === t.id)?.id ?? '')).not.toBe('')
  return id
}

const gap = (s: Locator) => s.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)

test('only the Actions list scrolls: it opens at its bottom, stays pinned as requests come and go, and leaves a scrolled-up person where they are', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  for (let i = 1; i <= 6; i++) await asks(minbox, a, `Task ${i}`)
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const pane = page.getByTestId('catchup-pane')
  const list = pane.getByTestId('cu-actions-scroll')
  await expect(list.getByTestId('cu-question')).toHaveCount(6)
  // The pane itself does not scroll; the list does, and opens at its bottom, the newest last.
  expect(await pane.evaluate((e) => getComputedStyle(e).overflowY)).toBe('hidden')
  expect(await list.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
  await expect.poll(() => gap(list)).toBeLessThanOrEqual(2)
  await expect(list.getByTestId('cu-question').last()).toContainText('Task 6: which way?')
  // The Catch up stays where it is while the list scrolls.
  const cu = pane.getByTestId('cu-catchup')
  const y0 = (await cu.boundingBox())!.y
  await list.evaluate((e) => (e.scrollTop = 0))
  await expect(cu).toBeInViewport()
  expect((await cu.boundingBox())!.y).toBe(y0)
  await list.evaluate((e) => (e.scrollTop = e.scrollHeight))

  // A new one (the server's event): at the bottom, and the list follows it.
  await asks(minbox, a, 'Task 7')
  await expect(list.getByTestId('cu-question')).toHaveCount(7)
  await expect(list.getByTestId('cu-question').last()).toContainText('Task 7: which way?')
  await expect.poll(() => gap(list)).toBeLessThanOrEqual(2)
  // Answered at the bottom: still pinned there, no jump.
  await list.getByTestId('cu-question').last().locator('[data-testid="cu-choice"][data-label="This way"]').click()
  await expect(list.getByTestId('cu-question')).toHaveCount(6)
  await expect.poll(() => gap(list)).toBeLessThanOrEqual(2)

  // Scrolled up: a new one does not move the person; "↓ 1 new" brings them down.
  await list.evaluate((e) => (e.scrollTop = 0))
  await list.dispatchEvent('scroll')
  await asks(minbox, a, 'Task 8')
  await expect(list.getByTestId('cu-question')).toHaveCount(7)
  await expect(pane.getByTestId('cu-new-pill')).toHaveText('1 new')
  expect(await list.evaluate((e) => e.scrollTop)).toBe(0)
  await pane.getByTestId('cu-new-pill').click()
  await expect.poll(() => gap(list)).toBeLessThanOrEqual(2)
  await expect(pane.getByTestId('cu-new-pill')).toHaveCount(0)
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
