import { test as base, expect, Minbox } from './fixtures'
import { mkdtempSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api, startAgent, type Agent } from './v3'

// Chief's digest (internal/server/chiefdigest.go): minbox sends Chief a summary of events (here every
// second: MINBOX_CHIEF_DIGEST_S), shown in Chief's stream as one collapsed row; the person sets it in
// the Digest dialog of Chief's bar.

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
  await expect(row.getByTestId('chief-digest')).toContainText('minbox digest for Chief · 1 event')
  // Collapsed: the text shows when opened. It is minbox's, not the person's message.
  const body = row.getByTestId('chief-digest-body')
  await expect(body).toBeHidden()
  await row.locator('summary').click()
  await expect(body).toBeVisible()
  await expect(body).toContainText(`Done: task ${task.id} "Ship the login page"`)
  await expect(body).toContainText('not a message from the person')
  await expect(page.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'minbox digest' })).toHaveCount(0)

  // The settings: the person turns a kind off and changes the interval.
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
