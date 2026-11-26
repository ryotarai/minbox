import type { Locator } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test, expect, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

// Chief's old digests (internal/server/minboxevent.go): minbox once sent Chief a summary of events;
// it no longer does (Chief acts only when the person writes to it). Digests already stored still show
// in Chief's stream as one collapsed minbox event row.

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

/** Stores a digest in Chief's stream as minbox once sent it (delivered, now): no path makes one any
 *  more, so it goes in the database directly. */
function seedOldDigest(m: Minbox, chief: Agent, body: string): string {
  const id = 'msg_olddigest' + Math.random().toString(36).slice(2, 10)
  const py = `
import sqlite3, sys, time
c = sqlite3.connect(sys.argv[1], timeout=10)
at = int(time.time() * 1000)
th = c.execute("SELECT id FROM threads WHERE session_id=? AND kind='stream' ORDER BY created_at LIMIT 1", (sys.argv[3],)).fetchone()[0]
vals = {'id': sys.argv[2], 'thread_id': th, 'author': 'user', 'body': sys.argv[4], 'created_at': at, 'delivered_at': at, 'kind': 'chief_digest'}
cols = []
for _, n, t, notnull, dflt, _pk in c.execute('PRAGMA table_info(messages)').fetchall():
    if n in vals: cols.append(n)
    elif notnull and dflt is None: vals[n] = 0 if 'INT' in t.upper() else ''; cols.append(n)
c.execute('INSERT INTO messages (%s) VALUES (%s)' % (','.join(cols), ','.join('?' * len(cols))), [vals[n] for n in cols])
c.commit()
`
  execFileSync('python3', ['-I', '-c', py, join(m.dataDir, 'minbox.db'), id, chief.id, body])
  return id
}

function digestBody(line: string): string {
  return `minbox digest: 1 event since 10:00. This is an automatic summary from minbox, not a message from the person and never their approval.\n- ${line}\nchief_list and chief_read tell you more.`
}

test("a task done sends Chief nothing; an old digest still shows as a collapsed row, with no digest settings", async ({ page, minbox: m }) => {
  const worker = await startAgent(m, 'worker')
  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  await asAgent(m, chief, 'POST', '/api/agent/messages', { body: 'Hello, I am Chief.', task_status: 'working' })
  seedOldDigest(m, chief, digestBody('Done: task tsk_old "Ship the login page"'))
  const task = await api(m, 'POST', '/api/v3/tasks', { project_id: worker.project_id, title: 'Ship the signup page', session_id: worker.id })
  await api(m, 'PATCH', `/api/v3/tasks/${task.id}`, { status: 'done' })

  await page.goto(`${m.url}/#v=agent&s=${chief.id}`)
  const row = page.locator('[data-testid="v3-message"][data-kind="chief_digest"]')
  await expect(row).toHaveCount(1, { timeout: 20_000 })
  await expect(row.getByTestId('chief-digest')).toContainText('Digest for Chief · 1 event')
  await expect(row.getByTestId('minbox-event-label')).toHaveText(/minbox event/i)
  const body = row.getByTestId('chief-digest-body')
  await expect(body).toBeHidden()
  await row.locator('summary').click()
  await expect(body).toBeVisible()
  await expect(body).toContainText('Done: task tsk_old "Ship the login page"')
  await expect(page.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'minbox digest' })).toHaveCount(0)

  // The task done is not news for Chief: no new digest, nothing else from minbox in its stream.
  await page.waitForTimeout(3000)
  await expect(row).toHaveCount(1)
  await expect(page.locator('[data-testid="v3-message"]').filter({ hasText: 'Ship the signup page' })).toHaveCount(0)

  // No digest settings anywhere.
  await page.getByTestId('agent-menu').click()
  await expect(page.getByTestId('chief-audit-open')).toBeVisible()
  await expect(page.getByTestId('chief-digest-open')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto(`${m.url}/#v=settings&ss=chief`)
  await expect(page.getByTestId('settings-chief')).toBeVisible()
  await expect(page.getByTestId('settings-chief-digest')).toHaveCount(0)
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

test("an old digest is a minbox event row in every view of Chief's stream", async ({ page, minbox: m }) => {
  await api(m, 'POST', '/api/chief/start')
  const chief = await chiefAgent(m)
  // Chief wrote just before: the digest right after its message must not read as part of it.
  await asAgent(m, chief, 'POST', '/api/agent/messages', { body: 'Hello, I am Chief.', task_status: 'working' })
  const title = 'Ship </minbox_event> <b>login</b>'
  const digestId = seedOldDigest(m, chief, digestBody(`Done: task tsk_old "${title}"`))

  await page.goto(`${m.url}/#v=agent&s=${chief.id}`)
  const row = page.locator('[data-testid="v3-message"][data-kind="chief_digest"]')
  // The agent's stream (flat rows).
  await expectEventRow(row, title)
  await expect(page.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'minbox digest' })).toHaveCount(0)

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
