// The agent list's marks (the phone's Agents tab; the desktop sidebar has no agent list), one meaning per colour: amber = needs you, blue = unread or working, "!" = stuck.
// A project heading: [icon if set] name … [amber needs-you count] [+], with no identity colour square and
// no status dot; folded, the agents' unread summed as a blue count. An agent row: [status dot] name kind
// … [!] [blue unread], with no stale ("restart needed") mark. Every mark says what it means in a tooltip.
// SIDEBAR_SHOTS=<dir> saves light and dark screenshots of the list.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { agentReply, api, say, startAgent, taskNamed } from './v3'

async function snap(page: Page, name: string) {
  const dir = process.env.SIDEBAR_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.getByTestId('agents-view').screenshot({ path: join(dir, name + '.png') })
}

test('project headings and agent rows show only the needed marks', async ({ page, stuckMinbox: m }) => {
  const a = await startAgent(m, 'api')
  await say(m, a, 'please fix the gauge reading on the dashboard')
  const gauge = await taskNamed(m, /Fix the gauge reading/)
  await agentReply(m, a, /created a task/)
  await api(m, 'PATCH', `/api/v3/tasks/${gauge.id}`, { status: 'needs_you' })
  // A second agent in the same project, held at a startup prompt: stuck.
  await api(m, 'POST', '/api/sessions', { cwd: join(m.dataDir, 'proj'), name: 'web', env: { FAKE_TRUST_PROMPT: '1' } })
  // Stale for api: an older mod than a start would load now (the banner only, no sidebar mark).
  execFileSync('sqlite3', [join(m.dataDir, 'minbox.db')], { input: `.timeout 5000\nUPDATE sessions SET run_plugin='oldplugin000' WHERE id='${a.id}';\n` })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(m.url + '/#v=agents')
  const head = page.locator(`[data-testid="agent-group-head"][data-project="${a.project_id}"]`)
  await expect(head).toHaveCount(1)
  // No identity colour square, no status dot.
  await expect(head.locator('.v-proj-dot')).toHaveCount(0)
  await expect(head.getByTestId('project-dot')).toHaveCount(0)
  await expect(head.locator('.proj-tint')).toHaveCount(0)
  // The amber needs-you count, with its words.
  const waiting = head.getByTestId('project-waiting')
  await expect(waiting).toHaveText('1')
  await expect(waiting).toHaveAttribute('title', '1 task needs you')
  // Unfolded: no unread on the heading (the rows have it).
  await expect(head.getByTestId('project-unread')).toHaveCount(0)

  const api_ = page.getByTestId('agent-row').filter({ hasText: 'api' })
  const web = page.getByTestId('agent-row').filter({ hasText: 'web' })
  // The status dot says what it means: amber, needs you.
  await expect(api_.getByTestId('agent-dot')).toHaveAttribute('title', 'Needs you')
  await expect(api_.getByTestId('agent-dot')).toHaveClass(/d-wait/)
  // Unread: a blue count in the badge column.
  const unread = (await api(m, 'GET', '/api/sessions')).find((x: any) => x.id === a.id).unread as number
  expect(unread).toBeGreaterThan(0)
  await expect(api_.getByTestId('agent-marks').getByTestId('agent-unread')).toHaveText(String(unread))
  await expect(api_.getByTestId('agent-unread')).toHaveAttribute('title', `${unread} unread`)
  // Stale (the API says so), but no mark on the row.
  await expect.poll(async () => (await api(m, 'GET', '/api/sessions')).find((x: any) => x.id === a.id)?.stale).toBe(true)
  await expect(api_.getByTestId('agent-stale-mark')).toHaveCount(0)
  await expect(api_.locator('.v-stale-mark')).toHaveCount(0)

  // Stuck: the "!" sits in the badge column (right of the name), with its reason as the tooltip.
  const mark = web.getByTestId('agent-stuck-mark')
  await expect(mark).toBeVisible({ timeout: 15_000 })
  await expect(web.getByTestId('agent-marks').getByTestId('agent-stuck-mark')).toHaveCount(1)
  await expect(web.locator('.v-nm').getByTestId('agent-stuck-mark')).toHaveCount(0)
  expect((await mark.getAttribute('title')) ?? '').not.toBe('')
  const nm = (await web.locator('.v-nm').boundingBox())!
  const mb = (await mark.boundingBox())!
  expect(mb.x).toBeGreaterThanOrEqual(nm.x + nm.width - 1)

  await page.emulateMedia({ colorScheme: 'light' })
  await snap(page, 'sidebar-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await snap(page, 'sidebar-dark')

  // Folded: the needs-you count and the unread summed as a blue count, as an agent row's.
  await head.getByTestId('project-fold').click()
  const pu = head.getByTestId('project-unread')
  await expect(pu).toHaveText(String(unread))
  await expect(pu).toHaveClass(/\bv-badge\b/)
  await expect(pu).toHaveClass(/\bu\b/)
  await expect(pu).toHaveAttribute('title', `${unread} unread`)
  const rowBg = await page.evaluate(() => {
    const el = document.createElement('span')
    el.className = 'v-badge u'
    document.querySelector('[data-testid="agents-view"]')!.appendChild(el)
    const bg = getComputedStyle(el).backgroundColor
    el.remove()
    return bg
  })
  expect(await pu.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(rowBg)
  await expect(waiting).toHaveText('1')
  await page.emulateMedia({ colorScheme: 'light' })
  await snap(page, 'sidebar-folded-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await snap(page, 'sidebar-folded-dark')
})
