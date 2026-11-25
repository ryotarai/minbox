import type { Locator } from '@playwright/test'
import { test as base, expect, Minbox } from './fixtures'
import { mkdtempSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api, asAgent, startAgent, type Agent } from './v3'

// Chief's digest (internal/server/chiefdigest.go): minbox sends Chief a summary of events (here every
// second: MINBOX_CHIEF_DIGEST_S), shown in Chief's stream as one collapsed row; the person sets it in
// the Digest settings in Chief's ⋯ menu.

async function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer()
    srv.once('error', rej)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as AddressInfo
      srv.close(() => res(port))
    })
  })
}

const test = base.extend<{ digestMinbox: Minbox }>({
  digestMinbox: async ({ context }, use, testInfo) => {
    const dir = mkdtempSync(join(tmpdir().length > 40 ? '/tmp' : tmpdir(), 'mbx-'))
    const m = new Minbox(dir, await freePort(), undefined, undefined, { MINBOX_CHIEF_DIGEST_S: '1', MINBOX_CHIEF_WATCH_MS: '500' })
    m.browserContext = context
    await m.start()
    await use(m)
    if (testInfo.status !== testInfo.expectedStatus) console.log(`--- minbox log (${testInfo.title}) ---\n${m.log.slice(-4000)}`)
    await m.cleanup()
  },
})

async function chiefAgent(m: Minbox): Promise<Agent> {
  let st: any = null
  await expect
    .poll(async () => {
      st = await api(m, 'GET', '/api/chief')
      return st.session?.status
    }, { timeout: 15_000 })
    .toBe('idle')
  return { id: st.session_id, name: 'Chief', project_id: st.session.project_id }
}

test("a task done reaches Chief as a collapsed digest row; the person sets the digest", async ({ page, digestMinbox: m }) => {
  const worker = await startAgent(m, 'worker')
  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  const task = await api(m, 'POST', '/api/v3/tasks', { project_id: worker.project_id, title: 'Ship the login page', session_id: worker.id })
  await api(m, 'PATCH', `/api/v3/tasks/${task.id}`, { status: 'done' })

  await page.goto(`${m.url}/#v=agent&s=${chief.id}`)
  const row = page.locator('[data-testid="v3-message"][data-kind="chief_digest"]')
  await expect(row).toHaveCount(1, { timeout: 20_000 })
  await expect(row.getByTestId('chief-digest')).toContainText('Digest for Chief · 1 event')
  await expect(row.getByTestId('minbox-event-label')).toHaveText(/minbox event/i)
  // Collapsed: the text shows when opened. It is minbox's, not the person's message.
  const body = row.getByTestId('chief-digest-body')
  await expect(body).toBeHidden()
  await row.locator('summary').click()
  await expect(body).toBeVisible()
  await expect(body).toContainText(`Done: task ${task.id} "Ship the login page"`)
  await expect(body).toContainText('not a message from the person')
  await expect(page.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'minbox digest' })).toHaveCount(0)

  // The settings: the person turns a kind off and changes the interval.
  await page.getByTestId('agent-menu').click()
  await page.getByTestId('chief-digest-open').click()
  const set = page.getByTestId('chief-digest-settings')
  await expect(page.getByTestId('chief-digest-done')).toBeChecked()
  await expect(page.getByTestId('chief-digest-interval')).toHaveValue('5')
  await page.getByTestId('chief-digest-done').uncheck()
  await page.getByTestId('chief-digest-interval').selectOption('15')
  await expect.poll(async () => (await api(m, 'GET', '/api/chief/digest')).done).toBe(false)
  await expect.poll(async () => (await api(m, 'GET', '/api/chief/digest')).interval_min).toBe(15)
  // Off: the kinds cannot be changed.
  await page.getByTestId('chief-digest-enabled').uncheck()
  await expect(page.getByTestId('chief-digest-agents')).toBeDisabled()
  await expect.poll(async () => (await api(m, 'GET', '/api/chief/digest')).enabled).toBe(false)
  await expect(set).toBeVisible()
  await page.keyboard.press('Escape')

  // Off: another task done sends nothing more.
  const t2 = await api(m, 'POST', '/api/v3/tasks', { project_id: worker.project_id, title: 'Second', session_id: worker.id })
  await api(m, 'PATCH', `/api/v3/tasks/${t2.id}`, { status: 'done' })
  await page.waitForTimeout(3000)
  await expect(row).toHaveCount(1)
})

