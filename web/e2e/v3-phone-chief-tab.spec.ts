// The phone's bottom tabs: Inbox · Agents · Search · Chief. Chief, the rightmost, opens Chief's stream in
// one tap (never started: the Chief dialog, to start it), is on while that stream shows, and counts what
// waits on the person there. Four tabs fit at 360px, so none moved elsewhere.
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
  // Inbox · Agents · Search · Chief: four, none displaced.
  await expect(tabs).toHaveCount(4)
  expect(await tabs.evaluateAll((bs) => bs.map((b) => b.getAttribute('data-testid')))).toEqual(['tab-inbox', 'tab-agents', 'tab-search', 'tab-chief'])
  const chiefTab = page.getByTestId('tab-chief')
  await expect(chiefTab).toHaveText('Chief')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  // Never started: the tap opens the Chief dialog, where it starts; then its stream, with its tab on.
  await chiefTab.tap()
  await page.getByTestId('chief-dialog-start').tap()
  const chief = await chiefAgent(m)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  await expect(page.getByTestId('chief-bar')).toBeVisible()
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
  await page.getByTestId('tab-search').tap()
  await expect(page.getByTestId('search-input')).toBeVisible()
  await page.getByTestId('tab-inbox').tap()
  await expect(page.getByTestId('tab-inbox')).toHaveClass(/\bon\b/)
})

test('at 360px the four tabs fit side by side', async ({ page, minbox: m }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto(m.url)
  await expect(page.getByTestId('tab-chief')).toBeVisible()
  const boxes = await page.getByTestId('phone-tabs').locator(':scope > button').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().toJSON()))
  expect(boxes).toHaveLength(4)
  for (const b of boxes) expect(b.width).toBeGreaterThanOrEqual(80)
  expect(boxes[3].right).toBeLessThanOrEqual(360)
  expect(boxes[3].x).toBeGreaterThan(boxes[2].x)
})
