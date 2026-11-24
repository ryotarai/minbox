// What the person sends stays where they sent it, provisional (its header says so in words) until the
// agent files it: in a task's view, a message sent about the task says "waiting for <agent>" until the
// agent has taken it (and,
// moved to another task by the agent, leaves a line naming it); one sent without the task waits there
// ("waiting for … to place it") until the agent links it, then it is in its task like any other.
// In the stream, a message just sent in no task says it waits until the agent links it.
// (Client-side only: the provisional state is for what this tab sent; a reload forgets it.)
// No unexplained marks: no dotted line or border beside a provisional message, only words.
// The agent here does not answer by itself (FAKE_AGENT=0): the test is the agent, through its API.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Route } from '@playwright/test'
import { test, expect } from './fixtures'
import { api, startAgent, type Agent } from './v3'

/** The agent API, as the agent's mod calls it (its session's token). */
async function as(m: any, a: Agent, method: string, path: string, body?: unknown): Promise<any> {
  const db = readdirSync(m.dataDir).find((f) => f.endsWith('.db'))!
  const token = execFileSync('sqlite3', [join(m.dataDir, db)], { input: `.timeout 5000\nSELECT token FROM sessions WHERE id='${a.id}';\n` }).toString().trim()
  const r = await fetch(m.url + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? JSON.parse(text) : null
}

/** The id of the person's message with these words in the agent's stream. */
async function sentId(m: any, a: Agent, words: string): Promise<string> {
  let id = ''
  await expect
    .poll(async () => {
      const s = await api(m, 'GET', `/api/v3/sessions/${a.id}/stream`)
      id = s.messages.find((x: any) => x.author === 'user' && x.words === words)?.id ?? ''
      return id
    })
    .not.toBe('')
  return id
}

const quiet = { env: { FAKE_AGENT: '0' } }

/** A provisional message: marked, and its state in words in the header ("Sending…", "not sent",
 *  "waiting for <agent>", or the "waiting for … to place it in a task" badge). Never a dotted line or
 *  border (once an unexplained mark beside the text). */
async function expectTentative(msg: Locator, yes = true) {
  const dotted = () =>
    msg.evaluate((el) =>
      [el, ...el.querySelectorAll('*')].some((x) => {
        const s = getComputedStyle(x)
        return [s.borderLeftStyle, s.borderTopStyle, s.borderRightStyle, s.borderBottomStyle].includes('dotted')
      }),
    )
  if (!yes) {
    await expect(msg).not.toHaveAttribute('data-tentative', '')
    await expect(msg.getByTestId('send-state')).toHaveCount(0)
    expect(await dotted()).toBe(false)
    return
  }
  await expect(msg).toHaveAttribute('data-tentative', '')
  await expect(msg.locator('[data-testid="send-state"]:visible, [data-testid="unplaced"]:visible').first()).toBeVisible()
  expect(await dotted()).toBe(false)
}

test('a task view: what is sent stays; sent without the task it waits there until the agent files it', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api', 'proj', quiet)
  const t = await as(minbox, a, 'POST', '/api/agent/tasks', { title: 'Fix the gauge' })
  const other = await as(minbox, a, 'POST', '/api/agent/tasks', { title: 'Rotate the keys' })
  await as(minbox, a, 'POST', '/api/agent/messages', { body: 'Looking at the gauge.', task_id: t.task_id, task_status: 'working' })
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}&k=${t.task_id}`)
  const col = page.getByTestId('task-column')
  const box = col.getByTestId('task-composer')
  const text = box.getByTestId('composer-text')

  // Send (about the task): it shows at once and stays, "waiting for api" until the agent has taken it.
  await text.fill('use the shorter wording')
  await box.getByTestId('composer-send').click()
  const said = col.getByTestId('v3-message').filter({ hasText: 'use the shorter wording' })
  await expect(said).toHaveCount(1)
  await page.waitForTimeout(2500)
  await expect(said).toHaveCount(1)
  await expect(said).not.toContainText('Sending…')
  await expectTentative(said)
  await expect(said.getByTestId('send-state')).toHaveText('waiting for api')
  await expect(said.getByTestId('send-state')).toHaveAttribute('data-state', 'sent')
  // The agent answers in the task: an ordinary message, no label.
  await as(minbox, a, 'POST', '/api/agent/messages', { body: 'Shorter it is.', task_id: t.task_id, task_status: 'working' })
  await expectTentative(said, false)

  // Send without task: it waits here, dimmed, until the agent files it.
  await text.fill('also, the dial is upside down')
  await box.getByTestId('composer-send-untagged').click()
  const waiting = col.getByTestId('sent-pending').filter({ hasText: 'also, the dial is upside down' })
  await expect(waiting).toHaveCount(1)
  await expect(waiting.getByTestId('unplaced')).toContainText('waiting for api to place it in a task')
  await expectTentative(waiting.getByTestId('v3-message'))
  await page.waitForTimeout(2500)
  await expect(waiting).toHaveCount(1)
  // The agent files it under this task: it is one of the task's messages now, not waiting.
  const dial = await sentId(minbox, a, 'also, the dial is upside down')
  await as(minbox, a, 'PATCH', `/api/agent/tasks/${t.task_id}`, { message_ids: [dial] })
  await expect(waiting).toHaveCount(0)
  await expect(col.locator(`[data-testid="v3-message"][data-message-id="${dial}"]`)).toBeVisible()
  await expect(col.locator(`[data-testid="v3-message"][data-message-id="${dial}"]`).getByTestId('unplaced')).toHaveCount(0)
  await expectTentative(col.locator(`[data-testid="v3-message"][data-message-id="${dial}"]`), false)

  // Sent without the task and filed under another one: a line here names it (and opens it).
  await text.fill('when do the keys expire?')
  await box.getByTestId('composer-send-untagged').click()
  await expect(col.getByTestId('sent-pending').filter({ hasText: 'when do the keys expire?' })).toHaveCount(1)
  const keys = await sentId(minbox, a, 'when do the keys expire?')
  await as(minbox, a, 'PATCH', `/api/agent/tasks/${other.task_id}`, { message_ids: [keys] })
  const moved = col.locator(`[data-testid="sent-moved"][data-message-id="${keys}"]`)
  await expect(moved).toContainText('moved to task: Rotate the keys')
  await expect(col.getByTestId('sent-pending')).toHaveCount(0)

  // Sent about this task, then moved by the agent to another one: not gone without a word.
  const shorter = await sentId(minbox, a, 'use the shorter wording')
  await as(minbox, a, 'POST', '/api/agent/tasks', { title: 'Reword the labels', message_ids: [shorter] })
  await expect(said).toHaveCount(0)
  await expect(col.locator(`[data-testid="sent-moved"][data-message-id="${shorter}"]`)).toContainText('moved to task: Reword the labels')
  await col.locator(`[data-testid="sent-moved"][data-message-id="${keys}"]`).getByTestId('task-link').getByRole('button').click()
  await expect(page.getByTestId('task-card-title')).toContainText('Rotate the keys')
})

test('the stream: a message just sent in no task says it waits until the agent files it', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api', 'proj', quiet)
  const t = await as(minbox, a, 'POST', '/api/agent/tasks', { title: 'Fix the gauge' })
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const stream = page.getByTestId('stream-view')
  await stream.getByTestId('composer-text').fill('is the gauge fixed yet?')
  await stream.getByTestId('composer-send').click()
  const msg = stream.getByTestId('v3-message').filter({ hasText: 'is the gauge fixed yet?' })
  await expect(msg).toHaveCount(1)
  await expect(msg.getByTestId('unplaced')).toContainText('waiting for api to place it in a task')
  await expectTentative(msg)
  await page.waitForTimeout(2500)
  await expect(msg).toHaveCount(1)
  await expectTentative(msg)
  // The agent links it: the stream shows its task; the task shows it.
  const id = await sentId(minbox, a, 'is the gauge fixed yet?')
  await as(minbox, a, 'PATCH', `/api/agent/tasks/${t.task_id}`, { message_ids: [id] })
  await expect(msg.getByTestId('unplaced')).toHaveCount(0)
  await expect(msg.getByTestId('task-badge')).toContainText('Fix the gauge')
  await expectTentative(msg, false)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}&k=${t.task_id}`)
  await expect(page.getByTestId('task-column').locator(`[data-testid="v3-message"][data-message-id="${id}"]`)).toBeVisible()
})

