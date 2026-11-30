// Chief's proposals (internal/server/chiefpropose.go): Chief's answer to an agent's open request (an
// action's Done…) waits on the person on that request's own card, not on a card of its own: a "Chief
// proposes" line with Approve and Reject, in the task's requests; a newer answer replaces
// it; several are approved together after a list of each (the sidebar's Actions view). Chief's other gated calls (delete an agent…)
// are requests of their own, of no task, which open in Chief's stream from the Actions view.
import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
import type { Minbox } from './fixtures'
import { agentReply, api, asAgent, say, startAgent, type Agent } from './v3'

async function chiefAgent(m: Minbox): Promise<Agent> {
  await api(m, 'POST', '/api/chief/start')
  let st: any = null
  await expect
    .poll(async () => {
      st = await api(m, 'GET', '/api/chief')
      return st.session?.status
    }, { timeout: 15_000 })
    .toBe('idle')
  return { id: st.session_id, name: 'Chief', project_id: st.session.project_id }
}

/** A worker with a task asking n actions; their request ids. */
async function seed(m: Minbox, titles: string[]) {
  const worker = await startAgent(m, 'worker')
  const t = await asAgent(m, worker, 'POST', '/api/agent/tasks', { title: 'Rotate the keys' })
  const o = await asAgent(m, worker, 'POST', '/api/agent/messages', {
    task_id: t.task_id,
    task_status: 'needs_you',
    body: 'A few things only you can do.',
    requests: titles.map((title) => ({ kind: 'action', title })),
  })
  return { worker, task: t.task_id as string, ids: o.requests.created as string[] }
}

async function chiefAnswers(m: Minbox, chief: Agent, args: Record<string, unknown>) {
  await say(m, chief, 'CHIEF_TOOL chief_answer ' + JSON.stringify(args))
}

const status = async (m: Minbox, task: string, id: string) => {
  const r = await api(m, 'GET', `/api/v3/requests?task=${task}&status=all`)
  return r.requests.find((x: any) => x.id === id)
}

// The answer bar (the tray above the composer) on a window just narrower than a desktop.
test.use({ requestsPlace: 'bottom', answerBar: true, viewport: { width: 1100, height: 900 } })

const tray = (page: Page) => page.getByTestId('request-tray')

test("Chief's answer is a proposal on the request's own card: replaced, rejected, approved", async ({ page, minbox: m }) => {
  const { task, ids } = await seed(m, ['Rotate the API key'])
  const [act] = ids as [string]
  const chief = await chiefAgent(m)
  await chiefAnswers(m, chief, { request_id: act, selected: ['Done'], note: 'rotated​' })
  await agentReply(m, chief, /attached your answer to request/)
  // No request of Chief's own: only the action, with the proposal on it.
  expect((await api(m, 'GET', `/api/v3/requests?session=${chief.id}&status=open`)).requests).toHaveLength(0)

  // The request's link: its task in the worker's page, the proposal on its card.
  await page.goto(`${m.url}/#r=${act}`)
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', task)
  const prop = tray(page).getByTestId('chief-proposal')
  await expect(prop.getByTestId('chief-proposal-answer')).toHaveText('Done; note: rotated⟦U+200B⟧')
  await expect(prop.getByTestId('chief-proposal-hidden')).toBeVisible()

  // A newer answer replaces it.
  await chiefAnswers(m, chief, { request_id: act, selected: ["Can't do it"] })
  await expect(prop.getByTestId('chief-proposal-answer')).toHaveText("Can't do it")
  await expect(page.getByTestId('chief-proposal')).toHaveCount(1)

  // Reject drops it, the request stays open.
  await prop.getByTestId('chief-proposal-reject').click()
  await expect(page.getByTestId('chief-proposal')).toHaveCount(0)
  expect((await status(m, task, act)).status).toBe('open')

  // Proposed again and approved on the card: the action is answered Done.
  await chiefAnswers(m, chief, { request_id: act, selected: ['Done'], note: 'rotated' })
  await expect(prop.getByTestId('chief-proposal-answer')).toHaveText('Done; note: rotated')
  await prop.getByTestId('chief-proposal-approve').click()
  await expect(page.getByTestId('chief-proposal')).toHaveCount(0)
  await expect.poll(async () => (await status(m, task, act)).status).toBe('answered')
  expect((await status(m, task, act)).answer.selected).toEqual(['Done'])
  // Chief is told.
  await expect
    .poll(async () => (await api(m, 'GET', `/api/v3/sessions/${chief.id}/stream`)).messages.some((x: any) => /your proposal .* was approved/.test(x.body)))
    .toBe(true)
})

