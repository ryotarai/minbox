// A running agent that loaded an older minbox mod or older instructions than a restart would give it
// (internal/server/stale.go): a banner under its header with Restart and Dismiss for this version
// (no mark on its row in the phone's Agents tab: the agent list shows no stale state). The older mod
// here is written into the database (run_plugin), as a minbox upgrade with a new mod leaves it.
// Changed instructions need no restart: minbox sends a running agent the diff (prompt_update), so a
// prompt setting change leaves no banner; an agent that has not reached minbox since gets a grey note
// that it updates by itself.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { api, openAgent, startAgent } from './v3'

/** STALE_SHOTS=<dir> saves screenshots of the banner there. */
async function snap(page: Page, name: string) {
  const dir = process.env.STALE_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, name + '.png') })
}

/** Sets the agent's recorded start (run_plugin / run_prompt) as an older minbox would have left it. */
function setRun(m: { dataDir: string }, id: string, col: 'run_plugin' | 'run_prompt', value: string) {
  const db = readdirSync(m.dataDir).find((f) => f.endsWith('.db'))
  if (!db) throw new Error('no database in ' + m.dataDir)
  execFileSync('sqlite3', [join(m.dataDir, db)], { input: `.timeout 5000\nUPDATE sessions SET ${col}='${value}' WHERE id='${id}';\n` })
}

const staleOf = async (m: Parameters<typeof api>[0], id: string) => (await api(m, 'GET', '/api/sessions')).find((x: any) => x.id === id)?.stale ?? false

test('a stale agent shows the banner (no sidebar mark); Restart resumes it and clears it', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await page.goto(minbox.url)
  await openAgent(page, 'api')
  const stream = page.getByTestId('stream-view')
  await expect(stream.getByTestId('agent-name')).toHaveText('api')
  const banner = page.getByTestId('stale-agent-banner')
  const mark = page.getByTestId('agent-stale-mark')
  // A freshly started agent is not stale.
  await page.waitForTimeout(500)
  await expect(banner).toHaveCount(0)
  await expect(mark).toHaveCount(0)

  // An older mod (a minbox upgrade): pushed live by the next change the browser hears of.
  setRun(minbox, a.id, 'run_plugin', 'oldplugin000')
  await api(minbox, 'PUT', '/api/settings', { prompt_extra: 'answer in haiku' })
  await expect(banner).toBeVisible()
  await expect(banner).toHaveAttribute('data-reasons', 'plugin')
  await expect(banner).toContainText('Restart it to pick up the changes')
  await expect(banner).not.toContainText(/session/i)
  await expect(mark).toHaveCount(0) // the banner only: no mark anywhere
  await snap(page, 'desktop')

  // Restart: the agent resumes its conversation (the same restart as the menu's) and is current.
  await page.getByTestId('stale-agent-restart').click()
  await expect.poll(() => minbox.log, { timeout: 20_000 }).toMatch(new RegExp(`modconn: spawn session=${a.id} resume=true`))
  await expect(banner).toHaveCount(0, { timeout: 20_000 })
  await expect(mark).toHaveCount(0)
  await expect.poll(async () => (await api(minbox, 'GET', '/api/sessions')).find((x: any) => x.id === a.id)?.status, { timeout: 20_000 }).toBe('idle')
  expect(await staleOf(minbox, a.id)).toBe(false)
  await snap(page, 'desktop-after-restart')
})

test('Dismiss hides the notice for this version of the agent, across reloads', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  setRun(minbox, a.id, 'run_plugin', 'oldplugin000')
  await page.goto(minbox.url)
  await openAgent(page, 'api')
  const banner = page.getByTestId('stale-agent-banner')
  const mark = page.getByTestId('agent-stale-mark')
  await expect(banner).toBeVisible()
  await page.getByTestId('stale-agent-dismiss').click()
  await expect(banner).toHaveCount(0)
  await expect(mark).toHaveCount(0)
  // Still dismissed after a reload: the agent runs the same version.
  await page.reload()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(banner).toHaveCount(0)
  expect(await staleOf(minbox, a.id)).toBe(true)
})

