// A request carries its whole decision material: a question's choices show their pros (+) and cons (−)
// under each choice, in the stream's request card and in the task's (opened from the request's link), and a long Markdown body is shown
// whole (paragraphs, lists), not cut. REQUESTS_PROSCONS_SHOT=<file> saves the stream card (desktop, dark).
import { test, expect } from './fixtures'
import { asAgent, startAgent } from './v3'
import type { Page } from '@playwright/test'

// The answer bar (tray / right pane) shows only on a desktop window with no room for the Catch up /
// Actions pane (v3-catchup-pane; a phone or tablet answers in the dock, v3-phone-now), so these run with
// answerBar (the sidebar dragged wider) on a window just wider than a tablet.
test.use({ requestsPlace: 'bottom', answerBar: true, viewport: { width: 1100, height: 900 } })

const LONG_BODY = [
  'The API p99 latency is **840 ms** since Tuesday; 70% of it is session lookups in `internal/session/store.go` against Postgres.',
  '',
  'What was measured:',
  '',
  '- `GET /api/orders`: 840 ms p99, 120 ms p50',
  '- Postgres CPU at 85% during peaks',
  '- the 3 API replicas each hold their own connection pool',
  '',
  'The choice decides whether the release on Friday needs a new service in production.',
  '',
  'I recommend Redis: it is already running in staging and is the only option that is shared between the replicas. FINAL-LINE-OF-THE-BODY',
].join('\n')

async function seed(minbox: any) {
  const a = await startAgent(minbox, 'api')
  const t = await asAgent(minbox, a, 'POST', '/api/agent/tasks', { title: 'Speed up session lookups' })
  const out = await asAgent(minbox, a, 'POST', '/api/agent/messages', {
    task_id: t.task_id,
    task_status: 'needs_you',
    body: 'One decision before I change the session store.',
    requests: [
      {
        kind: 'question',
        title: 'Which store should hold the session cache?',
        body: LONG_BODY,
        choices: [
          { label: 'Redis', recommended: true, pros: ['p99 under 50 ms in staging', 'shared between the 3 replicas'], cons: ['one more service to run in production'] },
          { label: 'In-process LRU', description: 'a map per replica', pros: 'no new service', cons: ['lost on every deploy', 'not shared between the replicas'] },
        ],
      },
    ],
  })
  return { a, task: t.task_id as string, req: out.requests.created[0] as string }
}

async function checkCard(scope: ReturnType<Page['getByTestId']>) {
  const redis = scope.getByTestId('choice').filter({ hasText: 'Redis' })
  await expect(redis.getByTestId('choice-pros')).toContainText('p99 under 50 ms in staging')
  await expect(redis.getByTestId('choice-pros')).toContainText('shared between the 3 replicas')
  await expect(redis.getByTestId('choice-cons')).toContainText('one more service to run in production')
  const lru = scope.getByTestId('choice').filter({ hasText: 'In-process LRU' })
  await expect(lru.getByTestId('choice-pros')).toHaveText(/no new service/)
  await expect(lru.getByTestId('choice-cons').locator('.pc-i')).toHaveCount(2)
  // The body is whole Markdown: its list, its bold, its last line.
  const card = scope.getByTestId('question-card')
  await expect(card.locator('.md li')).toHaveCount(3)
  await expect(card.locator('.md strong')).toHaveText('840 ms')
  await expect(card).toContainText('FINAL-LINE-OF-THE-BODY')
}

test('pros and cons show under each choice in the stream and in the task view; a long body stays readable', async ({ page, minbox }) => {
  const { a, task, req } = await seed(minbox)

  // The stream: the request card above the composer.
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const tray = page.getByTestId('request-tray')
  await expect(tray.getByTestId('request')).toHaveCount(1)
  await checkCard(tray)
  // The last line of the body can be scrolled to and read (the tray scrolls; nothing is cut off).
  const last = tray.getByText(/FINAL-LINE-OF-THE-BODY/)
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()
  // The pros and cons read in the theme's colours: muted text, not the label's.
  const pc = tray.getByTestId('choice-pros').first()
  const [pcColor, labelColor] = await Promise.all([pc.evaluate((e) => getComputedStyle(e).color), tray.locator('.rq-ch-l').first().evaluate((e) => getComputedStyle(e).color)])
  expect(pcColor).not.toBe(labelColor)
  const shotPath = process.env.REQUESTS_PROSCONS_SHOT
  if (shotPath) {
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await page.waitForTimeout(150)
    await tray.getByTestId('question-card').scrollIntoViewIfNeeded()
    await tray.screenshot({ path: shotPath })
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
  }

  // The request opened from its link: its task in the agent's page, the same card in its requests.
  await page.goto(`${minbox.url}/#r=${req}`)
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', task)
  const d = page.getByTestId('request-tray')
  await expect(d.getByTestId('question-card')).toBeVisible()
  await checkCard(d)
})
