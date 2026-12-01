// The agent's Tasks list shows the tasks it finished today between OPEN TASKS and the folded EARLIER
// THIS WEEK: DONE TODAY (done since the start of the day: the Inbox's Done rule, inboxState isDoneIn),
// newest first, one muted line each (a small green check, no subtitle or progress), still opening. Once
// the day has passed, a task folds into EARLIER THIS WEEK (each done task is in one of the two only).
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { expect, test } from './fixtures'
import { api, say, startAgent, taskNamed } from './v3'

const SHOTS = process.env.RECENT_DONE_SHOTS // a folder: screenshots (light and dark)
async function snap(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  }
}

test('done today: between open and earlier this week, muted, and folded once the day has passed', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const gauge = await taskNamed(minbox, /Fix the gauge reading/)
  // Six tasks done one after another, all today.
  const done: { id: string }[] = []
  for (let i = 1; i <= 6; i++) {
    const t = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: `Finished chore ${i}`, session_id: a.id })
    await api(minbox, 'PATCH', `/api/v3/tasks/${t.id}`, { status: 'done' })
    done.push(t)
    await new Promise((r) => setTimeout(r, 15))
  }
  await page.clock.install()
  await page.setViewportSize({ width: 390, height: 844 }) // a phone: the agent's sheet lists its tasks (a desktop and a tablet list them in the sidebar)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}&tab=tasks`)

  const list = page.getByTestId('agent-side').getByTestId('agent-tasks')
  const recent = list.getByTestId('agent-tasks-recent')
  const folded = list.locator('details.v-donelist')
  const rowOf = (id: string) => list.locator(`[data-testid="agent-task"][data-task="${id}"]`)
  await expect(rowOf(gauge.id)).toBeVisible()
  await expect(recent).toContainText('DONE TODAY 6')
  await expect(recent.getByTestId('agent-task')).toHaveCount(6)
  // Newest first; none folded yet.
  await expect(recent.getByTestId('agent-task').first()).toHaveAttribute('data-task', done[5].id)
  await expect(recent.getByTestId('agent-task').last()).toHaveAttribute('data-task', done[0].id)
  await expect(folded).toHaveCount(0)

  // Order: the open task, then DONE TODAY.
  const order = await list.evaluate((el) => {
    const open = el.querySelector('[data-testid="agent-task"]:not([data-recent-done])')!
    const rec = el.querySelector('[data-testid="agent-tasks-recent"]')!
    return !!(open.compareDocumentPosition(rec) & Node.DOCUMENT_POSITION_FOLLOWING)
  })
  expect(order).toBe(true)

  // Muted: dimmer title color, smaller text, one line, no subtitle or progress; shorter than the open card.
  const work = rowOf(gauge.id)
  const r1 = rowOf(done[5].id)
  const look = (l: typeof work) => l.locator('.v-a').evaluate((e) => ({ color: getComputedStyle(e).color, size: parseFloat(getComputedStyle(e).fontSize) }))
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    const [w, r] = [await look(work), await look(r1)]
    expect(r.color).not.toBe(w.color)
    expect(r.size).toBeLessThan(w.size)
  }
  await expect(r1.getByTestId('task-standing')).toHaveCount(0)
  await expect(r1.getByTestId('progress')).toHaveCount(0)
  await expect(r1.locator('.v-rd-check')).toBeVisible()
  expect((await r1.boundingBox())!.height).toBeLessThan((await work.boundingBox())!.height)
  await snap(page, 'recent-done')

  // Still a task: its row (no checkbox) opens it.
  await expect(list.locator('input[type="checkbox"]')).toHaveCount(0)
  await r1.click()
  await expect(page).toHaveURL(new RegExp(`[#&]k=${done[5].id}`))
  await expect(page.getByTestId('agent-task-detail')).toBeVisible()
  await page.goBack()
  await expect(list).toBeVisible()

  // A day later they all fold into EARLIER THIS WEEK.
  await page.clock.fastForward('24:01:00')
  await expect(recent).toHaveCount(0)
  await expect(folded.locator('summary')).toContainText('EARLIER THIS WEEK 6')
  await expect(rowOf(gauge.id)).toBeVisible()
})
