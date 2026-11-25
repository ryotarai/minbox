// The phone's bottom tabs: Inbox · Tasks · Agents · Chief. Chief, the rightmost, opens Chief's stream in
// one tap (never started: the Chief dialog, to start it), is on while that stream shows, and counts what
// waits on the person there. (The four fitting at 360px: v3-phone-tasks-tab.spec.ts.)
import { test, expect } from './fixtures'
import { agentReply, api, say, startAgent, type Agent } from './v3'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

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

test('the rightmost bottom tab is Chief: it starts Chief, opens its stream in one tap and counts what waits on the person', async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  await page.goto(m.url)
  const tabs = page.getByTestId('phone-tabs').locator(':scope > button')
  // Inbox · Tasks · Agents · Chief: four, Chief the rightmost.
  await expect(tabs).toHaveCount(4)
  expect(await tabs.evaluateAll((bs) => bs.map((b) => b.getAttribute('data-testid')))).toEqual(['tab-inbox', 'tab-tasks', 'tab-agents', 'tab-chief'])
  const chiefTab = page.getByTestId('tab-chief')
  await expect(chiefTab).toHaveText('Chief')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  // Never started: the tap opens the Chief dialog, where it starts; then its stream, with its tab on.
  await chiefTab.tap()
  await page.getByTestId('chief-dialog-start').tap()
  const chief = await chiefAgent(m)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  // No bar over Chief's stream, no Start / Stop: Chief simply runs.
  for (const id of ['chief-bar', 'chief-state', 'chief-stop', 'chief-start', 'chief-notice']) await expect(page.getByTestId(id)).toHaveCount(0)
  await expect(chiefTab).toHaveClass(/\bon\b/)
  await expect(page.getByTestId('tab-agents')).not.toHaveClass(/\bon\b/)

  // Away (another agent's stream: the Agents tab on), one tap brings Chief's stream back.
  await page.getByTestId('tab-agents').tap()
  await page.locator(`[data-testid="agent-row"][data-session="${worker.id}"]`).tap()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', worker.id)
  await expect(page.getByTestId('tab-agents')).toHaveClass(/\bon\b/)
  await expect(chiefTab).not.toHaveClass(/\bon\b/)
  await expect(page.getByTestId('tab-chief-badge')).toHaveCount(0)

  // A confirmation of Chief's waits on the person: the Chief tab counts it.
  await say(m, chief, 'CHIEF_TOOL chief_agent ' + JSON.stringify({ action: 'delete', session_id: worker.id }))
  await agentReply(m, chief, /waits on the person's confirmation/)
  await expect(page.getByTestId('tab-chief-badge')).toHaveText('1')
  await chiefTab.tap()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  await expect(chiefTab).toHaveClass(/\bon\b/)

  // The other tabs still go where they did.
  await page.getByTestId('tab-tasks').tap()
  await expect(page.getByTestId('all-agents-view')).toBeVisible()
  await expect(chiefTab).not.toHaveClass(/\bon\b/)
  await page.getByTestId('tab-inbox').tap()
  await expect(page.getByTestId('tab-inbox')).toHaveClass(/\bon\b/)
})

test("on a phone, Chief's header ⋯ menu opens its digest settings and audit log", async ({ page, minbox: m }) => {
  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  await page.goto(m.url)
  await page.getByTestId('tab-chief').tap()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  for (const id of ['chief-bar', 'chief-state', 'chief-stop', 'chief-start', 'chief-notice']) await expect(page.getByTestId(id)).toHaveCount(0)
  const menu = page.getByTestId('agent-menu')
  await expect(menu).toBeInViewport()
  await menu.tap()
  await expect(page.getByTestId('chief-digest-open')).toBeInViewport()
  for (const id of ['menu-stop', 'menu-archive', 'menu-delete']) await expect(page.getByTestId(id)).toHaveCount(0)
  await page.getByTestId('chief-digest-open').tap()
  await expect(page.getByTestId('chief-digest-settings')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('chief-digest-settings')).toHaveCount(0)
  await menu.tap()
  await page.getByTestId('chief-audit-open').tap()
  await expect(page.getByTestId('chief-audit')).toBeVisible()
  await page.keyboard.press('Escape')
  // Stop is in Settings › Chief, reachable on a phone too.
  await page.goto(`${m.url}/#v=settings&ss=chief`)
  await expect(page.getByTestId('settings-chief-stop')).toBeVisible()
})
