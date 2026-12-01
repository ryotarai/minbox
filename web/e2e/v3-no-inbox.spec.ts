// There is no Inbox (web/src/v3/V3App.tsx): the sidebar has no Inbox row and the palette no "Open
// Inbox"; the home address opens the agent that most needs the person (the sidebar's Agent view order),
// or the Agents screen with no agent; old Inbox links (#v=inbox, a task selected in it) land the same
// way, a task in its agent's page. Settings opened directly goes back to "‹ Agents". A task is set aside
// from its menu (Later). On a phone the Home tab is the sidebar's list. NOINBOX_SHOTS=<dir> saves
// screenshots (desktop landing, phone home, Settings).
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { api, board, sidebarRecentOff, startAgent } from './v3'

const shots = process.env.NOINBOX_SHOTS
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: join(shots, name + '.png') })
}

test('no agent: the home address opens the Agents screen; no Inbox row, route or palette action', async ({ page, minbox: m }) => {
  await page.goto(m.url)
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await expect.poll(() => new URL(page.url()).hash).toContain('v=agents')
  await expect(page.getByTestId('sidebar')).toBeVisible()
  await expect(page.getByTestId('nav-inbox')).toHaveCount(0)
  await expect(page.getByTestId('inbox')).toHaveCount(0)
  // An old Inbox link: the same landing.
  await page.goto(m.url + '/#v=inbox')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await expect(page.getByTestId('inbox')).toHaveCount(0)
  // The palette has no Open Inbox.
  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+k`)
  await page.getByTestId('palette-input').fill('>inbox')
  await expect(page.locator('[data-testid="palette-item"][data-id="inbox"]')).toHaveCount(0)
})

test('the home address opens the agent that needs the person; an old Inbox task link opens the task in its agent', async ({ page, minbox: m }) => {
  const asks = await startAgent(m, 'asks')
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: asks.project_id, title: 'Pick the cache', session_id: asks.id })
  await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, { status: 'needs_you' })
  // The most recently active agent, but nothing waits on the person there.
  await startAgent(m, 'calm')
  await page.goto(m.url)
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', asks.id)
  await expect.poll(() => new URL(page.url()).hash).toContain('s=' + asks.id)
  await expect(page.getByTestId('nav-inbox')).toHaveCount(0)
  await expect(page.locator(`[data-testid="sb-agent"][data-session="${asks.id}"]`)).toHaveClass(/\bsel\b/)
  await shot(page, 'desktop-landing')

  // An Inbox link with its selected task: the task in its agent's page.
  await page.goto(m.url + '/#k=' + t.id)
  await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', t.id)
  await expect.poll(() => new URL(page.url()).hash).toContain('v=agent')

})

test('Settings opened directly: ‹ Agents leads to the Agents screen', async ({ page, minbox: m }) => {
  await startAgent(m, 'api')
  await page.goto(m.url + '/#v=settings')
  const back = page.getByTestId('settings-back')
  await expect(back).toHaveText('Agents')
  await expect(back).toHaveAccessibleName('Back to Agents')
  await shot(page, 'settings')
  await back.click()
  await expect(page.getByTestId('agents-view')).toBeVisible()
})

test('a task is set aside from its menu (Later) and brought back', async ({ page, minbox: m }) => {
  const a = await startAgent(m, 'api')
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Tidy the logs', session_id: a.id })
  await sidebarRecentOff(page)
  await page.goto(m.url)
  const row = page.locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(row).toHaveAttribute('data-state', 'work')
  await row.click({ button: 'right' })
  await page.getByTestId('menu-later').click()
  // Later is not in the default filter: the row goes; the server keeps it.
  await expect(row).toHaveCount(0)
  await expect.poll(async () => (await board(m)).tasks.find((x: any) => x.id === t.id)?.later_at ?? null).not.toBeNull()
  // Shown with Later checked: in Later; its menu brings it back.
  await page.getByTestId('sb-filter').click()
  await page.getByTestId('sb-filter-later').check()
  await page.keyboard.press('Escape')
  await expect(row).toHaveAttribute('data-state', 'later')
  await row.click({ button: 'right' })
  await page.getByTestId('menu-move-back').click()
  await expect(row).toHaveAttribute('data-state', 'work')
  await expect.poll(async () => (await board(m)).tasks.find((x: any) => x.id === t.id)?.later_at ?? null).toBeNull()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('Now is the Home tab (what waits on the person, then the tasks in progress); the Agents tab is the sidebar list: Agent / Status / Actions; a task opens in its agent', async ({ page, minbox: m }) => {
    const a = await startAgent(m, 'api')
    const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the gauge reading', session_id: a.id })
    await page.goto(m.url)
    const tabs = page.getByTestId('phone-tabs').locator(':scope > button')
    expect(await tabs.evaluateAll((bs) => bs.map((b) => b.getAttribute('data-testid')))).toEqual(['tab-home', 'tab-agents', 'tab-chief'])
    await expect(page.getByTestId('tab-home')).toHaveClass(/\bon\b/)
    const home = page.getByTestId('phone-home')
    await expect(home).toBeVisible()
    await expect(home.getByTestId('now-empty')).toBeVisible()
    const row = home.getByTestId('now-list').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
    await expect(row).toBeVisible()
    await shot(page, 'phone-home')

    await row.tap()
    await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
    await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', t.id)

    await page.getByTestId('tab-agents').tap()
    const tree = page.getByTestId('phone-agents-tree')
    await expect(tree.getByTestId('sb-group')).toBeVisible()
    await expect(tree.locator(`[data-testid="sb-agent"][data-session="${a.id}"]`)).toBeVisible()
    await tree.locator('[data-testid="sb-group"] [data-value="status"]').tap()
    await expect(tree.getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'status')
    await tree.locator('[data-testid="sb-group"] [data-value="all"]').tap()
    await expect(tree.getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'all')
  })
})
