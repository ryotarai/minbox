// The phone has no bottom tabs: its home is the sidebar, and Chief is a row in it (where a desktop has
// the bottom bar's float). The row opens Chief's stream in one tap (never started: the Chief dialog, to
// start it) and counts what waits on the person there.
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

test("the home's Chief row starts Chief, opens its stream in one tap and counts what waits on the person", async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  await page.goto(m.url)
  await expect(page.getByTestId('bottom-bar')).toHaveCount(0)
  const row = page.getByTestId('sidebar').getByTestId('nav-chief')
  await expect(row).toHaveText('Chief')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  // Never started: the tap opens the Chief dialog, where it starts; then its stream.
  await row.tap()
  await page.getByTestId('chief-dialog-start').tap()
  const chief = await chiefAgent(m)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  // No bar over Chief's stream, no Start / Stop: Chief simply runs.
  for (const id of ['chief-bar', 'chief-state', 'chief-stop', 'chief-start', 'chief-notice']) await expect(page.getByTestId(id)).toHaveCount(0)

  // Away (another agent's stream), back home, one tap brings Chief's stream back.
  await page.goto(m.url + `/#v=agent&s=${worker.id}`)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', worker.id)
  await page.getByTestId('sidebar-toggle').tap()
  await expect(page.getByTestId('sidebar').getByTestId('nav-chief')).toBeVisible()
  await expect(page.getByTestId('nav-chief-badge')).toHaveCount(0)

  // A confirmation of Chief's waits on the person: the row counts it.
  await say(m, chief, 'CHIEF_TOOL chief_agent ' + JSON.stringify({ action: 'delete', session_id: worker.id }))
  await agentReply(m, chief, /waits on the person's confirmation/)
  await expect(page.getByTestId('nav-chief-badge')).toHaveText('1')
  await page.getByTestId('nav-chief').tap()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
})

test("on a phone, Chief's header ⋯ menu opens its audit log", async ({ page, minbox: m }) => {
  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  await page.goto(m.url)
  await page.getByTestId('nav-chief').tap()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', chief.id)
  for (const id of ['chief-bar', 'chief-state', 'chief-stop', 'chief-start', 'chief-notice']) await expect(page.getByTestId(id)).toHaveCount(0)
  const menu = page.getByTestId('agent-menu')
  await expect(menu).toBeInViewport()
  await menu.tap()
  await expect(page.getByTestId('chief-audit-open')).toBeInViewport()
  await expect(page.getByTestId('chief-digest-open')).toHaveCount(0)
  for (const id of ['menu-stop', 'menu-archive', 'menu-delete']) await expect(page.getByTestId(id)).toHaveCount(0)
  await page.getByTestId('chief-audit-open').tap()
  await expect(page.getByTestId('chief-audit')).toBeVisible()
  await page.keyboard.press('Escape')
  // Stop is in Settings › Chief, reachable on a phone too.
  await page.goto(`${m.url}/#v=settings&ss=chief`)
  await expect(page.getByTestId('settings-chief-stop')).toBeVisible()
})
