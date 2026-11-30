// Skip, the one way to decline a question (Ignore was merged into it): the card (in the request tray) has
// Skip and no Ignore. A click closes the question at once (it leaves the tray, the message's line reads
// skipped, the task has no open question)
// and the agent is told it was skipped, in words that let it go on with its own judgment. The task's
// status stays the agent's. Decision mode's Skip does the same, sent with the thread's answers.
import { test, expect } from './fixtures'
import { agentReply, api, board, openAsks, say, startAgent, taskNamed, tray } from './v3'

// These drive the request tray above the composer (the pane on the right is the default on a wide window).
// The answer bar shows below a desktop's width (a desktop answers in the Catch up / Actions pane).
test.use({ requestsPlace: 'bottom', viewport: { width: 1050, height: 900 } })

const TOLD = 'Skipped: the person chose not to answer this. Go on with your own judgment'

async function asked(minbox: any) {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  await say(minbox, a, 'ASK about the gauge deploy')
  const q = await agentReply(minbox, a, /One decision first/)
  await expect.poll(async () => (await board(minbox)).tasks.find((x: any) => x.id === t.id)?.open_questions).toBe(1)
  return { a, t, q }
}

/** The person's messages in the agent's stream that answer message id. */
async function answersTo(minbox: any, a: any, id: string): Promise<any[]> {
  const s = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
  return s.messages.filter((m: any) => m.author === 'user' && m.answers_for === id)
}

test('the card has one decline action, Skip: it closes the question at once and the agent is told', async ({ page, minbox }) => {
  const { a, t, q } = await asked(minbox)
  await page.goto(`${minbox.url}/#v=task&k=${t.id}`)
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${q.id}"]`)
  const block = tray(page).getByTestId('question')
  await expect(block).toHaveAttribute('data-open', 'true')
  await expect(block.getByTestId('skip-question')).toHaveCount(1)
  await expect(block.getByTestId('ignore-question')).toHaveCount(0)
  await expect(block.getByText('Ignore', { exact: true })).toHaveCount(0)

  // A note written before skipping goes with the skip.
  await block.getByTestId('add-note').click()
  await block.getByTestId('question-note').fill('your call')
  await block.getByTestId('skip-question').click()
  // It leaves the tray; the message's line says it was skipped.
  await expect(tray(page)).toHaveCount(0)
  await expect(msg.getByTestId('request-ref-state')).toHaveText('skipped')
  await expect.poll(async () => (await board(minbox)).tasks.find((x: any) => x.id === t.id)?.open_questions).toBe(0)
  expect(await openAsks(minbox, a)).toBe(0)
  // No Send needed: the skip went to the agent as an answer, with the words that tell it to go on.
  await expect.poll(async () => (await answersTo(minbox, a, q.id)).length).toBe(1)
  const [ans] = await answersTo(minbox, a, q.id)
  expect(ans.answers).toEqual([expect.objectContaining({ key: q.questions[0].key, skipped: true, note: 'your call' })])
  expect(ans.body).toContain(TOLD)
  expect(ans.body).toContain('Note: your call')
  await expect(page.getByTestId('answer-bar')).toHaveCount(0)
  // The status is the agent's: nothing in NEEDS YOU.
  await expect(page.getByTestId('board-badge')).toHaveCount(0)
})

test('Skip on an :::actions block skips the open items and tells the agent', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'TODOS for the release')
  const m = await agentReply(minbox, a, /Two things for you/)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${m.id}"]`)
  await expect(tray(page).getByTestId('action-item')).toHaveCount(2)
  await expect(tray(page).getByTestId('ignore-actions')).toHaveCount(0)
  // One checklist, one Skip: both items close together.
  await expect(tray(page).getByTestId('skip-actions')).toHaveCount(1)
  await tray(page).getByTestId('skip-actions').click()
  await expect(tray(page)).toHaveCount(0)
  await msg.getByTestId('request-ref-more').click()
  await expect(msg.locator('[data-testid="request-ref-item"][data-status="skipped"]')).toHaveCount(2)
  await expect.poll(async () => (await answersTo(minbox, a, m.id)).length).toBe(1)
  const [ans] = await answersTo(minbox, a, m.id)
  expect(ans.body).toContain('- Skipped: Restart the staging box')
  expect(ans.body).toContain('the person chose not to do these')
  expect(await openAsks(minbox, a)).toBe(0)
})

test('Decision mode: Skip sends the skip to the agent', async ({ page, minbox }) => {
  const { a, t, q } = await asked(minbox)
  await api(minbox, 'PUT', '/api/settings', { decision_mode: true })
  // The Agents screen keeps the sidebar beside it at this width (on an agent it folds away).
  await page.goto(`${minbox.url}/#v=agents`)
  await page.getByTestId('open-decide').click()
  await expect(page.getByTestId('decide')).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Decide' }).getByText('Which region should it deploy to?')).toBeVisible()
  await expect(page.getByTestId('decide-skip')).toHaveCount(1)
  await expect(page.getByText('Ignore', { exact: true })).toHaveCount(0)
  await page.getByTestId('decide-skip').click()
  await expect(page.getByText('All decided.')).toBeVisible()
  await expect.poll(async () => (await answersTo(minbox, a, q.id)).length).toBe(1)
  const [ans] = await answersTo(minbox, a, q.id)
  expect(ans.answers).toEqual([expect.objectContaining({ key: q.questions[0].key, skipped: true })])
  expect(ans.body).toContain(TOLD)
  await expect.poll(async () => (await board(minbox)).tasks.find((x: any) => x.id === t.id)?.open_questions).toBe(0)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('the card has Skip (and no Ignore) on a phone', async ({ page, minbox }) => {
    const { a, q } = await asked(minbox)
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    const block = tray(page).getByTestId('question')
    await expect(block.getByTestId('ignore-question')).toHaveCount(0)
    await block.getByTestId('skip-question').tap()
    await expect(page.locator(`[data-testid="v3-message"][data-message-id="${q.id}"]`).getByTestId('request-ref-state')).toHaveText('skipped')
    await expect.poll(async () => openAsks(minbox, a)).toBe(0)
    await expect.poll(async () => (await answersTo(minbox, a, q.id)).length).toBe(1)
  })
})
