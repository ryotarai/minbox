import { expect, test } from './fixtures'
import { REF_WORD, findRefs, refHref, refKind, refLabel, refLabelText } from '../src/lib/refLinks'
import { agentReply, api, asAgent, say, startAgent, type Agent } from './v3'

// minbox ids in a message's text (msg_…, ses_…, tsk_…, req_…) are links inside the app (lib/refLinks.ts,
// v3/refs.ts, v3/refLabels.ts) that show a word, not the id: メッセージ, a task's or a request's title, an
// agent's name. Chief's "sent … as message msg_…" opens that message in its agent's stream, flashed.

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

test("a link's word: the title or name cleaned (hidden and bidi characters dropped, white space one space, 40 characters), else the kind's word", () => {
  expect(REF_WORD).toEqual({ msg: 'メッセージ', ses: 'エージェント', tsk: 'タスク', req: '依頼' })
  expect(refLabelText('  Pick\n a\tdatabase  ')).toBe('Pick a database')
  expect(refLabelText('evil\u202egnp.exe\u200b\u2066x\u2069\ufeff\u00ad\u0007')).toBe('evilgnp.exex')
  expect(refLabelText('\u202e\u200b')).toBe('')
  const long = 'あ'.repeat(50)
  expect(refLabelText(long)).toBe('あ'.repeat(39) + '…')
  expect(Array.from(refLabelText(long)).length).toBe(40)
  expect(refLabelText('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>') // text only: set as textContent
  expect(refLabel(`tsk_${H}`, 'tsk')).toBe('タスク')
  expect(refLabel(`tsk_${H}`, 'tsk', () => '\u202e ')).toBe('タスク')
  expect(refLabel(`req_${H}`, 'req', () => 'Which database?')).toBe('Which database?')
  expect(refLabel(`ses_${H}`, 'ses', () => undefined)).toBe('エージェント')
  expect(refLabel(`msg_${H}`, 'msg', () => 'not used')).toBe('メッセージ')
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
  await expect(link).toHaveText('メッセージ')
  await expect(link).toHaveAttribute('title', sent)
  const agentLink = msg.locator(`a[data-ref="${worker.id}"]`)
  await expect(agentLink).toHaveAttribute('href', `#v=agent&s=${worker.id}`)
  await expect(agentLink).toHaveText('worker')
  await expect(agentLink).toHaveAttribute('title', worker.id)
  // The ids are not shown, only their words.
  await expect(msg.locator('.md').first()).not.toContainText(sent)
  await expect(msg.locator('.md').first()).not.toContainText(worker.id)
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

test('ids link as words in text and inline code, not in code blocks or links; agent, task and request open; an unknown one says so', async ({ page, minbox: m }) => {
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
  // A hostile title: HTML and bidi characters, longer than a label.
  const evilTitle = '\u202e<i\u200bmg src=x onerror="window.__pwned=1">exe.evil and a long tail of words'
  const evil = (await asAgent(m, other, 'POST', '/api/agent/tasks', { title: evilTitle })).task_id
  const gone = 'msg_ffffffffffffffffffff'
  const body = [
    `Agent ${other.id}, task \`${task}\`, request ${req}, and ${gone}. Also ${evil}; in code \`git show ${task}\`.`,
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
  await expect(md.locator('a[data-ref]')).toHaveCount(6)
  // Words, not ids: the agent's name, the task's and the request's title, メッセージ; the id is the tooltip.
  await expect(md.locator(`a[data-ref="${other.id}"]`)).toHaveText('other')
  const taskLink = md.locator(`a[data-ref="${task}"]:not([data-ref-raw])`)
  await expect(taskLink).toHaveText('Choose a database')
  await expect(taskLink).toHaveAttribute('title', task)
  await expect(taskLink).toHaveAttribute('href', `#v=task&k=${task}`)
  await expect(md.locator(`code a[data-ref="${task}"]`)).toHaveCount(1) // inside a longer code span: shown as it is
  await expect(md.locator(`code a[data-ref="${task}"]`)).toHaveText(task)
  await expect(md.locator(`a[data-ref="${req}"]`)).toHaveText('Which database?')
  await expect(md.locator(`a[data-ref="${gone}"]`)).toHaveText('メッセージ')
  await expect(md.locator('p').first()).not.toContainText(other.id)
  await expect(md.locator('p').first()).not.toContainText(req)
  // The hostile title is inert text: no element from it, its hidden characters dropped, cut at 40.
  const evilLink = md.locator(`a[data-ref="${evil}"]`)
  const evilLabel = refLabelText(evilTitle)
  expect(evilLabel).toBe('<img src=x onerror="window.__pwned=1">e…')
  await expect(evilLink).toHaveText(evilLabel)
  await expect(evilLink.locator('*')).toHaveCount(0)
  expect(await evilLink.evaluate((a) => /[\u202e\u200b]/.test(a.textContent ?? ''))).toBe(false)
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined()
  await expect(md.locator('pre a')).toHaveCount(0)
  await expect(md.locator('pre')).toContainText(`in a block: ${task}`)
  await expect(md.locator('a[href^="https://example.com"] a')).toHaveCount(0)

  // An agent: its stream.
  await md.locator(`a[data-ref="${other.id}"]`).click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', other.id)
  // A task: in its agent's page.
  await page.goto(at)
  await taskLink.click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-detail', task)
  // An open request: its task in its agent's page (the request shown in its requests).
  await page.goto(at)
  await md.locator(`a[data-ref="${req}"]`).click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', other.id)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-detail', task)
  await expect(page).toHaveURL(new RegExp(`r=${req}`))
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
