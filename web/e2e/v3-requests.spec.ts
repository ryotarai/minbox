// Requests: what an agent asks the person (a question, an approval, an action, a command) shows in a
// tray above the agent's composer and in the Inbox's Requests section, answerable in place; the
// history keeps one short line per asking message. A task is needs you while a blocking request is
// open, and back to working once they are answered or withdrawn.
// REQUESTS_SHOTS=<dir> also saves screenshots (desktop light and dark, phone).
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { agentReply, api, board, say, startAgent, taskNamed } from './v3'

const shots = process.env.REQUESTS_SHOTS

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

test('the tray answers requests in place; the history keeps a short line; the task leaves needs you', async ({ page, minbox }) => {
  const { a, t, m } = await asked(minbox)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const tray = page.getByTestId('request-tray')
  await expect(tray).toBeVisible()
  await expect(tray.getByTestId('request-tray-count')).toHaveText('5')
  await expect(tray.getByTestId('request')).toHaveCount(5)
  // The tray sits just above the composer.
  const tb = (await tray.boundingBox())!
  const cb = (await page.getByTestId('composer').boundingBox())!
  expect(tb.y + tb.height).toBeLessThanOrEqual(cb.y + 1)
  // The message itself has no cards: one short line says what it asked.
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${m.id}"]`)
  await expect(msg.getByTestId('question')).toHaveCount(0)
  await expect(msg.getByTestId('run-commands')).toHaveCount(0)
  await expect(msg.getByTestId('request-ref')).toContainText('Asked 2 questions, 1 command, 1 action, 1 approval')
  await expect(msg.getByTestId('request-ref-open')).toBeVisible()
  // A non-blocking one says so.
  await expect(tray.locator('[data-testid="request"][data-blocking="false"]')).toContainText('not blocking')
  if (shots) {
    await page.screenshot({ path: join(shots, 'tray-desktop-light.png') })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: join(shots, 'tray-desktop-dark.png') })
    await page.emulateMedia({ colorScheme: 'light' })
  }

  // Pick answers (drafts), then one Send.
  const db = tray.locator('[data-testid="request"]', { hasText: 'Which database should the cache use?' })
  await db.getByText('Postgres', { exact: true }).click()
  const ship = tray.locator('[data-testid="request"][data-kind="approval"]')
  await ship.getByText('Approve', { exact: true }).click()
  const act = tray.locator('[data-testid="request"][data-kind="action"]')
  await act.getByTestId('action-done').click()
  await expect(tray.getByTestId('answer-bar')).toContainText('3 of 4 answered')
  await tray.getByTestId('requests-send').click()
  await expect(tray.getByTestId('request')).toHaveCount(2)
  await agentReply(minbox, a, /carrying on/)
  const s = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
  const ans = s.messages.find((x: any) => x.author === 'user' && x.answers_for === m.id)
  expect(ans.body).toContain('## Answers to your questions')
  expect(ans.body).toContain('Postgres')
  expect(ans.body).toContain('- Done: Rotate the staging API key')
  // The command: Allow runs it, and its request closes.
  const cmd = tray.locator('[data-testid="request"][data-kind="command"]')
  await cmd.getByTestId('run-command-allow').click()
  await expect(tray.getByTestId('request')).toHaveCount(1)
  // Only the non-blocking one is left: the task is back to working.
  await expect.poll(async () => (await board(minbox)).tasks.find((x: any) => x.id === t.id)?.status).toBe('working')
  // Skip the last one: the tray goes, the history's line says how they ended.
  await tray.getByTestId('skip-question').click()
  await expect(page.getByTestId('request-tray')).toHaveCount(0)
  await expect(msg.getByTestId('request-ref')).toHaveAttribute('data-open', '0')
  await expect(msg.getByTestId('request-ref-state')).toHaveText('all answered')
  await msg.getByTestId('request-ref-more').click()
  await expect(msg.getByTestId('request-ref-item')).toHaveCount(5)
  await expect(msg.locator('[data-testid="request-ref-item"][data-status="skipped"]')).toContainText('release notes')
})

test('the Inbox lists the open requests in its Requests section, with badges; Send answers there', async ({ page, minbox }) => {
  const { a, t } = await asked(minbox)
  await page.goto(`${minbox.url}/`)
  const sec = page.getByTestId('inbox-requests')
  await expect(sec).toBeVisible()
  await expect(sec.getByTestId('inbox-requests-count')).toHaveText('5')
  await expect(sec.getByTestId('inbox-requests-agent')).toContainText('api')
  // Badges: the Inbox's and the agent's.
  await expect(page.getByTestId('inbox-badge-requests')).toHaveText('5')
  await expect(page.locator(`[data-testid="agent-row"][data-session="${a.id}"]`).getByTestId('agent-requests')).toHaveText('5')
  // The task's Needs you card counts its requests and says what it needs.
  const card = page.locator(`[data-testid="inbox-card"][data-task="${t.id}"]`)
  await expect(card).toHaveAttribute('data-col', 'needs')
  await expect(card.getByTestId('inbox-card-requests')).toHaveText('5 requests ↑')
  // The recommended choice is picked already (a draft): Send sends it.
  await expect(sec.getByTestId('answer-bar')).toContainText('1 of 4 answered')
  if (shots) {
    await page.screenshot({ path: join(shots, 'inbox-desktop-light.png') })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: join(shots, 'inbox-desktop-dark.png') })
    await page.emulateMedia({ colorScheme: 'light' })
  }
  await sec.getByTestId('requests-send').click()
  await expect(sec.getByTestId('inbox-requests-count')).toHaveText('4')
  await expect(page.getByTestId('inbox-badge-requests')).toHaveText('4')
  // The agent withdraws the rest (its set is empty now): the section goes, and so does needs you.
  await say(minbox, a, 'WITHDRAW the cache warmup asks', [t.id])
  await expect(page.getByTestId('inbox-requests')).toHaveCount(0)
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
  await expect(tray.getByTestId('request')).toHaveCount(5)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('the tray and the Inbox section on a phone', async ({ page, minbox }) => {
    const { a } = await asked(minbox)
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    const tray = page.getByTestId('request-tray')
    await expect(tray.getByTestId('request')).toHaveCount(5)
    if (shots) await page.screenshot({ path: join(shots, 'tray-phone.png') })
    await tray.locator('[data-testid="request"][data-kind="approval"]').getByText('Reject', { exact: true }).tap()
    await tray.getByTestId('requests-send').tap()
    await expect(tray.getByTestId('request')).toHaveCount(4)
    await page.goto(`${minbox.url}/`)
    await expect(page.getByTestId('inbox-requests')).toBeVisible()
    await expect(page.getByTestId('inbox-requests-count')).toHaveText('4')
    if (shots) await page.screenshot({ path: join(shots, 'inbox-phone.png') })
  })
})
