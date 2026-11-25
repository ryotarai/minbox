// Chief's proposals (internal/server/chiefpropose.go): Chief's answer to an agent's open request (an
// action's Done…) waits on the person on that request's own card, not on a card of its own: a "Chief
// proposes" line with Approve and Reject, on the Inbox card and in the drawer; a newer answer replaces
// it; several are approved together after a list of each. Chief's other gated calls (delete an agent…)
// keep a card of their own, of no task, which opens the drawer on a click or a tap.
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

const card = (page: Page, id: string) => page.locator(`[data-testid="inbox-request-card"][data-request="${id}"]`)
const status = async (m: Minbox, task: string, id: string) => {
  const r = await api(m, 'GET', `/api/v3/requests?task=${task}&status=all`)
  return r.requests.find((x: any) => x.id === id)
}

test("Chief's answer is a proposal on the request's own card: replaced, rejected, approved", async ({ page, minbox: m }) => {
  const { task, ids } = await seed(m, ['Rotate the API key'])
  const [act] = ids as [string]
  const chief = await chiefAgent(m)
  await chiefAnswers(m, chief, { request_id: act, selected: ['Done'], note: 'rotated​' })
  await agentReply(m, chief, /attached your answer to request/)

  await page.goto(m.url)
  // No card of Chief's own: only the action's card, with the proposal on it.
  await expect(page.getByTestId('inbox-request-card')).toHaveCount(1)
  const c = card(page, act)
  const prop = c.getByTestId('chief-proposal')
  await expect(prop.getByTestId('chief-proposal-answer')).toHaveText('Done; note: rotated⟦U+200B⟧')
  await expect(prop.getByTestId('chief-proposal-hidden')).toBeVisible()

  // A newer answer replaces it.
  await chiefAnswers(m, chief, { request_id: act, selected: ["Can't do it"] })
  await expect(prop.getByTestId('chief-proposal-answer')).toHaveText("Can't do it")
  await expect(page.getByTestId('chief-proposal')).toHaveCount(1)

  // The card opens the drawer, where the proposal shows too; Reject drops it, the request stays open.
  await c.click()
  const d = page.getByTestId('inbox-drawer')
  await expect(d).toBeVisible()
  const dp = d.getByTestId('chief-proposal')
  await expect(dp.getByTestId('chief-proposal-answer')).toHaveText("Can't do it")
  await dp.getByTestId('chief-proposal-reject').click()
  await expect(page.getByTestId('chief-proposal')).toHaveCount(0)
  expect((await status(m, task, act)).status).toBe('open')
  await d.getByTestId('inbox-drawer-close').click()

  // Proposed again and approved on the card: the action is answered Done, its card goes.
  await chiefAnswers(m, chief, { request_id: act, selected: ['Done'], note: 'rotated' })
  await expect(c.getByTestId('chief-proposal-answer')).toHaveText('Done; note: rotated')
  await c.getByTestId('chief-proposal-approve').click()
  await expect(c).toHaveCount(0)
  const r = await status(m, task, act)
  expect(r.status).toBe('answered')
  expect(r.answer.selected).toEqual(['Done'])
  // Chief is told.
  await expect
    .poll(async () => (await api(m, 'GET', `/api/v3/sessions/${chief.id}/stream`)).messages.some((x: any) => /your proposal .* was approved/.test(x.body)))
    .toBe(true)
})

test("Chief's gated call of no request keeps a card of its own; a click opens it", async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  const chief = await chiefAgent(m)
  await say(m, chief, 'CHIEF_TOOL chief_agent ' + JSON.stringify({ action: 'delete', session_id: worker.id }))
  await agentReply(m, chief, /waits on the person's confirmation/)
  // Asked again: still one card.
  await say(m, chief, 'CHIEF_TOOL chief_agent ' + JSON.stringify({ action: 'delete', session_id: worker.id }))
  await agentReply(m, chief, /already waits on the person's confirmation/)
  const open = (await api(m, 'GET', `/api/v3/requests?session=${chief.id}&status=open`)).requests
  expect(open).toHaveLength(1)

  await page.goto(m.url)
  const c = card(page, open[0].id)
  await expect(c).toBeVisible()
  await c.click()
  const d = page.getByTestId('inbox-drawer')
  await expect(d).toBeVisible()
  await expect(d.getByTestId('inbox-drawer-alone')).toBeVisible()
  await expect(d.getByTestId('request-chief-confirm')).toBeVisible()
  await expect(d.getByTestId('inbox-drawer-title')).toContainText('Chief wants to delete')
  await expect(page).toHaveURL(new RegExp('r=' + open[0].id))
  await d.getByText('Reject', { exact: true }).click()
  await d.getByTestId('requests-send').click()
  // Answered: its card and the drawer go; the agent stays.
  await expect(c).toHaveCount(0)
  await expect(d).toHaveCount(0)
  const sessions = await api(m, 'GET', '/api/sessions')
  expect(sessions.map((s: any) => s.id)).toContain(worker.id)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test("a tap opens Chief's card, approves a proposal, and approves several together", async ({ page, minbox: m }) => {
    const { task, ids, worker } = await seed(m, ['Rotate the API key', 'Revoke the old token', 'Tell the team'])
    const [a, b, c3] = ids as [string, string, string]
    const chief = await chiefAgent(m)
    for (const id of ids) {
      await chiefAnswers(m, chief, { request_id: id, selected: ['Done'] })
      await expect.poll(async () => (await status(m, task, id)).chief_proposal?.answer).toBe('Done')
    }
    // A gated call of no request: its own card.
    await say(m, chief, 'CHIEF_TOOL chief_agent ' + JSON.stringify({ action: 'delete', session_id: worker.id }))
    await agentReply(m, chief, /waits on the person's confirmation/)
    const confirm = (await api(m, 'GET', `/api/v3/requests?session=${chief.id}&status=open`)).requests[0]

    await page.goto(m.url)
    // The tap opens the drawer on Chief's card (no task).
    await card(page, confirm.id).tap()
    const d = page.getByTestId('inbox-drawer')
    await expect(d).toBeVisible()
    await expect(d.getByTestId('inbox-drawer-alone')).toBeVisible()
    await expect(d.getByTestId('inbox-drawer-title')).toContainText('Chief wants to delete')
    await d.getByTestId('inbox-drawer-close').tap()
    await expect(d).toHaveCount(0)

    // Asked together, the three are one card, each proposal named; one approved there with a tap.
    const group = card(page, a)
    await expect(group.getByTestId('chief-proposal')).toHaveCount(3)
    await expect(group).toContainText('Tell the team:')
    await group.locator(`[data-testid="chief-proposal"][data-request="${c3}"]`).getByTestId('chief-proposal-approve').tap()
    await expect(group.getByTestId('chief-proposal')).toHaveCount(2)
    expect((await status(m, task, c3)).status).toBe('answered')
    await expect(d).toHaveCount(0)

    // The other two together: the list shows each before Approve all.
    await page.getByTestId('chief-proposals-batch').tap()
    const dlg = page.getByTestId('chief-proposals-dialog')
    await expect(dlg.getByTestId('chief-proposals-item')).toHaveCount(2)
    await expect(dlg).toContainText('Rotate the API key')
    await expect(dlg).toContainText('Revoke the old token')
    await dlg.getByTestId('chief-proposals-approve-all').tap()
    await expect(dlg).toHaveCount(0)
    for (const id of [a, b]) {
      await expect(card(page, id)).toHaveCount(0)
      expect((await status(m, task, id)).status).toBe('answered')
    }
    await expect(page.getByTestId('chief-proposals-batch')).toHaveCount(0)
  })
})
