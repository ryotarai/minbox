// The answer dock's scope (CatchupPane.tsx ActionsDock, the dock host): in an agent's stream only that agent's open
// requests, in a task only that task's (as the desktop's Actions pane), never another agent's card.
//  - With none left here the dock shows no card, only "N waiting elsewhere ›" while something waits
//    elsewhere; a tap on it (and only a tap) opens the home (the sidebar, every request in its dock). After answering the last one here nothing moves on.
//  - Nothing waiting anywhere: no dock at all.
//  - The head's "1 here · N more elsewhere" counts every other agent's and task's.
// Sizes: an iPhone (390x844) and an iPhone Duo's inner screen upright (669x867), both phone layouts.
// DOCK_SCOPE_SHOTS=<dir> saves screenshots.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const SHOTS = process.env.DOCK_SCOPE_SHOTS
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function task(m: Minbox, a: Agent, title: string) {
  return (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string; title: string }
}

async function ask(m: Minbox, a: Agent, taskId: string, requests: unknown[]) {
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: taskId, task_status: 'needs_you', body: 'Before I go on.', requests })
  let out: any[] = []
  await expect.poll(async () => (out = ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).filter((r) => r.task_id === taskId)).length).toBe(requests.length)
  return out
}

const status = async (m: Minbox, id: string) => ((await api(m, 'GET', '/api/v3/requests?status=all')).requests as any[]).find((x) => x.id === id)?.status

for (const vp of [
  { name: '390x844', width: 390, height: 844 },
  { name: '669x867', width: 669, height: 867 },
]) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true })

    test(`${vp.name}: an agent's stream shows only its own requests; after the last, no other agent's card, only "N waiting elsewhere" which opens the home on a tap`, async ({ page, minbox }) => {
      const a = await startAgent(minbox, 'minbox')
      const b = await startAgent(minbox, 'notype', 'other')
      const ta = await task(minbox, a, 'iOS app')
      const tb = await task(minbox, b, 'Android bubble input')
      const [qa] = await ask(minbox, a, ta.id, [{ kind: 'question', title: 'How should the Duo check go?', choices: [{ label: 'Allow automation' }, { label: 'I will check by hand' }] }])
      const [qb] = await ask(minbox, b, tb.id, [{ kind: 'question', title: 'Send the new pairing code and IP:port', style: 'text' }])
      await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
      const dock = page.getByTestId('action-dock')
      await expect(dock).toHaveAttribute('data-request', qa.id)
      await expect(dock.getByTestId('dock-count')).toHaveText('1 here · 1 more elsewhere')
      await expect(dock).not.toContainText('Send the new pairing code')
      await shot(page, `${vp.name}-stream-mine`)

      // The last one here answered: no card comes in (B's least of all), nothing navigates.
      await dock.locator('[data-testid="cu-choice"][data-label="Allow automation"]').tap()
      await expect.poll(() => status(minbox, qa.id), { timeout: 10_000 }).toBe('answered')
      await expect(dock.getByTestId('dock-elsewhere')).toHaveText('1 waiting elsewhere')
      await expect(dock).not.toHaveAttribute('data-request', /.+/)
      await expect(dock.locator('.cu-card')).toHaveCount(0)
      await expect(dock).not.toContainText('Send the new pairing code')
      await page.waitForTimeout(600)
      await expect(page).toHaveURL(new RegExp(`s=${a.id}`))
      await expect(dock.getByTestId('dock-elsewhere')).toBeVisible()
      // One line: far smaller than a card.
      expect((await dock.boundingBox())!.height).toBeLessThanOrEqual(48)
      await shot(page, `${vp.name}-stream-elsewhere`)

      // A tap opens the home (the sidebar), whose dock has B's request.
      await dock.getByTestId('dock-elsewhere').tap()
      await expect(page.getByTestId('sidebar')).toBeVisible()
      await expect(page.getByTestId('action-dock')).toHaveAttribute('data-request', qb.id)
    })

    test(`${vp.name}: an agent with no requests while another has some shows the line; nothing anywhere shows no dock`, async ({ page, minbox }) => {
      const a = await startAgent(minbox, 'minbox')
      const b = await startAgent(minbox, 'notype', 'other')
      const tb = await task(minbox, b, 'Android bubble input')
      await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
      await expect(page.getByTestId('stream-view')).toBeVisible()
      await page.waitForTimeout(500)
      await expect(page.getByTestId('action-dock')).toHaveCount(0)
      await shot(page, `${vp.name}-stream-none`)
      const [qb] = await ask(minbox, b, tb.id, [{ kind: 'action', title: 'Plug the phone in' }])
      const dock = page.getByTestId('action-dock')
      await expect(dock.getByTestId('dock-elsewhere')).toHaveText('1 waiting elsewhere', { timeout: 5_000 })
      await expect(dock).not.toContainText('Plug the phone in')
      // Withdrawn by its agent: nothing waits anywhere, so the dock goes.
      await asAgent(minbox, b, 'POST', '/api/agent/messages', { task_id: tb.id, task_status: 'working', body: 'Never mind.', requests: [] })
      await expect.poll(() => status(minbox, qb.id)).toBe('withdrawn')
      await expect(page.getByTestId('action-dock')).toHaveCount(0, { timeout: 5_000 })
    })

    test(`${vp.name}: a task shows only its own requests (not its agent's other tasks', not another agent's)`, async ({ page, minbox }) => {
      const a = await startAgent(minbox, 'minbox')
      const b = await startAgent(minbox, 'notype', 'other')
      const t1 = await task(minbox, a, 'iOS app')
      const t2 = await task(minbox, a, 'Web dock')
      const tb = await task(minbox, b, 'Android bubble input')
      const [q1] = await ask(minbox, a, t1.id, [{ kind: 'question', title: 'Which simulator?', choices: [{ label: 'Duo' }, { label: 'iPhone 16' }] }])
      const [q2] = await ask(minbox, a, t2.id, [{ kind: 'action', title: 'Check the dock on the phone' }])
      await ask(minbox, b, tb.id, [{ kind: 'action', title: 'Plug the phone in' }])
      await page.goto(minbox.url + `/#v=task&k=${t1.id}`)
      await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', t1.id)
      const dock = page.getByTestId('action-dock')
      await expect(dock).toHaveAttribute('data-request', q1.id)
      await expect(dock.getByTestId('dock-count')).toHaveText('1 here · 2 more elsewhere')
      await expect(dock.getByTestId('cu-next')).toHaveCount(0)
      await shot(page, `${vp.name}-task-mine`)
      await dock.locator('[data-testid="cu-choice"][data-label="Duo"]').tap()
      await expect.poll(() => status(minbox, q1.id), { timeout: 10_000 }).toBe('answered')
      // Not even the same agent's other task moves in.
      await expect(dock.getByTestId('dock-elsewhere')).toHaveText('2 waiting elsewhere')
      await expect(dock).not.toHaveAttribute('data-request', q2.id)
      await expect(dock).not.toContainText('Check the dock on the phone')
      await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', t1.id)
      await shot(page, `${vp.name}-task-elsewhere`)
    })
  })
}
