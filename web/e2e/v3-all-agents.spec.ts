// All agents, at the top of the agents list: laid out as an agent's page. The Tasks pane lists every
// agent's tasks (the agent list's sections: OPEN TASKS, RECENTLY DONE, DONE THIS WEEK; unread bold),
// each row with a small badge naming its agent. Beside it: "Select a task" (no message box) until a
// task is picked; then that task as in an agent's page (card, checklist, messages, its message box
// to the task's agent), staying in All agents (#v=alltasks&k=…). The task again, back or Esc: "Select a
// task" again. An archived agent's tasks are left out (it is not in the list either).
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'
import { api, bindKeys, startAgent, type Agent } from './v3'

// The panes' keys, picked in Settings › Keyboard (they have none by default: no single keys).
const PANE_KEYS = { terminal: { code: 'KeyT', alt: true }, files: { code: 'KeyF', alt: true }, 'tasks-pane': { code: 'KeyT', alt: true, shift: true } }

/** ALL_AGENTS_SHOTS=<dir>: screenshots (for review). */
async function shot(page: Page, name: string) {
  const dir = process.env.ALL_AGENTS_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, name + '.png') })
}

async function setup(minbox: Parameters<typeof startAgent>[0]) {
  const a = await startAgent(minbox, 'api')
  const b = await startAgent(minbox, 'web')
  const old = await startAgent(minbox, 'old')
  const task = (ag: Agent, title: string) => api(minbox, 'POST', '/api/v3/tasks', { project_id: ag.project_id, title, session_id: ag.id })
  const apiOpen = await task(a, 'Fix the gauge reading')
  const webOpen = await task(b, 'Restyle the login page')
  await api(minbox, 'PATCH', `/api/v3/tasks/${webOpen.id}`, { steps: [{ text: 'Pick the colors', done: true }, { text: 'Restyle the form', done: false }] })
  const webDone = await task(b, 'Ship the footer')
  await api(minbox, 'PATCH', `/api/v3/tasks/${webDone.id}`, { status: 'done' })
  const oldOpen = await task(old, 'Old agent chore')
  await api(minbox, 'POST', `/api/sessions/${old.id}/stop`)
  await expect.poll(async () => (await api(minbox, 'GET', '/api/sessions')).find((x: any) => x.id === old.id)?.status, { timeout: 15_000 }).toBe('ended')
  await api(minbox, 'POST', `/api/sessions/${old.id}/archive`)
  return { a, b, apiOpen, webOpen, webDone, oldOpen }
}