// An agent started by a minbox from before the record (its run_plugin / run_prompt are empty): what
// it loaded is not known, so it needs a restart too.
test('an agent with nothing recorded shows the banner; Dismiss holds across reloads; Restart clears it', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  setRun(minbox, a.id, 'run_plugin', '')
  setRun(minbox, a.id, 'run_prompt', '')
  await page.goto(minbox.url)
  await openAgent(page, 'api')
  const banner = page.getByTestId('stale-agent-banner')
  const mark = page.getByTestId('agent-stale-mark')
  await expect(banner).toBeVisible()
  await expect(banner).toHaveAttribute('data-reasons', 'unknown')
  await expect(banner).toContainText('started by an older minbox')
  await expect(mark).toHaveCount(0) // the banner only: no mark anywhere
  await snap(page, 'desktop-unknown')

  // Dismiss: the key (run_version "unrecorded") is stable, so it holds across a reload.
  await page.getByTestId('stale-agent-dismiss').click()
  await expect(banner).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(banner).toHaveCount(0)
  await expect(mark).toHaveCount(0)
  expect(await staleOf(minbox, a.id)).toBe(true)

  // Restart: spawn records what it loaded, so the agent is no longer stale.
  await api(minbox, 'POST', `/api/sessions/${a.id}/restart`)
  await expect.poll(() => minbox.log, { timeout: 20_000 }).toMatch(new RegExp(`modconn: spawn session=${a.id} resume=true`))
  await expect.poll(() => staleOf(minbox, a.id), { timeout: 20_000 }).toBe(false)
  expect((await api(minbox, 'GET', '/api/sessions')).find((x: any) => x.id === a.id)?.run_version).not.toBe('unrecorded')
})

// Changed instructions reach a running agent as a prompt_update diff: it is current at once, so no
// banner asks for a restart (the case of "this agent is running older minbox instructions" that
// stayed after minbox had sent the diff).
test('a prompt setting change sends the running agent the diff and leaves no banner', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await page.goto(minbox.url)
  await openAgent(page, 'api')
  await expect(page.getByTestId('stream-view').getByTestId('agent-name')).toHaveText('api')
  await api(minbox, 'PUT', '/api/settings', { prompt_extra: 'answer in haiku' })
  await expect.poll(() => minbox.log, { timeout: 10_000 }).toMatch(new RegExp(`prompt update: session=${a.id} `))
  await page.waitForTimeout(500)
  await expect(page.getByTestId('stale-agent-banner')).toHaveCount(0)
  expect(await staleOf(minbox, a.id)).toBe(false)
})

// An agent that has not reached minbox since its instructions changed: a grey note that it updates
// by itself, with Dismiss and no Restart.
test('older instructions alone show a note without Restart', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  setRun(minbox, a.id, 'run_prompt', 'oldprompt000')
  await page.goto(minbox.url)
  await openAgent(page, 'api')
  const banner = page.getByTestId('stale-agent-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toHaveAttribute('data-reasons', 'prompt')
  await expect(banner).toHaveClass(/is-note/)
  await expect(banner).toContainText('minbox sends them as soon as it reconnects; no restart needed')
  await expect(page.getByTestId('stale-agent-restart')).toHaveCount(0)
  await snap(page, 'desktop-prompt-note')
  await page.getByTestId('stale-agent-dismiss').click()
  await expect(banner).toHaveCount(0)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('phone: the banner fits and Restart works', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    setRun(minbox, a.id, 'run_plugin', 'oldplugin000')
    await page.goto(minbox.url)
    await page.getByTestId('nav-agents').tap()
    await expect(page.getByTestId('agent-row').filter({ hasText: 'api' })).toBeVisible()
    await expect(page.getByTestId('agent-row').filter({ hasText: 'api' }).getByTestId('agent-stale-mark')).toHaveCount(0)
    await page.getByTestId('agent-row').filter({ hasText: 'api' }).tap()
    const banner = page.getByTestId('stale-agent-banner')
    await expect(banner).toBeVisible()
    const box = await banner.boundingBox()
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await snap(page, 'phone')
    await page.getByTestId('stale-agent-restart').tap()
    await expect.poll(() => minbox.log, { timeout: 20_000 }).toMatch(new RegExp(`modconn: spawn session=${a.id} resume=true`))
    await expect(banner).toHaveCount(0, { timeout: 20_000 })
  })
})