test('a just-sent bubble says whether it reached minbox: sending, sent, or not sent with Retry', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api', 'proj', quiet)
  const t = await as(minbox, a, 'POST', '/api/agent/tasks', { title: 'Fix the gauge' })
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const stream = page.getByTestId('stream-view')
  const text = stream.getByTestId('composer-text')
  const sendPath = `**/api/v3/sessions/${a.id}/messages`
  const fail = (route: Route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) })

  // A slow send: "Sending…" with the words dimmed, then sent (the "waiting for … to place it" badge says the rest).
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route(sendPath, async (route) => {
    await held
    await route.continue()
  })
  await text.fill('slow one')
  await stream.getByTestId('composer-send').click()
  const slow = stream.getByTestId('v3-message').filter({ hasText: 'slow one' })
  await expect(slow.getByTestId('send-state')).toHaveAttribute('data-state', 'sending')
  await expect(slow.getByTestId('send-state')).toHaveAttribute('aria-label', 'Sending…')
  await expect(slow.getByTestId('send-state')).toHaveText('Sending…')
  expect(Number(await slow.locator('.v-bd').evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(1)
  await expectTentative(slow)
  release()
  await expect(slow.getByTestId('send-state')).toHaveAttribute('data-state', 'sent')
  await expect(slow.getByTestId('send-state')).toHaveAttribute('aria-label', 'Sent — waiting for the agent to file it under a task')
  await expectTentative(slow)
  await page.unroute(sendPath)

  // A failed send: a warning ("Not sent — retry") and Retry; the words are back in the box too.
  await page.route(sendPath, fail)
  await text.fill('lost one')
  await stream.getByTestId('composer-send').click()
  const lost = stream.getByTestId('v3-message').filter({ hasText: 'lost one' })
  await expect(lost.getByTestId('send-state')).toHaveAttribute('data-state', 'failed')
  await expect(lost.getByTestId('send-state')).toHaveAttribute('aria-label', 'Not sent — retry')
  await expectTentative(lost)
  await expect(text).toHaveValue('lost one')
  await page.unroute(sendPath)
  await lost.getByTestId('send-retry').click()
  await expect(lost).toHaveCount(1)
  await expect(lost.getByTestId('send-state')).toHaveAttribute('data-state', 'sent')
  await expect(text).toHaveValue('')
  const id = await sentId(minbox, a, 'lost one')
  // Filed by the agent: an ordinary bubble, no send state.
  await as(minbox, a, 'PATCH', `/api/agent/tasks/${t.task_id}`, { message_ids: [id] })
  await expectTentative(lost, false)
  await expect(lost.getByTestId('send-state')).toHaveCount(0)

  // The task view's "Send without task" fails and retries the same way.
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}&k=${t.task_id}`)
  const box = page.getByTestId('task-composer')
  await page.route(sendPath, fail)
  await box.getByTestId('composer-text').fill('no task, lost')
  await box.getByTestId('composer-send-untagged').click()
  const col = page.getByTestId('task-column')
  const nt = col.getByTestId('v3-message').filter({ hasText: 'no task, lost' })
  await expect(nt.getByTestId('send-state')).toHaveAttribute('data-state', 'failed')
  await page.unroute(sendPath)
  await nt.getByTestId('send-retry').click()
  await expect(col.getByTestId('sent-pending').filter({ hasText: 'no task, lost' }).getByTestId('send-state')).toHaveAttribute('data-state', 'sent')
  await expect(box.getByTestId('composer-text')).toHaveValue('')
})