test('All agents: the agent page’s panes; every agent’s tasks in the Tasks pane; a task shows beside it and its reply reaches its agent', async ({ page, minbox }) => {
  await bindKeys(page, PANE_KEYS)
  const { a, b, apiOpen, webOpen, webDone, oldOpen } = await setup(minbox)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/')

  // At the top of the agents list, styled like its rows.
  const agents = page.getByTestId('sidebar').getByTestId('agents')
  const row = agents.getByTestId('all-agents-row')
  await expect(row).toBeVisible()
  await expect(agents.locator('button').first()).toHaveAttribute('data-testid', 'all-agents-row')
  await expect(row).toHaveClass(/\bv-ag\b/)
  await expect(row).toContainText('All agents')
  await expect(row).toContainText('2 open tasks')
  await row.click()
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(row).toHaveClass(/\bsel\b/)
  await expect(row).toHaveAttribute('aria-current', 'true')

  // The panes of an agent's page: the Tasks pane, then the main pane with its header.
  const pane = page.getByTestId('tasks-pane')
  await expect(pane).toHaveAttribute('data-shown', 'true')
  const view = page.locator('.v-main').getByTestId('all-agents-view')
  await expect(view.getByTestId('all-agents-title')).toHaveText('All agents')
  const pb = (await pane.boundingBox())!
  const vb = (await view.boundingBox())!
  expect(pb.x + pb.width).toBeLessThanOrEqual(vb.x + 2)
  // Nothing picked: "Select a task", and no message box (there is no one agent to write to).
  await expect(view.getByTestId('all-agents-empty')).toContainText('Select a task')
  await expect(page.getByTestId('composer')).toHaveCount(0)
  await expect(page.getByTestId('task-composer')).toHaveCount(0)
  // No agent-only controls in the header (no task: no agent they would act on), a hint instead.
  await expect(view.getByTestId('terminal-toggle')).toHaveCount(0)
  await expect(view.getByTestId('agent-actions')).toHaveCount(0)
  await expect(view.getByTestId('all-agents-hint')).toContainText('terminal')

  const list = pane.getByTestId('agent-tasks')
  const rowOf = (id: string) => list.locator(`[data-testid="agent-task"][data-task="${id}"]`)
  await expect(list.locator('.v-sec').first()).toContainText('OPEN TASKS 2')
  await expect(rowOf(apiOpen.id)).toBeVisible()
  await expect(rowOf(webOpen.id)).toBeVisible()
  await expect(rowOf(oldOpen.id)).toHaveCount(0)
  await expect(list.getByTestId('agent-tasks-recent').locator(`[data-task="${webDone.id}"]`)).toBeVisible()
  // Each row names its agent; no checkboxes.
  await expect(rowOf(apiOpen.id).getByTestId('task-agent-badge')).toHaveText(a.name)
  await expect(rowOf(webOpen.id).getByTestId('task-agent-badge')).toHaveText(b.name)
  await expect(rowOf(webDone.id).getByTestId('task-agent-badge')).toHaveText(b.name)
  await expect(list.locator('input[type="checkbox"]')).toHaveCount(0)
  const look = await rowOf(apiOpen.id).getByTestId('task-agent-badge').evaluate((e) => ({ size: parseFloat(getComputedStyle(e).fontSize), bg: getComputedStyle(e).backgroundColor }))
  expect(look.size).toBeLessThan(12)
  expect(look.bg).not.toBe('rgba(0, 0, 0, 0)')
  await shot(page, 'all-agents-desktop')

  // A task: shown beside the pane, as in an agent's page, staying in All agents.
  await rowOf(webOpen.id).click()
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${webOpen.id}$`))
  await expect(rowOf(webOpen.id)).toHaveAttribute('aria-current', 'true')
  await expect(row).toHaveClass(/\bsel\b/)
  const detail = view.getByTestId('agent-task-detail')
  await expect(detail.getByTestId('task-card')).toBeVisible()
  await expect(detail.getByTestId('task-title')).toHaveText('Restyle the login page')
  await expect(detail.getByTestId('task-checklist')).toContainText('Restyle the form')
  await expect(view.getByTestId('all-agents-empty')).toHaveCount(0)
  // The header is the task's agent's alone: no ‹ back nor "All agents ›".
  await expect(view.getByTestId('back')).toHaveCount(0)
  await expect(view.getByTestId('all-agents-title')).toHaveCount(0)
  // The reply goes to the task's agent, about the task.
  const box = detail.getByTestId('task-composer')
  await expect(box.locator('.v-to')).toContainText(b.name)
  await box.getByTestId('composer-text').fill('please use the brand blue')
  await box.getByTestId('composer-send').click()
  await expect(detail.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'please use the brand blue' })).toHaveCount(1)
  await expect
    .poll(async () => {
      const s = await api(minbox, 'GET', `/api/v3/sessions/${b.id}/stream`)
      const m = s.messages.find((x: any) => x.author === 'user' && x.words === 'please use the brand blue')
      return m ? m.tasks.map((t: any) => t.task_id) : null
    })
    .toEqual([webOpen.id])
  const other = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
  expect(other.messages.some((x: any) => x.words === 'please use the brand blue')).toBe(false)
  await shot(page, 'all-agents-desktop-task')

  // Another task replaces it; the shown one again: "Select a task" again.
  await rowOf(apiOpen.id).click()
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${apiOpen.id}$`))
  await expect(detail.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await rowOf(apiOpen.id).click()
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(view.getByTestId('all-agents-empty')).toBeVisible()
  await expect(page.getByTestId('task-composer')).toHaveCount(0)

  // Esc from a picked task: back to "Select a task".
  await rowOf(webOpen.id).click()
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${webOpen.id}$`))
  await page.locator('body').click({ position: { x: 700, y: 10 } })
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(view.getByTestId('all-agents-empty')).toBeVisible()

  // The Tasks pane's key (⌥⇧T here) folds the pane to its strip, as in an agent's page.
  await page.keyboard.press('Alt+Shift+KeyT')
  await expect(pane).toHaveAttribute('data-shown', 'false')
  await page.keyboard.press('Alt+Shift+KeyT')
  await expect(pane).toHaveAttribute('data-shown', 'true')
})

test('All agents: an unread task is bold there too', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await api(minbox, 'POST', `/api/v3/sessions/${a.id}/messages`, { words: 'please fix the gauge reading' })
  let t: any = null
  await expect
    .poll(
      async () => {
        const bd = await api(minbox, 'GET', '/api/v3/board')
        t = bd.tasks.find((x: any) => /Fix the gauge reading/.test(x.title) && x.unread > 0)
        return !!t
      },
      { timeout: 20_000 },
    )
    .toBe(true)
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.goto(minbox.url + '/#v=alltasks')
  const title = page.getByTestId('tasks-pane').locator(`[data-testid="agent-task"][data-task="${t.id}"] .v-a`)
  await expect(title).toHaveAttribute('data-unread', 'true')
  await expect(title).toHaveClass(/v-unr-t/)
})

test('All agents on a phone: no task picked, the tasks list is the page (blocked ones too); a row opens the task there, back comes back to the list, then to Agents', async ({ page, minbox }) => {
  const { a, b, apiOpen, webOpen, webDone } = await setup(minbox)
  const waiting = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Wait for CI', session_id: a.id })
  await api(minbox, 'PATCH', `/api/v3/tasks/${waiting.id}`, { status: 'blocked' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/#v=agents')
  const row = page.getByTestId('agents-view').getByTestId('all-agents-row')
  await expect(row).toBeVisible()
  await row.click()
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(page.getByTestId('tab-tasks')).toHaveClass(/\bon\b/)
  await expect(page.getByTestId('tab-agents')).not.toHaveClass(/\bon\b/)
  const view = page.getByTestId('all-agents-view')
  // The list itself, full width: no "Select a task" hint and no "Tasks N ›" (it is the list already).
  const list = view.getByTestId('all-agents-list').getByTestId('agent-tasks')
  const rowOf = (id: string) => list.locator(`[data-testid="agent-task"][data-task="${id}"]`)
  await expect(list.locator('.v-sec').first()).toContainText('OPEN TASKS 2')
  await expect(rowOf(apiOpen.id).getByTestId('task-agent-badge')).toBeVisible()
  await expect(rowOf(webOpen.id).getByTestId('task-agent-badge')).toHaveText(b.name)
  await expect(list.getByTestId('agent-tasks-blocked').locator('summary')).toContainText('BLOCKED TASKS 1')
  await expect(list.getByTestId('agent-tasks-blocked').locator(`[data-task="${waiting.id}"]`)).toBeVisible()
  await expect(list.getByTestId('agent-tasks-recent').locator(`[data-task="${webDone.id}"]`)).toBeVisible()
  await expect(view.getByTestId('all-agents-empty')).toHaveCount(0)
  await expect(view.getByTestId('all-agents-hint')).toHaveCount(0)
  await expect(view.getByTestId('agent-sheet-open')).toHaveCount(0)
  await expect(page.getByTestId('agent-side')).toHaveCount(0)
  await expect(page.getByTestId('composer')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const box = (await rowOf(webOpen.id).boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  expect(box.width).toBeGreaterThan(300)
  await shot(page, 'phone-all-agents')

  // A row: that task, in All agents.
  await rowOf(webOpen.id).click()
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${webOpen.id}$`))
  await expect(view.getByTestId('task-title')).toHaveText('Restyle the login page')
  await expect(view.getByTestId('task-composer')).toBeVisible()
  await expect(view.getByTestId('all-agents-list')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await shot(page, 'all-agents-phone-task')
  // The phone keeps its ‹ (no sidebar there), and no "All agents ›"; "Tasks N ›" is back (the sheet
  // with the agent's terminal, shell and files).
  await expect(view.getByTestId('back')).toBeVisible()
  await expect(view.getByTestId('all-agents-title')).toHaveCount(0)
  await expect(view.getByTestId('agent-sheet-open')).toContainText('Tasks 3')

  // Back: the list again.
  await view.getByTestId('back').click()
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(rowOf(webOpen.id)).toBeVisible()
  await expect(view.getByTestId('agent-sheet-open')).toHaveCount(0)

  // From the sheet (a task picked): a row there opens it here too, back comes back to the sheet.
  await rowOf(apiOpen.id).click()
  await expect(view.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await view.getByTestId('agent-sheet-open').click()
  await expect(page).toHaveURL(/[&]tab=tasks/)
  await expect(page).toHaveURL(new RegExp(`k=${apiOpen.id}`))
  const sheet = page.getByTestId('agent-side')
  await sheet.locator(`[data-testid="agent-task"][data-task="${webOpen.id}"]`).click()
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${webOpen.id}$`))
  await expect(view.getByTestId('task-title')).toHaveText('Restyle the login page')
  await page.goBack()
  await page.goBack()
  await page.goBack()
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(rowOf(webOpen.id)).toBeVisible()

  // Back from the list: the Agents tab (its root, no ‹ there).
  await view.getByTestId('back').click()
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await expect(page.getByTestId('tab-agents')).toHaveClass(/\bon\b/)

  // Opened directly (no history): its ‹ still goes to the Agents tab.
  await page.goto(minbox.url + '/#v=alltasks')
  await expect(rowOf(apiOpen.id)).toBeVisible()
  await view.getByTestId('back').click()
  await expect(page.getByTestId('agents-view')).toBeVisible()
})

test('All agents: a task picked gives its agent’s header and panes (their keys, Ctrl+`), staying in All agents; another agent’s task rebinds them', async ({ page, minbox }) => {
  await bindKeys(page, PANE_KEYS)
  const { a, b, apiOpen, webOpen } = await setup(minbox)
  await page.setViewportSize({ width: 1900, height: 1000 })
  await page.goto(minbox.url + '/#v=alltasks')
  const view = page.locator('.v-main').getByTestId('all-agents-view')
  const rowOf = (id: string) => page.getByTestId('tasks-pane').locator(`[data-testid="agent-task"][data-task="${id}"]`)
  await expect(view.getByTestId('all-agents-empty')).toBeVisible()
  // The terminal's key with no task: nothing to open.
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  await page.keyboard.press('Alt+KeyT')
  await expect(page.getByTestId('side-terminal')).toHaveCount(0)

  await rowOf(webOpen.id).click()
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${webOpen.id}$`))
  // The header of the task's agent, as on its page.
  await expect(view).toHaveAttribute('data-session', b.id)
  await expect(view.getByTestId('agent-name')).toContainText(b.name)
  await expect(view.getByTestId('agent-state')).toBeVisible()
  await expect(view.getByTestId('agent-actions').getByTestId('agent-menu')).toBeVisible()
  await expect(view.getByTestId('terminal-toggle')).toBeVisible()
  await expect(view.getByTestId('shell-toggle')).toBeVisible()
  await expect(view.getByTestId('files-toggle')).toBeVisible()
  // The agent's header alone: no ‹ back, no "All agents ›" before its name (the sidebar has All agents).
  await expect(view.getByTestId('all-agents-title')).toHaveCount(0)
  await expect(view.getByTestId('back')).toHaveCount(0)
  await expect(view.locator('.v-head .v-r1').first()).not.toContainText('All agents')
  // The agent's dot and name lead the row, right after the header's start (no gap left behind).
  const head = (await view.locator('.v-head .v-r1').first().boundingBox())!
  const dot = (await view.getByTestId('agent-state').boundingBox())!
  expect(dot.x - head.x).toBeLessThan(40)
  // Its ⋯ menu is the agent's.
  await view.getByTestId('agent-menu').click()
  await expect(page.getByTestId('agent-info')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('agent-info')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${webOpen.id}$`))

  // The terminal's key: that agent's terminal beside the task, still in All agents.
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  await page.keyboard.press('Alt+KeyT')
  const term = page.getByTestId('side-terminal')
  await expect(term).toBeVisible()
  await expect(term).toHaveAttribute('data-session', b.id)
  await expect(term.getByTestId('terminal-session-name')).toHaveText(b.name)
  await expect(view.getByTestId('terminal-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-view', 'alltasks')
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${webOpen.id}$`))
  // Every agent's tasks still beside it.
  await expect(page.getByTestId('tasks-pane').getByTestId('agent-tasks')).toBeVisible()
  await expect(rowOf(apiOpen.id)).toBeVisible()
  await expect(view.getByTestId('task-title')).toHaveText('Restyle the login page')
  // The files' key: its files.
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  await page.keyboard.press('Alt+KeyF')
  const files = page.getByTestId('side-files')
  await expect(files).toBeVisible()
  await expect(files.getByTestId('files-pane')).toHaveAttribute('data-session-id', b.id)
  await shot(page, 'all-agents-terminal')
  if (process.env.ALL_AGENTS_SHOTS) {
    // Dark from the start (the terminal takes its colors when it opens); the panes stay open across the reload.
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.reload()
    await expect(term.getByTestId('terminal-session-name')).toHaveText(b.name)
    await expect(files.getByTestId('files-pane')).toBeVisible()
    await page.waitForTimeout(500)
    await shot(page, 'all-agents-terminal-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    await page.reload()
    await expect(term).toBeVisible()
  }

  // Another agent's task (the Tasks pane, folded to its strip for the panes, unfolds over the task):
  // the header and the panes are that agent's now.
  await expect(page.getByTestId('tasks-pane')).toHaveAttribute('data-shown', 'false')
  await page.getByTestId('tasks-pane-toggle').click()
  await rowOf(apiOpen.id).click()
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${apiOpen.id}$`))
  await expect(view).toHaveAttribute('data-session', a.id)
  await expect(view.getByTestId('agent-name')).toContainText(a.name)
  await expect(term).toHaveAttribute('data-session', a.id)
  await expect(term.getByTestId('terminal-session-name')).toHaveText(a.name)
  await expect(files.getByTestId('files-pane')).toHaveAttribute('data-session-id', a.id)
  // Ctrl+`: its shell, floating over the content.
  await page.locator('body').click({ position: { x: 900, y: 10 } })
  await page.keyboard.press('Control+`')
  await expect(page.getByTestId('shell-float')).toBeVisible()
  await expect(page.getByTestId('shell-float')).toHaveAttribute('data-session', a.id)
  await page.keyboard.press('Control+`')
  await expect(page.getByTestId('shell-float')).toBeHidden()
  // The terminal's key again hides the terminal; the files' key the files.
  await page.keyboard.press('Alt+KeyT')
  await expect(term).toHaveCount(0)
  await page.keyboard.press('Alt+KeyF')
  await expect(files).toHaveCount(0)

  // The task again (none picked): the agent's controls go, the panes with them.
  await page.keyboard.press('Alt+KeyT')
  await expect(term).toBeVisible()
  await expect(page.getByTestId('tasks-pane')).toHaveAttribute('data-shown', 'true')
  await rowOf(apiOpen.id).click()
  await expect(page).toHaveURL(/#v=alltasks$/)
  await expect(view.getByTestId('terminal-toggle')).toHaveCount(0)
  await expect(term).toHaveCount(0)
  await expect(view.getByTestId('all-agents-title')).toHaveText('All agents')
})

