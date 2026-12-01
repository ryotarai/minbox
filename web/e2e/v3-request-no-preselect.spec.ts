// A question's recommended choice is only a marker: nothing is picked until the person picks. In the
// stream's tray, in a task's (opened from the request's link), for a request of no task, and on a phone the
// question opens with no choice checked, the Recommended mark shows, and there is no Send until a pick;
// the answer sent is the person's pick. A reload keeps it unpicked (no draft is written for them).
import { test, expect } from './fixtures'
import { api, asAgent, startAgent } from './v3'
import type { Locator } from '@playwright/test'

// The answer bar (tray / right pane) shows only on a desktop window with no room for the Catch up /
// Actions pane (v3-catchup-pane; a phone or tablet answers in the dock, v3-phone-now), so these run with
// answerBar (the sidebar dragged wider) on a window just wider than a tablet.
test.use({ requestsPlace: 'bottom', answerBar: true, viewport: { width: 1100, height: 900 } })

const REQS = [
  {
    kind: 'question',
    title: 'Which store should hold the session cache?',
    choices: [{ label: 'Redis', recommended: true }, { label: 'In-process LRU' }],
  },
  {
    kind: 'question',
    style: 'multi',
    title: 'Which regions get it first?',
    choices: ['Tokyo', 'Oregon', 'Frankfurt'],
    recommended: 'Tokyo',
  },
]

async function seed(minbox: any, withTask = true) {
  const a = await startAgent(minbox, 'api')
  const t = withTask ? await asAgent(minbox, a, 'POST', '/api/agent/tasks', { title: 'Speed up session lookups' }) : null
  const out = await asAgent(minbox, a, 'POST', '/api/agent/messages', {
    ...(t ? { task_id: t.task_id } : {}),
    task_status: 'needs_you',
    body: 'Two decisions before I change the session store.',
    requests: REQS,
  })
  return { a, task: (t?.task_id ?? '') as string, reqs: out.requests.created as string[] }
}

/** The current question: no choice checked, Recommended marked, no Send. */
async function unpicked(scope: Locator, label: string) {
  const card = scope.getByTestId('question-card')
  await expect(card).toBeVisible()
  await expect(card).toHaveAttribute('data-state', 'Open')
  await expect(card.getByTestId('choice').first()).toBeVisible()
  await expect(card.locator('[data-testid="choice"][aria-checked="true"]')).toHaveCount(0)
  await expect(card.getByTestId('choice').filter({ hasText: label }).locator('.rq-rec')).toHaveText('Recommended')
  await expect(scope.getByTestId('answer-bar')).toHaveCount(0)
  await expect(scope.getByTestId('requests-send')).toHaveCount(0)
}

async function answers(minbox: any, a: any) {
  const st = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
  return st.messages.filter((m: any) => m.author === 'user').flatMap((m: any) => m.answers ?? [])
}

test('the stream tray: nothing picked until the person picks; Send sends their pick', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(`${minbox.url}/#v=agent&s=${s.a.id}`)
  const tray = page.getByTestId('request-tray')
  await unpicked(tray, 'Redis')
  await page.reload()
  await unpicked(tray, 'Redis')
  // The second page (multi, recommended by label) is unpicked too.
  await tray.getByTestId('request-next').click()
  await unpicked(tray, 'Tokyo')
  await tray.getByTestId('choice').filter({ hasText: 'Oregon' }).click()
  await expect(tray.getByTestId('answer-bar')).toContainText('1 of 2 answered')
  await tray.getByTestId('requests-send').click()
  await expect.poll(async () => (await answers(minbox, s.a)).map((x: any) => x.selected)).toEqual([['Oregon']])
})

test('a task request opened from its link: nothing picked; a pick is needed to send', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(`${minbox.url}/#r=${s.reqs[0]}`)
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', s.task)
  const d = page.getByTestId('request-tray')
  await unpicked(d, 'Redis')
  await page.reload()
  await unpicked(d, 'Redis')
  await d.getByTestId('choice').filter({ hasText: 'In-process LRU' }).click()
  await expect(d.getByTestId('requests-send')).toBeVisible()
  await d.getByTestId('requests-send').click()
  await expect.poll(async () => (await answers(minbox, s.a)).map((x: any) => x.selected)).toEqual([['In-process LRU']])
})

test('a request of no task (the stream\'s tray): nothing picked', async ({ page, minbox }) => {
  const s = await seed(minbox, false)
  await page.goto(`${minbox.url}/#v=agent&s=${s.a.id}`)
  const d = page.getByTestId('request-tray')
  await unpicked(d, 'Redis')
  await d.getByTestId('choice').filter({ hasText: 'Redis' }).click()
  await expect(d.getByTestId('requests-send')).toBeVisible()
})

test('Accept recommended stays an explicit pick', async ({ page, minbox }) => {
  const s = await seed(minbox)
  await page.goto(`${minbox.url}/#v=agent&s=${s.a.id}`)
  const tray = page.getByTestId('request-tray')
  await unpicked(tray, 'Redis')
  await tray.getByTestId('accept-recommended').click()
  await expect(tray.getByTestId('answer-bar')).toContainText('1 of 2 answered')
  await tray.getByTestId('requests-send').click()
  await expect.poll(async () => (await answers(minbox, s.a)).map((x: any) => x.selected)).toEqual([['Redis']])
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  // A phone answers in the dock above the reply box: its choices are buttons, none of them on.
  test("opened from the home's dock: nothing picked", async ({ page, minbox }) => {
    const s = await seed(minbox)
    await page.goto(minbox.url)
    const home = page.getByTestId('action-dock')
    await expect(home.locator('[data-testid="cu-choice"].on')).toHaveCount(0)
    if ((await home.getAttribute('data-request')) !== s.reqs[0]) {
      await home.getByTestId('cu-list').tap()
      await home.locator(`[data-testid="cu-list-item"][data-request="${s.reqs[0]}"]`).tap()
    }
    await home.getByTestId('request-open').tap()
    await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', s.task)
    const d = page.getByTestId('action-dock')
    await expect(d).toHaveAttribute('data-request', s.reqs[0])
    await expect(d.getByTestId('cu-choice')).not.toHaveCount(0)
    await expect(d.locator('[data-testid="cu-choice"].on')).toHaveCount(0)
  })
})