test("Chief's gated call of no request is a request of its own; the sidebar's Actions view opens it", async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  const chief = await chiefAgent(m)
  await say(m, chief, 'CHIEF_TOOL chief_agent ' + JSON.stringify({ action: 'delete', session_id: worker.id }))
  await agentReply(m, chief, /waits on the person's confirmation/)
  // Asked again: still one.
  await say(m, chief, 'CHIEF_TOOL chief_agent ' + JSON.stringify({ action: 'delete', session_id: worker.id }))
  await agentReply(m, chief, /already waits on the person's confirmation/)
  const open = (await api(m, 'GET', `/api/v3/requests?session=${chief.id}&status=open`)).requests
  expect(open).toHaveLength(1)

  // The Agents screen keeps the sidebar beside it here; its Actions view lists the confirmation.
  await page.goto(m.url + '/#v=agents')
  const sidebar = page.getByTestId('sidebar')
  await sidebar.locator('[data-testid="sb-group"] [data-value="actions"]').click()
  const row = sidebar.locator(`[data-testid="sb-action"][data-request="${open[0].id}"]`)
  await expect(row).toBeVisible()
  await row.getByTestId('sb-action-open').click()
  // Chief's stream, the confirmation in its tray.
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  const t = tray(page)
  await expect(t.getByTestId('request-chief-confirm')).toBeVisible()
  await expect(t).toContainText('Chief wants to delete')
  await t.getByText('Reject', { exact: true }).click()
  await t.getByTestId('requests-send').click()
  // Answered: it goes; the agent stays.
  await expect.poll(async () => (await api(m, 'GET', `/api/v3/requests?session=${chief.id}&status=open`)).requests.length).toBe(0)
  await expect(page.getByTestId('request-chief-confirm')).toHaveCount(0)
  const sessions = await api(m, 'GET', '/api/sessions')
  expect(sessions.map((s: any) => s.id)).toContain(worker.id)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test("a tap opens Chief's request, approves a proposal, and approves several together", async ({ page, minbox: m }) => {
    const { task, ids, worker } = await seed(m, ['Rotate the API key', 'Revoke the old token', 'Tell the team'])
    const [a, b, c3] = ids as [string, string, string]
    const chief = await chiefAgent(m)
    for (const id of ids) {
      await chiefAnswers(m, chief, { request_id: id, selected: ['Done'] })
      await expect.poll(async () => (await status(m, task, id)).chief_proposal?.answer).toBe('Done')
    }
    // A gated call of no request: a request of its own.
    await say(m, chief, 'CHIEF_TOOL chief_agent ' + JSON.stringify({ action: 'delete', session_id: worker.id }))
    await agentReply(m, chief, /waits on the person's confirmation/)
    const confirm = (await api(m, 'GET', `/api/v3/requests?session=${chief.id}&status=open`)).requests[0]

    // The Agents tab's Actions view: a tap opens Chief's request in its stream, in the dock.
    await page.goto(m.url)
    await page.getByTestId('tab-agents').tap()
    const home = page.getByTestId('phone-agents-tree')
    await home.locator('[data-testid="sb-group"] [data-value="actions"]').tap()
    await home.locator(`[data-testid="sb-action"][data-request="${confirm.id}"]`).getByTestId('sb-action-open').tap()
    await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
    await expect(page.getByTestId('action-dock')).toHaveAttribute('data-request', confirm.id)
    await expect(page.getByTestId('action-dock').getByTestId('request-chief-confirm')).toBeVisible()

    // One of the three: its proposal named on its card in the dock, approved there with a tap.
    await page.getByTestId('tab-agents').tap()
    await home.locator(`[data-testid="sb-action"][data-request="${c3}"]`).getByTestId('sb-action-open').tap()
    await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', task)
    const dock = page.getByTestId('action-dock')
    await expect(dock).toHaveAttribute('data-request', c3)
    await expect(dock.getByTestId('chief-proposal')).toHaveCount(1)
    await dock.getByTestId('chief-proposal-approve').tap()
    await expect.poll(async () => (await status(m, task, c3)).status).toBe('answered')

    // The other two together, from the Agents tab's Actions view: the list shows each before Approve all.
    await page.getByTestId('tab-agents').tap()
    await home.getByTestId('chief-proposals-batch').tap()
    const dlg = page.getByTestId('chief-proposals-dialog')
    await expect(dlg.getByTestId('chief-proposals-item')).toHaveCount(2)
    await expect(dlg).toContainText('Rotate the API key')
    await expect(dlg).toContainText('Revoke the old token')
    await dlg.getByTestId('chief-proposals-approve-all').tap()
    await expect(dlg).toHaveCount(0)
    for (const id of [a, b]) await expect.poll(async () => (await status(m, task, id)).status).toBe('answered')
    await expect(page.getByTestId('chief-proposals-batch')).toHaveCount(0)
  })
})
