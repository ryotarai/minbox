// "/goal" in the reply box sets a goal for the agent (the one way to make a goal from the UI): "/" at
// the start offers the slash commands (keyboard: ↓ ↑, ↵ / Tab picks, Esc hides); with "/goal" the box
// says how it reads (first line = outcome, "- " lines = done when) and Send becomes "Set goal"; Esc
// drops the prefix. In a task's view the task serves the new goal. ⌘K › Set a goal starts one.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { api, startAgent } from './v3'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

/** GOAL_CMD_SHOTS=<dir>: screenshots (dark) for review. */
async function snap(page: Page, name: string) {
  const dir = process.env.GOAL_CMD_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, name + '.png') })
}

const goalNamed = async (minbox: { url: string }, title: string) => {
  let id = ''
  await expect
    .poll(async () => {
      const b = await api(minbox as never, 'GET', '/api/v3/board')
      id = b.tasks.find((t: any) => t.title === title && t.kind === 'goal')?.id ?? ''
      return id
    })
    .not.toBe('')
  return (await api(minbox as never, 'GET', `/api/v3/tasks/${id}`)).task
}

test('stream: "/" offers /goal (keyboard), the hint and "Set goal", Esc drops the prefix, criteria from "- " lines', async ({ page, minbox }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  const a = await startAgent(minbox, 'api')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const box = page.getByTestId('composer').getByTestId('composer-text')
  const send = page.getByTestId('composer').getByTestId('composer-send')
  await box.click()

  // "/" at the start: the commands, the first one selected; ↓ keeps it (one command); ↵ picks it.
  await box.press('/')
  const list = page.getByTestId('slash-commands')
  await expect(list).toBeVisible()
  await expect(list.getByTestId('slash-command')).toHaveCount(1)
  await expect(list.getByTestId('slash-command').first()).toHaveAttribute('aria-selected', 'true')
  await expect(list.getByTestId('slash-command').first()).toContainText('/goal')
  await snap(page, 'stream-slash-popup')
  await box.press('ArrowDown')
  await expect(list.getByTestId('slash-command').first()).toHaveAttribute('aria-selected', 'true')
  // Esc hides it for this text; typing on brings it back.
  await box.press('Escape')
  await expect(list).toHaveCount(0)
  await box.press('g')
  await expect(list).toBeVisible()
  await box.press('Enter')
  await expect(box).toHaveValue('/goal ')
  await expect(list).toHaveCount(0)

  // The hint and the button: no outcome yet, so Set goal is off.
  const hint = page.getByTestId('goal-hint')
  await expect(hint).toBeVisible()
  await expect(hint).toContainText('Creates a goal for api')
  await expect(hint).toContainText('First line = outcome · “- ” lines = done when')
  await expect(send).toHaveText(/Set goal/)
  await expect(send).toHaveAttribute('aria-label', 'Set goal')
  await expect(send).toBeDisabled()

  await box.pressSequentially('Checkout is fast')
  await expect(hint).toContainText('none yet: api proposes them')
  await box.press('Enter')
  await box.pressSequentially('- p95 under 300 ms')
  await box.press('Enter')
  await box.pressSequentially('* No N+1 queries')
  await expect(hint).toContainText('2 criteria')
  await expect(send).toBeEnabled()
  await snap(page, 'stream-goal-hint')

  // Esc: the words stay, as a plain message.
  await box.press('Escape')
  await expect(box).toHaveValue('Checkout is fast\n- p95 under 300 ms\n* No N+1 queries')
  await expect(hint).toHaveCount(0)
  await expect(send).toHaveText(/Send/)
  // Typing the prefix again (case does not matter) is a goal again.
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0))
  await box.pressSequentially('/GOAL ')
  await expect(hint).toBeVisible()
  await box.press(`${MOD}+Enter`)
  await expect(box).toHaveValue('')
  await expect(page.getByTestId('notice').filter({ hasText: 'Goal set for api' })).toBeVisible()

  const g = await goalNamed(minbox, 'Checkout is fast')
  expect(g.criteria).toEqual([
    { text: 'p95 under 300 ms', done: false },
    { text: 'No N+1 queries', done: false },
  ])
  expect(g.agents.map((x: any) => x.session_id)).toEqual([a.id])
  expect(g.auto.state).toBe('') // no autonomous run unless started on the goal
  // The agent reads the goal and is asked to pursue it.
  const s = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
  const m = s.messages.find((x: any) => x.author === 'user' && (x.body ?? '').includes(`I set you a goal (minbox goal ${g.id}): Checkout is fast`))
  expect(m).toBeTruthy()
  expect(m.body).toContain('1. [ ] p95 under 300 ms')
  expect(m.body).toContain('Pursue it now.')
  // It shows in the sidebar.
  await expect(page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${g.id}"]`)).toContainText('Checkout is fast')
})

