// One look for every list (sidebar.css: .sb-task and its --row-py; catchup.css: .cu-card): rows and items
// apart by whitespace, with no borders, card backgrounds or divider lines; a subtle rounded background
// only on the selected (or hovered) row. A rich row's second line starts with the state in a coloured
// word; its first line ends with the time. Compact keeps one tight line. The phone's dock wraps a long
// choice inside the screen.
// PHONE_SHOTS=<dir> saves a desktop screenshot of the sidebar and the Catch up / Actions pane.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const SHOTS = process.env.PHONE_SHOTS

async function task(m: Minbox, a: Agent, title: string) {
  return (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string; title: string }
}

const look = (el: Element) => {
  const cs = getComputedStyle(el)
  return { border: [cs.borderTopWidth, cs.borderBottomWidth, cs.borderLeftWidth, cs.borderRightWidth], bg: cs.backgroundColor, shadow: cs.boxShadow }
}

test('desktop: the sidebar rows and the Actions pane items have no borders or card backgrounds; rich rows say their state; compact is one line', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api-server')
  const login = await task(minbox, a, 'Login redirect loop')
  const hooks = await task(minbox, a, 'Retry failed webhooks')
  const docs = await task(minbox, a, 'Fix the docs typo')
  await task(minbox, a, 'Sidebar density toggle')
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: hooks.id, task_status: 'working', body: 'Writing the backoff tests.' })
  await asAgent(minbox, a, 'POST', '/api/agent/messages', {
    task_id: login.id,
    task_status: 'needs_you',
    body: 'One thing first.',
    requests: [
      { kind: 'question', title: 'Which session store should the fix use?', body: 'Sessions must survive the /callback redirect.', choices: [{ label: 'Redis', recommended: true, pros: ['Already in staging'], cons: ['One more dependency'] }, { label: 'Postgres', pros: ['No new infra'] }] },
      { kind: 'action', title: 'Clear the CI cache' },
    ],
  })
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets: ['The loop comes from the cookie being **dropped** on the /callback redirect.', 'The fix is ready; it needs a session store.'], status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${login.id}`)
  const sb = page.getByTestId('sidebar')
  const row = sb.locator(`[data-testid="sb-task"][data-task="${login.id}"]`)
  const other = sb.locator(`[data-testid="sb-task"][data-task="${hooks.id}"]`)
  await expect(row).toHaveAttribute('aria-current', 'true')
  await expect(row.getByTestId('sb-task-icon')).toHaveAttribute('aria-label', 'Needs you')
  // The hierarchy, compact: the agent's dot at the row's left content edge (no fold column before it; the
  // chevron follows the name), a task's status icon one small step in, under the agent's name, so the title
  // keeps the width (before: dot 28px, icon 43px, title 59px from the sidebar's edge; now 14, 29, 45).
  const agentRow = sb.locator(`[data-testid="sb-agent"][data-session="${a.id}"]`)
  const sbX = (await sb.boundingBox())!.x
  const nameX = (await agentRow.locator('.sb-nm').boundingBox())!.x
  const dotX = (await agentRow.getByTestId('sb-agent-dot').boundingBox())!.x
  expect(dotX - (await agentRow.boundingBox())!.x).toBeLessThanOrEqual(10)
  expect((await agentRow.getByTestId('sb-agent-fold').boundingBox())!.x).toBeGreaterThan(nameX)
  for (const r of [row, other]) {
    const iconX = (await r.getByTestId('sb-task-icon').boundingBox())!.x
    expect(Math.abs(iconX - nameX)).toBeLessThanOrEqual(2)
    expect(iconX).toBeGreaterThan(dotX + 8)
    expect(iconX - dotX).toBeLessThanOrEqual(16)
    expect((await r.locator('.sb-tt').boundingBox())!.x - sbX).toBeLessThanOrEqual(48)
  }
  await expect(other.getByTestId('sb-task-icon')).toHaveAttribute('aria-label', /^Working\b/)
  await expect(other.getByTestId('sb-task-sub')).toContainText('Writing the backoff tests')
  await expect(other.getByTestId('sb-task-time')).toBeVisible()
  // No border, no shadow; the selected row only a background; the others none.
  const sel = await row.evaluate(look)
  expect(sel.border).toEqual(['0px', '0px', '0px', '0px'])
  expect(sel.shadow).toBe('none')
  expect(sel.bg).not.toBe('rgba(0, 0, 0, 0)')
  expect((await other.evaluate(look)).bg).toBe('rgba(0, 0, 0, 0)')
  // Rows apart by whitespace: the next row starts below the first's bottom, nothing drawn between.
  // The pane's item (one at a time, the pager over it): a section, no border, no background.
  const pane = page.getByTestId('catchup-pane')
  const items = pane.getByTestId('cu-actions').locator('.cu-card')
  await expect(pane.getByTestId('cu-pos')).toHaveText('1 of 2')
  for (const i of [0, 1]) {
    await expect(items).toHaveCount(1)
    const l = await items.evaluate(look)
    expect(l.border).toEqual(['0px', '0px', '0px', '0px'])
    expect(l.bg).toBe('rgba(0, 0, 0, 0)')
    if (i === 0) await pane.getByTestId('cu-next').click()
  }
  await pane.getByTestId('cu-prev').click()
  expect((await pane.getByTestId('cu-catchup').evaluate(look)).border).toEqual(['0px', '0px', '0px', '0px'])
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true })
    await page.screenshot({ path: join(SHOTS, 'desktop-sidebar-pane.png') })
  }
  // Another row selected (Working), the Needs-you one beside it: no colored bar on either side of any row.
  await other.click()
  await expect(other).toHaveAttribute('aria-current', 'true')
  for (const r of [row, other]) expect((await r.evaluate(look)).shadow).toBe('none')
  // A background means only "selected": the Needs-you row has none; hover is lighter than selected.
  const plain = sb.locator(`[data-testid="sb-task"][data-task="${docs.id}"]`)
  await plain.hover()
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
    await page.waitForTimeout(150)
    const selBg = (await other.evaluate(look)).bg
    const hoverBg = (await plain.evaluate(look)).bg
    expect((await row.evaluate(look)).bg).toBe('rgba(0, 0, 0, 0)')
    expect(selBg).not.toBe('rgba(0, 0, 0, 0)')
    expect(hoverBg).not.toBe('rgba(0, 0, 0, 0)')
    expect(hoverBg).not.toBe(selBg)
    if (SHOTS) await sb.screenshot({ path: join(SHOTS, `desktop-sidebar-rows-${theme}.png`) })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
  // Compact: one line a row, tighter.
  const richH = (await other.boundingBox())!.height
  await sb.getByTestId('sb-density').locator('[data-value="compact"]').click()
  await expect(other.locator('.sb-l2')).toHaveCount(0)
  expect((await other.boundingBox())!.height).toBeLessThan(richH)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('a long choice wraps inside the dock; no page scrolls sideways', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    const t = await task(minbox, a, 'Long choice')
    const LONG = 'Keep the current retry schedule but add a jittered exponential backoff capped at five minutes for every webhook delivery attempt'
    await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'needs_you', body: 'Pick one.', requests: [{ kind: 'question', title: 'Which schedule?', choices: [{ label: LONG }, { label: 'Short' }] }] })
    await page.goto(minbox.url + `/#v=agent&s=${a.id}&k=${t.id}`)
    const choice = page.getByTestId('action-dock').locator('[data-testid="cu-choice"]').first()
    await expect(choice).toContainText('jittered exponential')
    const b = (await choice.boundingBox())!
    expect(b.x + b.width).toBeLessThanOrEqual(390)
    expect(b.height).toBeGreaterThan(48)
    const s = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }))
    expect(s.s).toBeLessThanOrEqual(s.c)
  })
})