test('All agents on a phone with a task picked: the agent’s header and its sheet’s Terminal tab', async ({ page, minbox }) => {
  const { b, webOpen } = await setup(minbox)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + `/#v=alltasks&k=${webOpen.id}`)
  const view = page.getByTestId('all-agents-view')
  await expect(view.getByTestId('agent-name')).toContainText(b.name)
  await expect(view.getByTestId('terminal-toggle')).toBeVisible()
  await expect(view.getByTestId('agent-menu')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await shot(page, 'all-agents-phone-agent')
  await view.getByTestId('terminal-toggle').click()
  const side = page.getByTestId('agent-side')
  await expect(side).toHaveAttribute('data-session', b.id)
  await expect(side.getByTestId('terminal-session-name')).toHaveText(b.name)
  await expect(page).toHaveURL(new RegExp(`#v=alltasks&k=${webOpen.id}`))
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await shot(page, 'all-agents-phone-terminal')
  // The sheet: Tasks first, then the agent's Terminal, Shell and Files tabs.
  await side.getByTestId('pane-tasks').click()
  await expect(page).toHaveURL(/tab=tasks/)
  const sheet = page.getByTestId('agent-side')
  await expect(sheet.getByTestId('pane-terminal')).toBeVisible()
  await expect(sheet.getByTestId('pane-files')).toBeVisible()
})

test('All agents on a tablet with a task picked: the agent’s terminal beside the task', async ({ page, minbox }) => {
  const { b, webOpen } = await setup(minbox)
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto(minbox.url + `/#v=alltasks&k=${webOpen.id}`)
  const view = page.getByTestId('all-agents-view')
  await expect(view.getByTestId('agent-name')).toContainText(b.name)
  await view.getByTestId('terminal-toggle').click()
  await expect(page.getByTestId('side-terminal')).toHaveAttribute('data-session', b.id)
  await expect(view.getByTestId('task-title')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024)
  await shot(page, 'all-agents-tablet-terminal')
})