test('task view: /goal makes a goal the task serves; no criteria asks the agent to propose them; ⌘K › Set a goal', async ({ page, minbox }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  const a = await startAgent(minbox, 'api')
  const t = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Fix the login bug', session_id: a.id })
  await page.goto(`${minbox.url}/#v=task&k=${t.id}`)
  const comp = page.getByTestId('task-composer')
  const box = comp.getByTestId('composer-text')
  await expect(box).toBeVisible()

  // ⌘K › Set a goal puts "/goal " in the box.
  await page.keyboard.press(`${MOD}+k`)
  await page.getByTestId('palette-input').fill('set a goal')
  await page.keyboard.press('Enter')
  await expect(box).toHaveValue('/goal ')
  await expect(box).toBeFocused()
  await box.pressSequentially('Login works on Safari')
  const hint = comp.getByTestId('goal-hint')
  await expect(hint).toContainText('Creates a goal for api that this task serves')
  await expect(hint).toContainText('none yet: api proposes them')
  // A goal goes to the agent: no "Send without task" beside it.
  await expect(comp.getByTestId('composer-send-untagged')).toHaveCount(0)
  await snap(page, 'task-goal-hint')
  await comp.getByTestId('composer-send').click()
  await expect(box).toHaveValue('')

  const g = await goalNamed(minbox, 'Login works on Safari')
  expect(g.criteria).toEqual([])
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/tasks/${t.id}`)).task.parent_id).toBe(g.id)
  const s = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
  const m = s.messages.find((x: any) => x.author === 'user' && (x.body ?? '').includes(`(minbox goal ${g.id})`))
  expect(m.body).toContain('no "done when" criteria yet: first propose')
  expect(m.body).toContain(`The task ${t.id} (Fix the login bug) serves it.`)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the slash popup and the hint fit a phone; tap to pick, Set goal sends', async ({ page, minbox }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    const a = await startAgent(minbox, 'api')
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    const box = page.getByTestId('composer-text')
    await expect(box).toBeVisible()
    await box.tap()
    await box.pressSequentially('/go')
    const opt = page.getByTestId('slash-command')
    await expect(opt).toBeVisible()
    const ob = (await page.getByTestId('slash-commands').boundingBox())!
    expect(ob.x).toBeGreaterThanOrEqual(0)
    expect(ob.x + ob.width).toBeLessThanOrEqual(390)
    await snap(page, 'phone-slash-popup')
    await opt.tap()
    await expect(box).toHaveValue('/goal ')
    await box.pressSequentially('Release 2.0 shipped')
    await box.press('Enter')
    await box.pressSequentially('- Changelog written')
    await box.press('Enter')
    await box.pressSequentially('- Tag pushed')
    const hint = page.getByTestId('goal-hint')
    await expect(hint).toContainText('2 criteria')
    for (const el of [hint, page.getByTestId('composer-send')]) {
      const b = (await el.boundingBox())!
      expect(b.x + b.width).toBeLessThanOrEqual(390)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await snap(page, 'phone-goal-hint')
    await page.getByTestId('composer-send').tap()
    await expect(box).toHaveValue('')
    const g = await goalNamed(minbox, 'Release 2.0 shipped')
    expect(g.criteria.map((c: any) => c.text)).toEqual(['Changelog written', 'Tag pushed'])
  })
})
