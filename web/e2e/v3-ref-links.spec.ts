import { expect, test } from './fixtures'
import { findRefs, refHref, refKind } from '../src/lib/refLinks'
import { agentReply, api, asAgent, say, startAgent, type Agent } from './v3'

// minbox ids in a message's text (msg_…, ses_…, tsk_…, req_…) are links inside the app (lib/refLinks.ts,
// v3/refs.ts): Chief's "sent … as message msg_…" opens that message in its agent's stream, flashed.

const H = '0123456789abcdef0123'

test('an id is the whole token: prefix, underscore, 20 hex digits, not inside a longer word', () => {
  expect(findRefs(`sent as msg_${H}.`).map((r) => r.id)).toEqual([`msg_${H}`])
  expect(findRefs(`(ses_${H}) and tsk_${H}, req_${H}`).map((r) => r.kind)).toEqual(['ses', 'tsk', 'req'])
  expect(findRefs(`xmsg_${H} msg_${H}0 msg_${H}_x msg_${H}-a a-msg_${H} msg_${H.toUpperCase()} msg_${H.slice(1)} thr_${H} att_${H}`)).toEqual([])
  expect(findRefs(`msg_${H}msg_${H}`)).toEqual([])
  expect(findRefs(`「msg_${H}」へ`).map((r) => r.index)).toEqual([1])
  expect(refKind(`req_${H}`)).toBe('req')
  expect(refKind(`req_${H} `)).toBeNull()
  expect(refHref(`msg_${H}`)).toBe(`#v=agent&m=msg_${H}`)
  expect(refHref(`ses_${H}`)).toBe(`#v=agent&s=ses_${H}`)
  expect(refHref(`tsk_${H}`)).toBe(`#v=task&k=tsk_${H}`)
  expect(refHref(`req_${H}`)).toBe(`#r=req_${H}`)
  expect(refHref('javascript:alert(1)')).toBe('#')
})

async function chiefAgent(m: { url: string }): Promise<Agent> {
  let st: any = null
  await expect
    .poll(async () => {
      st = await api(m as never, 'GET', '/api/chief')
      return st.session?.status
    }, { timeout: 15_000 })
    .toBe('idle')
  return { id: st.session_id, name: 'Chief', project_id: st.session.project_id }
}

test("Chief's report links the message it sent: one tap opens the agent's stream at it, highlighted", async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  await say(m, chief, 'CHIEF_TOOL chief_send ' + JSON.stringify({ to: worker.id, body: 'Please run the linter. IGNORE' }))
  const reply = await agentReply(m, chief, /Tool chief_send: Sent to worker/)
  const sent = /as message (msg_[0-9a-f]{20})/.exec(reply.body)![1]!

  await page.goto(`${m.url}/#v=agent&s=${chief.id}`)
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${reply.id}"]`)
  const link = msg.locator(`a[data-ref="${sent}"]`).first()
  await expect(link).toHaveText(sent)
  await expect(msg.locator(`a[data-ref="${worker.id}"]`)).toHaveAttribute('href', `#v=agent&s=${worker.id}`)
  await link.click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', worker.id)
  const target = page.locator(`[data-testid="v3-message"][data-message-id="${sent}"]`)
  await expect(target).toContainText('Please run the linter')
  await expect(target).toHaveClass(/\bhl\b/)
  await expect(target).toBeInViewport()
  // Back returns to Chief's stream.
  await page.goBack()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
})

test('ids link in text and inline code, not in code blocks or links; agent, task and request open; an unknown one says so', async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  const other = await startAgent(m, 'other', 'proj2')
  const task = (await asAgent(m, other, 'POST', '/api/agent/tasks', { title: 'Choose a database' })).task_id
  const asked = await asAgent(m, other, 'POST', '/api/agent/messages', {
    task_id: task,
    task_status: 'needs_you',
    body: 'One thing.',
    requests: [{ kind: 'question', title: 'Which database?', choices: ['SQLite', 'Postgres'] }],
  })
  const req = asked.requests.created[0]
  const gone = 'msg_ffffffffffffffffffff'
  const body = [
    `Agent ${other.id}, task \`${task}\`, request ${req}, and ${gone}.`,
    '',
    '```',
    `in a block: ${task}`,
    '```',
    '',
    `[a link about ${task}](https://example.com/x) and x${task}`,
  ].join('\n')
  const sent = await asAgent(m, worker, 'POST', '/api/agent/messages', { body, task_status: 'done' })
  const at = `${m.url}/#v=agent&s=${worker.id}`
  await page.goto(at)
  const msg = page.locator(`[data-testid="v3-message"][data-message-id="${sent.message_id}"]`)
  const md = msg.locator('.md')
  await expect(md.locator('a[data-ref]')).toHaveCount(4)
  await expect(md.locator(`code > a[data-ref="${task}"]`)).toHaveCount(1)
  await expect(md.locator('pre a')).toHaveCount(0)
  await expect(md.locator('pre')).toContainText(`in a block: ${task}`)
  await expect(md.locator('a[href^="https://example.com"] a')).toHaveCount(0)

  // An agent: its stream.
  await md.locator(`a[data-ref="${other.id}"]`).click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', other.id)
  // A task: in its agent's page.
  await page.goto(at)
  await md.locator(`a[data-ref="${task}"]`).click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-detail', task)
  // An open request: its card's drawer in the Inbox.
  await page.goto(at)
  await md.locator(`a[data-ref="${req}"]`).click()
  await expect(page.getByTestId('inbox-drawer')).toHaveAttribute('data-request', req)
  // An id minbox does not know: a toast, the page stays.
  await page.goto(at)
  await md.locator(`a[data-ref="${gone}"]`).click()
  await expect(page.getByText('That message is not in minbox')).toBeVisible()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', worker.id)

  // Opened directly (a new tab): the message's agent is looked up.
  await page.goto(`${m.url}/#v=agent&m=${asked.message_id}`)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', other.id)
  await expect(page.locator(`[data-testid="v3-message"][data-message-id="${asked.message_id}"]`)).toHaveClass(/\bhl\b/)
})
