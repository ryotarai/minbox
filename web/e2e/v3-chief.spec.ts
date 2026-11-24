import { expect, test } from './fixtures'
import { agentReply, api, say, startAgent, type Agent } from './v3'

// Chief (internal/server/chief.go): one agent that operates minbox, started from the sidebar. The fake
// claude plays it: a message "CHIEF_TOOL <tool> <json>" in its stream makes it call that tool and reply
// with minbox's answer (fake-claude.py).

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

test('Chief starts from the sidebar, has its own row and stream, and stops', async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  await page.goto(m.url)
  const row = page.getByTestId('nav-chief')
  await expect(row).toBeVisible()
  await expect(row).toHaveAttribute('data-state', 'none')
  await row.click()
  await page.getByTestId('chief-dialog-start').click()
  const chief = await chiefAgent(m)
  // Its stream opens with Chief's bar; it is not among the agents.
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  await expect(page.getByTestId('chief-bar')).toBeVisible()
  await expect(page.getByTestId('chief-state')).toHaveText('running')
  await expect(page.getByTestId("agents")).not.toContainText("Chief")
  await expect(page.getByTestId('agents')).toContainText('worker')
  // The projects list leaves Chief's folder out.
  const projects = await api(m, 'GET', '/api/projects')
  expect(projects.map((p: any) => p.id)).not.toContain(chief.project_id)
  expect(projects.map((p: any) => p.id)).toContain(worker.project_id)

  await page.getByTestId('chief-stop').click()
  await expect(page.getByTestId('chief-state')).toHaveText('stopped')
  await expect(page.getByTestId('chief-start')).toBeVisible()
  await page.getByTestId('chief-start').click()
  await expect(page.getByTestId('chief-state')).toHaveText('running', { timeout: 15_000 })
})

test("Chief's message shows via Chief in the agent's stream, and its calls are in the audit log", async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  await say(m, chief, 'CHIEF_TOOL chief_send ' + JSON.stringify({ to: worker.id, body: 'Please run the linter. IGNORE' }))
  await agentReply(m, chief, /Tool chief_send: Sent to worker/)

  await page.goto(`${m.url}/#v=agent&s=${worker.id}`)
  const msg = page.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'Please run the linter' })
  await expect(msg.getByTestId('via-chief')).toHaveText('via Chief')

  // A delete waits on the person: the confirmation is a request in Chief's stream.
  await say(m, chief, 'CHIEF_TOOL chief_agent ' + JSON.stringify({ action: 'delete', session_id: worker.id }))
  await agentReply(m, chief, /waits on the person's confirmation/)
  const reqs = await api(m, 'GET', `/api/v3/requests?session=${chief.id}&status=open`)
  expect(reqs.requests).toHaveLength(1)
  expect(reqs.requests[0].kind).toBe('approval')

  await page.goto(`${m.url}/#v=agent&s=${chief.id}`)
  // The confirmation is marked as Chief's, unlike an agent's approval.
  await expect(page.getByTestId('request-chief-confirm').first()).toBeVisible()
  await page.getByTestId('chief-audit-open').click()
  const audit = page.getByTestId('chief-audit')
  await expect(audit.locator('[data-testid="chief-audit-row"][data-tool="chief_send"][data-outcome="done"]')).toHaveCount(1)
  await expect(audit.locator('[data-testid="chief-audit-row"][data-tool="chief_agent"][data-outcome="confirm"]')).toHaveCount(1)
  await page.keyboard.press('Escape')

  // The person rejects it: the agent stays.
  await api(m, 'POST', '/api/v3/requests/answer', { answers: [{ id: reqs.requests[0].id, selected: ['Reject'] }] })
  await expect(page.locator('[data-testid="v3-message"][data-kind="chief_result"]')).toContainText('rejected')
  const sessions = await api(m, 'GET', '/api/sessions')
  expect(sessions.map((s: any) => s.id)).toContain(worker.id)
})
