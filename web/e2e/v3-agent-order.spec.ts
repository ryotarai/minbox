// The person's order of the sidebar's Agent view (web/src/v3/agentOrder.ts, PUT /api/v3/agents/order):
// a mouse drags a row (a click still opens the agent), a finger holds then drags (the phone's Agents tab),
// the keyboard moves the focused agent (Alt+↑ / Alt+↓) or its menu does (Move to top / up / down). The
// order is the server's: a reload and another page show it. Esc cancels a drag. Chief is never listed
// there (what it waits on stays in the counts). AGENT_ORDER_SHOTS=<dir> saves mid-drag screenshots.
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, startAgent, type Agent } from './v3'

const shots = process.env.AGENT_ORDER_SHOTS

const sb = (page: Page) => page.getByTestId('sidebar')
const order = (page: Page, scope = sb(page)) => scope.getByTestId('sb-agent').evaluateAll((els) => els.map((e) => e.getAttribute('data-session')))
const row = (page: Page, id: string, scope = sb(page)) => scope.locator(`[data-testid="sb-agent"][data-session="${id}"]`)

async function three(m: Minbox): Promise<Agent[]> {
  const a = await startAgent(m, 'alpha')
  const b = await startAgent(m, 'bravo')
  const c = await startAgent(m, 'charlie')
  // A known starting order: alpha, bravo, charlie.
  await api(m, 'PUT', '/api/v3/agents/order', { ids: [a.id, b.id, c.id] })
  return [a, b, c]
}

/** Drags a row by the mouse to y (viewport), in steps; stop: leave the button down (for a screenshot or Esc). */
async function mouseDrag(page: Page, from: { x: number; y: number }, toY: number, stop = false) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  const n = 8
  for (let i = 1; i <= n; i++) await page.mouse.move(from.x, from.y + ((toY - from.y) * i) / n)
  if (!stop) await page.mouse.up()
}

const mid = async (page: Page, id: string, scope = sb(page)) => {
  const b = (await row(page, id, scope).boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, top: b.y, bottom: b.y + b.height }
}

test('mouse: dragging a row reorders the agents, saved on the server (a reload and a second page show it); a click still opens; Esc cancels', async ({ page, minbox }) => {
  const [a, b, c] = await three(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url)
  await expect.poll(() => order(page)).toEqual([a.id, b.id, c.id])
  // A second page, open while the drag happens: it follows (SSE sessions).
  const other = await page.context().newPage()
  await other.setViewportSize({ width: 1400, height: 860 })
  await other.goto(minbox.url)
  await expect.poll(() => order(other)).toEqual([a.id, b.id, c.id])

  // charlie to the top: the line shows above alpha while dragging.
  const opened = await page.evaluate(() => location.hash)
  const from = await mid(page, c.id)
  const to = await mid(page, a.id)
  await mouseDrag(page, from, to.top + 3, true)
  await expect(sb(page).getByTestId('sb-agents')).toHaveAttribute('data-dragging', c.id)
  await expect(sb(page).locator(`[data-testid="sb-agent-group"][data-session="${a.id}"]`)).toHaveAttribute('data-drop', 'before')
  if (shots) {
    await page.getByTestId('sidebar').screenshot({ path: join(shots, 'desktop-mid-drag-dark.png') })
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
    await page.getByTestId('sidebar').screenshot({ path: join(shots, 'desktop-mid-drag-light.png') })
    await page.evaluate(() => delete document.documentElement.dataset.theme)
  }
  await page.mouse.up()
  await expect.poll(() => order(page)).toEqual([c.id, a.id, b.id])
  // The drop opened nothing.
  await page.waitForTimeout(200)
  expect(await page.evaluate(() => location.hash)).toBe(opened)
  await expect.poll(() => order(other)).toEqual([c.id, a.id, b.id])
  await page.reload()
  await expect.poll(() => order(page)).toEqual([c.id, a.id, b.id])
  const list = (await api(minbox, 'GET', '/api/sessions')) as { id: string; sidebar_pos: number | null }[]
  const pos = (id: string) => list.find((x) => x.id === id)!.sidebar_pos!
  expect(pos(c.id)).toBeLessThan(pos(a.id))
  expect(pos(a.id)).toBeLessThan(pos(b.id))

  // A click (no move) opens the agent.
  await row(page, b.id).getByTestId('sb-agent-open').click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', b.id)

  // Esc during a drag: nothing moves, nothing is saved.
  const f2 = await mid(page, b.id)
  const t2 = await mid(page, c.id)
  await mouseDrag(page, f2, t2.top + 3, true)
  await expect(sb(page).getByTestId('sb-agents')).toHaveAttribute('data-dragging', b.id)
  await page.keyboard.press('Escape')
  await expect(sb(page).getByTestId('sb-agents')).not.toHaveAttribute('data-dragging', /.+/)
  await page.mouse.up()
  await expect.poll(() => order(page)).toEqual([c.id, a.id, b.id])

  // A new agent goes to the top.
  const d = await startAgent(minbox, 'delta')
  await expect.poll(() => order(page)).toEqual([d.id, c.id, a.id, b.id])
})