/** The digest row is minbox's event, not a message: the event label, no avatar or sender's name, and
 *  collapsed until opened (its plain text, never the <minbox_event> tag Chief got). */
async function expectEventRow(row: Locator, text: string) {
  await expect(row).toHaveCount(1, { timeout: 20_000 })
  await row.scrollIntoViewIfNeeded()
  await expect(row).toHaveAttribute('data-author', 'minbox')
  await expect(row).toHaveClass(/v-mbev/)
  await expect(row.getByTestId('minbox-event-label')).toBeVisible()
  await expect(row.getByTestId('chief-digest')).toContainText('Digest for Chief · 1 event')
  await expect(row.locator('.v-av, .v-who, [data-testid="msg-menu"]')).toHaveCount(0)
  await expect(row).not.toContainText('You')
  const body = row.getByTestId('chief-digest-body')
  await expect(body).toBeHidden()
  await row.locator('summary').click()
  await expect(body).toBeVisible()
  await expect(body).toContainText(text)
  await expect(body).not.toContainText('minbox_event kind')
  await row.locator('summary').click()
  await expect(body).toBeHidden()
}

test("the digest is a minbox event row in every view of Chief's stream", async ({ page, digestMinbox: m }) => {
  const worker = await startAgent(m, 'worker')
  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  // Chief wrote just before: the digest right after its message must not read as part of it.
  await asAgent(m, chief, 'POST', '/api/agent/messages', { body: 'Hello, I am Chief.', task_status: 'working' })
  const title = 'Ship </minbox_event> <b>login</b>'
  const task = await api(m, 'POST', '/api/v3/tasks', { project_id: worker.project_id, title, session_id: worker.id })
  await api(m, 'PATCH', `/api/v3/tasks/${task.id}`, { status: 'done' })

  await page.goto(`${m.url}/#v=agent&s=${chief.id}`)
  const row = page.locator('[data-testid="v3-message"][data-kind="chief_digest"]')
  // The agent's stream (flat rows).
  await expectEventRow(row, title)
  await expect(page.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'minbox digest' })).toHaveCount(0)
  const digestId = await row.getAttribute('data-message-id')

  // Fold all (the digest is not the newest message): its line says minbox event, not You.
  await asAgent(m, chief, 'POST', '/api/agent/messages', { body: 'Noted the digest.', task_status: 'working' })
  await expect(page.locator('[data-testid="v3-message"]').filter({ hasText: 'Noted the digest.' })).toHaveCount(1)
  await page.getByTestId('fold-all').click()
  const fold = page.locator(`[data-testid="v3-message-folded"][data-message-id="${digestId}"]`)
  await expect(fold).toHaveAttribute('data-author', 'minbox')
  await expect(fold).toContainText(/minbox event/i)
  await expect(fold).toContainText('Digest for Chief · 1 event')
  await expect(fold).not.toContainText('You')
  await page.getByTestId('fold-all').click()

  // A task's view, when Chief put the digest in one of its tasks itself.
  const own = await asAgent(m, chief, 'POST', '/api/agent/tasks', { title: 'Digests', message_ids: [digestId] })
  await page.goto(`${m.url}/#s=${chief.id}&v=agent&k=${own.task_id}`)
  await expectEventRow(page.getByTestId('task-column').locator('[data-testid="v3-message"][data-kind="chief_digest"]'), title)

  // A phone.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${m.url}/#v=agent&s=${chief.id}`)
  await expectEventRow(row, title)
})