test('keyboard: Alt+↓ / Alt+↑ move the focused agent (said aloud), its menu moves it to the top', async ({ page, minbox }) => {
  const [a, b, c] = await three(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url)
  await expect.poll(() => order(page)).toEqual([a.id, b.id, c.id])
  const before = await page.evaluate(() => location.hash)
  const open = row(page, a.id).getByTestId('sb-agent-open')
  await open.focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect.poll(() => order(page)).toEqual([b.id, a.id, c.id])
  await expect(sb(page).getByTestId('sb-agent-order-said')).toHaveText('Moved alpha to position 2 of 3')
  // The focus stays on the moved agent: another Alt+↓.
  await expect(open).toBeFocused()
  await page.keyboard.press('Alt+ArrowDown')
  await expect.poll(() => order(page)).toEqual([b.id, c.id, a.id])
  await page.keyboard.press('Alt+ArrowUp')
  await expect.poll(() => order(page)).toEqual([b.id, a.id, c.id])
  // Nothing opened by the keys.
  expect(await page.evaluate(() => location.hash)).toBe(before)
  // The menu (right-click): Move to top; at the top, Move up is disabled.
  await row(page, c.id).click({ button: 'right' })
  await page.getByTestId('sb-agent-move-top').click()
  await expect.poll(() => order(page)).toEqual([c.id, b.id, a.id])
  await row(page, c.id).click({ button: 'right' })
  await expect(page.getByTestId('sb-agent-move-up')).toBeDisabled()
  await page.getByTestId('sb-agent-move-down').click()
  await expect.poll(() => order(page)).toEqual([b.id, c.id, a.id])
  await page.reload()
  await expect.poll(() => order(page)).toEqual([b.id, c.id, a.id])
})

test('phone: in the home (the sidebar) a held finger drags an agent; a tap still opens it', async ({ page, minbox, browserName }) => {
  test.skip(browserName !== 'chromium', 'touch through CDP')
  const [a, b, c] = await three(minbox)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/#')
  const tree = page.getByTestId('sidebar')
  await expect.poll(() => order(page, tree)).toEqual([a.id, b.id, c.id])
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: string, x: number, y: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] })
  const from = await mid(page, c.id, tree)
  const to = await mid(page, a.id, tree)
  // A held finger (past 400 ms), then a move up above alpha.
  await touch('touchStart', from.x, from.y)
  await page.waitForTimeout(600)
  for (let i = 1; i <= 8; i++) await touch('touchMove', from.x, from.y + (to.top + 3 - from.y) * (i / 8))
  await expect(tree.getByTestId('sb-agents')).toHaveAttribute('data-dragging', c.id)
  if (shots) await page.screenshot({ path: join(shots, 'phone-mid-drag.png') })
  await touch('touchEnd', 0, 0)
  await expect.poll(() => order(page, tree)).toEqual([c.id, a.id, b.id])
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-view', 'home')
  // A quick swipe (no hold) is a scroll, not a drag.
  const f2 = await mid(page, b.id, tree)
  await touch('touchStart', f2.x, f2.y)
  for (let i = 1; i <= 5; i++) await touch('touchMove', f2.x, f2.y - i * 12)
  await touch('touchEnd', 0, 0)
  await expect.poll(() => order(page, tree)).toEqual([c.id, a.id, b.id])
  // A tap opens the agent.
  const t = await mid(page, a.id, tree)
  await touch('touchStart', t.x, t.y)
  await touch('touchEnd', 0, 0)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
})

test('Chief is not listed in the Agent or Status view; what it waits on still counts, said in the title', async ({ page, minbox }) => {
  const w = await startAgent(minbox, 'worker')
  await api(minbox, 'POST', '/api/chief/start', {})
  let chief: { id: string; project_id: string } | null = null
  await expect
    .poll(async () => {
      const st = await api(minbox, 'GET', '/api/chief')
      if (st.session?.status === 'idle') chief = { id: st.session_id, project_id: st.session.project_id }
      return st.session?.status
    }, { timeout: 15_000 })
    .toBe('idle')
  const t = await api(minbox, 'POST', '/api/v3/tasks', { project_id: chief!.project_id, title: 'Chief asks something', session_id: chief!.id })
  await api(minbox, 'PATCH', `/api/v3/tasks/${t.id}`, { status: 'needs_you' })
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url)
  await expect.poll(() => order(page)).toEqual([w.id])
  await expect(sb(page).locator(`[data-testid="sb-task"][data-task="${t.id}"]`)).toHaveCount(0)
  const summary = sb(page).getByTestId('sb-summary')
  await expect(summary).toHaveAttribute('title', /1 from Chief\)/)
  await sb(page).getByTestId('sb-group').locator('button[data-value="status"]').click()
  await expect(sb(page).getByTestId('sb-status-group').first()).toHaveCount(0)
  await expect(sb(page).locator(`[data-testid="sb-task"][data-task="${t.id}"]`)).toHaveCount(0)
})
